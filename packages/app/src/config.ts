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

export type {
  GwenModuleOptions,
  GwenModuleEntry,
  GwenUserConfig,
  ResolvedGwenConfig,
  GwenBuildHooks,
} from "./types";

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

function pushTupleIssues(modules: unknown, issues: GwenConfigIssue[]): void {
  if (modules === undefined) return;
  const entries = Array.isArray(modules) ? modules : [modules];
  for (let index = 0; index < entries.length; index += 1) {
    const entry: unknown = entries[index];
    if (Array.isArray(modules) && (typeof entry === "string" || isModuleEntryValue(entry)))
      continue;
    issues.push({
      path: Array.isArray(modules) ? `modules.${index}` : "modules",
      expected: "a module name string or a module value",
      received: formatReceived(Array.isArray(modules) ? entry : modules),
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
  pushTupleIssues(user.modules, issues);

  const base: ResolvedGwenConfig = {
    engine: { ...ENGINE_DEFAULTS, variant: "light" },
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
