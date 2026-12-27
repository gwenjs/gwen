/**
 * @file RFC-004 — resolveGwenConfig (Node.js only)
 *
 * Browser-safe types and defineConfig live in ./types.ts.
 * This file imports c12 and must only be used in Node.js contexts.
 */

import { checkEngineConfig, ENGINE_DEFAULTS, formatReceived } from "@gwenjs/schema";
import type { GwenConfigIssue } from "@gwenjs/schema";
import { GwenAppConfigError } from "./config-error";
import { checkConfigDeclarations, configDataIssues } from "./config-data";
import { loadRawGwenConfig } from "./config-loader";
import { isModuleEntryValue } from "./module-entry-value";
import { isPlainRecord, mergeLayers, recordOf } from "./merge";
import type { GwenUserConfig, ResolvedGwenConfig } from "./types";

export type { GwenModuleEntry, GwenUserConfig, ResolvedGwenConfig, GwenBuildHooks } from "./types";

const CONFIG_FILE: unique symbol = Symbol("@gwenjs/app/configFile");

const EXPLICIT_VARIANT: unique symbol = Symbol("@gwenjs/app/explicitVariant");

export function readConfigFile(config: object): string {
  const value: unknown = CONFIG_FILE in config ? config[CONFIG_FILE] : undefined;
  return typeof value === "string" ? value : "";
}

function attachConfigFile<T extends object>(config: T, configFile: string): T {
  Object.defineProperty(config, CONFIG_FILE, { value: configFile, enumerable: false });
  return config;
}

/**
 * The `engine.variant` the user wrote in `gwen.config.ts`, `undefined` when none.
 * A config that did not come from {@link resolveLoadedConfig} has no mark:
 * its variant counts as written unless it is the default `light`.
 */
export function readExplicitVariant(config: ResolvedGwenConfig): string | undefined {
  if (Object.prototype.hasOwnProperty.call(config, EXPLICIT_VARIANT)) {
    const value: unknown = EXPLICIT_VARIANT in config ? config[EXPLICIT_VARIANT] : undefined;
    return typeof value === "string" ? value : undefined;
  }
  return config.engine.variant === "light" ? undefined : config.engine.variant;
}

const VALUE_TEXT = 'a module value: import it from "<pkg>/module", then list it or its call';

/** The text for a name or a tuple: it says which import to write. */
function nameText(name: string): string {
  const path =
    name.startsWith(".") || name.startsWith("/") || name.endsWith("/module")
      ? name
      : `${name}/module`;
  return `a module value: import x from "${path}", then list x or x({ ... })`;
}

function entryText(entry: unknown): string {
  if (typeof entry === "string") return nameText(entry);
  if (Array.isArray(entry) && typeof entry[0] === "string") return nameText(entry[0]);
  return VALUE_TEXT;
}

function pushModuleIssues(modules: unknown, issues: GwenConfigIssue[]): void {
  if (modules === undefined) return;
  if (!Array.isArray(modules)) {
    issues.push({
      path: "modules",
      expected: "an array of module values",
      received: formatReceived(modules),
      owner: "@gwenjs/app",
    });
    return;
  }
  for (let index = 0; index < modules.length; index += 1) {
    const entry: unknown = modules[index];
    if (isModuleEntryValue(entry)) continue;
    issues.push({
      path: `modules.${index}`,
      expected: entryText(entry),
      received: formatReceived(entry),
      owner: "@gwenjs/app",
    });
  }
}

function pushObjectIssue(path: string, value: unknown, issues: GwenConfigIssue[]): void {
  issues.push({
    path,
    expected: "an object",
    received: formatReceived(value),
    owner: "@gwenjs/app",
  });
}

/**
 * Merges the defaults under the user config and checks it.
 *
 * @param user - The raw user config.
 * @param configFile - Path of the config file, for the messages.
 * @throws {GwenAppConfigError} `APP:CONFIG_INVALID` when an engine field is wrong, or when a key the
 *   browser reads holds a runtime value: an instance or a function in `plugins` or `logger.providers`,
 *   a class instance in `viewports`, `screen.sizeProvider`. `vite` and `hooks` are free.
 * @throws {GwenError} `APP:PLUGIN_NOT_DECLARATIVE` when an entry of `plugins` or `logger.providers`
 *   is JSON but not a plugin declaration. It is thrown as it is, not wrapped.
 */
export function resolveLoadedConfig(user: GwenUserConfig, configFile = ""): ResolvedGwenConfig {
  const issues: GwenConfigIssue[] = [];
  pushModuleIssues(user.modules, issues);

  // With the internal loop, a fixed-step game has no picture limit unless one is written.
  const unlimited = (user.engine?.physicsHz ?? 0) > 0 && user.engine?.loop !== "external";
  const targetFPS = unlimited ? 0 : ENGINE_DEFAULTS.targetFPS;
  const base: ResolvedGwenConfig = {
    engine: { ...ENGINE_DEFAULTS, targetFPS, variant: "light" },
    // Same rule as the engine: `debug` when `engine.debug` is true, otherwise `warn`.
    logger: { minLevel: user.engine?.debug === true ? "debug" : "warn" },
    modules: [],
  };
  const merged = mergeLayers<ResolvedGwenConfig>(base, user);
  const engine = merged.engine;
  if (isPlainRecord(engine)) {
    issues.push(...checkEngineConfig(engine, "@gwenjs/app", "engine."));
  } else {
    pushObjectIssue("engine", engine, issues);
  }
  if (!isPlainRecord(merged.logger)) pushObjectIssue("logger", merged.logger, issues);
  issues.push(...configDataIssues(recordOf(merged)));
  if (issues.length > 0) throw new GwenAppConfigError(configFile, issues);
  checkConfigDeclarations(recordOf(merged));
  Object.defineProperty(merged, EXPLICIT_VARIANT, {
    value: user.engine?.variant,
    enumerable: false,
  });
  return attachConfigFile(merged, configFile);
}

/**
 * Loads `gwen.config.ts` from `rootDir` and resolves it with {@link resolveLoadedConfig}.
 *
 * @throws {GwenConfigLoadError} `APP:CONFIG_LOAD_FAILED` when the file is missing or cannot be evaluated.
 * @throws {GwenAppConfigError} `APP:CONFIG_INVALID`, see {@link resolveLoadedConfig}.
 * @throws {GwenError} `APP:PLUGIN_NOT_DECLARATIVE`, see {@link resolveLoadedConfig}.
 */
export async function resolveGwenConfig(
  rootDir?: string,
  options?: { readonly fresh?: boolean },
): Promise<ResolvedGwenConfig> {
  const { config, configFile } = await loadRawGwenConfig(rootDir ?? process.cwd(), options);
  return resolveLoadedConfig(config, configFile);
}
