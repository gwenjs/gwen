/**
 * @file Shared interop-aware config loader (RFC-011).
 *
 * Node.js-only. Never import from browser-side code.
 *
 * ## Why this exists
 *
 * The file is read by Node, then by jiti when Node fails (see `two-step-import.ts`): no hook on
 * the loader of Node is needed. A tool that registers one (jiti-register) makes `import()` of a
 * `.ts` file give a CJS export object as `default`:
 *
 * 1. jiti transpiles `export default defineConfig({…})` to CJS:
 *    `Object.defineProperty(exports, '__esModule', {value:true}); exports.default = cfg`
 * 2. Node.js wraps the CJS `exports` object as ESM:
 *    `{ default: { __esModule: true, default: cfg } }`
 * 3. The config read from the first `default` would be `{ default: cfg }`, so `config.modules`
 *    would be `undefined` and all module setup silently skipped.
 *
 * So `resolveModule` handles both wrapping depths (single wrap, double wrap). A module with no
 * `default` export is not a config: it fails with `APP:CONFIG_LOAD_FAILED`.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "c12";
import { GwenError } from "@gwenjs/schema";
import { isPlainRecord, mergeLayers } from "./merge";
import type { GwenUserConfig } from "./types";
import { AppErrorCodes, causeText } from "./error-codes";
import { GwenPackageError, isPackageError, missesPackage, packageLines } from "./package-error";
import { readPackageIssues } from "./package-issues";
import { importUserFile } from "./two-step-import";

/** True when `value` is an object or function that holds a `default` member. */
function hasDefault(value: unknown): value is { readonly default: unknown } {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "default" in value
  );
}

/** True for a CJS export object that carries `__esModule: true`. */
function isEsModuleMarked(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    "__esModule" in value &&
    value.__esModule === true
  );
}

/**
 * The config a module holds: its level-1 `default`, or the `default` of that when it is a
 * double wrap. `found: false` when the module has no default export. Presence decides, not the
 * value: a `null` or `undefined` default is found and resolves to `{}`.
 */
function unwrapConfigModule(mod: unknown): { found: boolean; value: unknown } {
  if (!hasDefault(mod)) return { found: false, value: undefined };
  const first = mod.default;
  if (hasDefault(first)) return { found: true, value: first.default };
  if (isEsModuleMarked(first)) return { found: false, value: undefined };
  return { found: true, value: first };
}

/** c12's defu drops null. This merger keeps it, so null stays a value. */
function mergeConfigLayers<T>(...sources: Array<T | null | undefined>): T {
  let acc: unknown = {};
  for (let index = sources.length - 1; index >= 0; index -= 1) {
    const layer = sources[index];
    if (isPlainRecord(layer)) acc = mergeLayers(acc, layer);
  }
  return acc as T; // boundary: the merged layers have the shape of the sources
}

// ─── GwenConfigLoadError ─────────────────────────────────────────────────────

/**
 * Thrown when `gwen.config.ts` cannot be loaded.
 * Carries the resolved config file path and the original cause.
 */
export class GwenConfigLoadError extends GwenError {
  constructor(
    message: string,
    public readonly configFile: string | undefined,
    cause: unknown,
  ) {
    super(AppErrorCodes.CONFIG_LOAD_FAILED, message, { cause });
    this.name = "GwenConfigLoadError";
  }
}

// ─── loadRawGwenConfig ───────────────────────────────────────────────────────

/** The errors of the packages of the kits, and their lines for the message of a failed load. */
function kitPackages(cwd: string) {
  const errors = readPackageIssues(cwd).filter(isPackageError);
  return { errors, beside: errors.length === 0 ? "" : `\n${packageLines(errors, cwd)}` };
}

/** The name of the `package.json` of `folder`, or `undefined` when it gives none. */
function nameOf(folder: string): string | undefined {
  try {
    const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    return isPlainRecord(manifest) && typeof manifest["name"] === "string"
      ? manifest["name"]
      : undefined;
  } catch {
    return undefined;
  }
}

/** A frame of a stack: `at fn (<file>:1:2)` or `at async <file>:1:2`. */
const FRAME = /^\s*at (?:.*? \()?(?:async )?(.+?):\d+:\d+\)?$/;

/**
 * The sentence that names the package, not the game, whose file threw `error`, or `""`. It reads
 * the first frame outside Node and `@gwenjs/*`: a loader reached first means no kit threw.
 */
function thrownBy(error: unknown, game: string): string {
  const stack = error instanceof Error ? (error.stack ?? "") : "";
  for (const line of stack.split("\n")) {
    const at = FRAME.exec(line)?.[1];
    if (at === undefined || at.startsWith("node:")) continue;
    const file = at.startsWith("file:") ? fileURLToPath(at) : at;
    if (!isAbsolute(file)) continue;
    let folder = dirname(file);
    while (folder !== game && folder !== dirname(folder) && nameOf(folder) === undefined) {
      folder = dirname(folder);
    }
    const name = folder === game ? undefined : nameOf(folder);
    if (name?.startsWith("@gwenjs/")) continue;
    return name === undefined || name === "jiti"
      ? ""
      : ` Thrown by the package "${name}", in ${file}.`;
  }
  return "";
}

export interface RawGwenConfig {
  /** The raw user config from the file, fully unwrapped. */
  config: GwenUserConfig;
  /** Absolute path to the resolved config file. */
  configFile: string;
}

/**
 * Loads `gwen.config.ts` from `cwd` using c12 + jiti, and correctly unwraps
 * the default export regardless of how many CJS/ESM interop layers are present.
 *
 * Used by both {@link resolveGwenConfig} (`@gwenjs/app`) and `loadGwenConfig`
 * (CLI) to ensure consistent config loading across all commands.
 *
 * @param cwd - Project root directory containing `gwen.config.ts`.
 * @param options.fresh - Re-read the file and its imports. The first load omits it.
 * @throws {GwenConfigLoadError} If no config file is found, or if the file
 *   cannot be parsed/evaluated (syntax error, missing imports, etc.).
 * @throws {GwenPackageError} `APP:PACKAGE_ISSUES` when Node misses a package a kit needs.
 */
export async function loadRawGwenConfig(
  cwd: string,
  options?: { readonly fresh?: boolean },
): Promise<RawGwenConfig> {
  let configFile: string | undefined;
  let hasDefaultExport = true;
  let readCause: unknown;
  const fresh = options?.fresh === true;
  const failed = (told: unknown, cause: unknown): unknown => {
    readCause = cause;
    return told;
  };

  try {
    const result = await loadConfig<GwenUserConfig>({
      name: "gwen",
      cwd,
      dotenv: false,
      rcFile: false,
      merger: mergeConfigLayers,
      envName: false,
      globalRc: false,
      packageJson: false,
      extend: false,
      import: (id: string) => importUserFile(id, failed, { fresh }),
      // Custom resolver that handles CJS/ESM double-wrapping from jiti-register hook.
      // Two cases:
      //   1. Single wrap  → mod.default IS the config object
      //   2. Double wrap  → mod.default.default IS the config object
      //      (occurs when jiti-register hook intercepts the import and Node.js
      //       then wraps the CJS exports object as an ESM namespace)
      // No `default` at level 1, or `__esModule` with no `default` at level 2: no config.
      // c12 hands back only the value, so the miss is read after loadConfig.
      resolveModule: (mod: unknown): GwenUserConfig => {
        const unwrapped = unwrapConfigModule(mod);
        hasDefaultExport = unwrapped.found;
        return (unwrapped.value ?? {}) as GwenUserConfig; // boundary: the config file is user code, typed GwenUserConfig by contract
      },
    });

    configFile = result.configFile ?? undefined;

    if (!configFile || !existsSync(configFile)) {
      throw new GwenConfigLoadError(
        `No gwen.config.ts (or .js / .mjs / .cjs) found in ${cwd}.`,
        undefined,
        null,
      );
    }

    if (!hasDefaultExport) {
      throw new GwenConfigLoadError(
        `${configFile} has no default export. Add \`export default defineConfig({...})\`.${kitPackages(cwd).beside}`,
        configFile,
        null,
      );
    }

    return {
      config: (result.config ?? {}) as GwenUserConfig, // boundary: the config file is user code, typed GwenUserConfig by contract
      configFile,
    };
  } catch (error) {
    if (error instanceof GwenConfigLoadError) throw error;

    const { errors, beside } = kitPackages(cwd);
    if (missesPackage(error, errors)) throw new GwenPackageError(errors, cwd, error);
    const text = causeText(error);
    const kit = configFile === undefined ? thrownBy(error, realpathSync(cwd)) : "";
    // The config no longer imports the runtime of a plugin: `#gwen/` ids do not resolve there.
    const fix = text.includes("#gwen/")
      ? " To use a plugin, declare plugins by package and export: { src, export?, options? }."
      : "";
    throw new GwenConfigLoadError(
      `Failed to load gwen config from ${configFile ?? cwd}: ${text}${kit} ` +
        `Check for syntax errors or missing imports in your config file.${fix}${beside}`,
      configFile,
      readCause ?? error,
    );
  }
}
