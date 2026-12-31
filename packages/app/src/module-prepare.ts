import type { AnyGwenModule } from "@gwenjs/kit/module";
import { formatReceived, type GwenConfigIssue } from "@gwenjs/schema";
import { BUILT_IN_MODULES } from "./built-in-modules";
import { readConfigFile, type ResolvedGwenConfig } from "./config";
import { featureIssues, moduleFeatures, type FeatureRegistry } from "./features";
import { isPlainRecord, mergeLayers, recordOf } from "./merge";
import { optimizerIssues } from "./optimizer";

// ─── Constants ─────────────────────────────────────────────────────────────────

/** Keys reserved by GwenUserConfig — must not be used as module configKey. */
const RESERVED_KEYS = new Set([
  "modules",
  "engine",
  "logger",
  "vite",
  "hooks",
  "plugins",
  "viewports",
  "screen",
  "globalCss",
  "localPluginsDir",
  "localModulesDir",
  "mainScene",
  "features",
  "contracts",
  "optimizer",
]);

// ─── Internal helpers ─────────────────────────────────────────────────────────

export interface LoadedModule {
  name: string;
  mod: AnyGwenModule;
  /** Position in `modules`. Absent for a local module. */
  index?: number;
  /** The options of the calls that ask for the module. Absent for a module no call asks for. */
  options?: Readonly<Record<string, unknown>>;
  /** The key `modules` of the call of a listed module. */
  changes?: unknown;
  /** Where the options of a brought module are written, `modules.0.modules.<slot>`. */
  path?: string;
  /** `meta.name` of the first module that brings a module the game does not list. */
  broughtBy?: string | undefined;
}
interface ModuleRun {
  mod: AnyGwenModule;
  options: Record<string, unknown>;
  label: string;
}

function configIssue(
  path: string,
  expected: string,
  received: string,
  owner: string,
  conflictsWith?: string,
): GwenConfigIssue {
  if (conflictsWith === undefined) return { path, expected, received, owner };
  return { path, expected, received, owner, conflictsWith };
}

/** A module given twice in `modules`, when one of the two entries is a module value. */
function twiceIssues(loaded: readonly LoadedModule[]): GwenConfigIssue[] {
  const issues: GwenConfigIssue[] = [];
  const first = new Map<string, LoadedModule>();
  for (const entry of loaded) {
    if (entry.index === undefined) continue;
    const name = entry.mod.meta.name;
    const before = first.get(name);
    if (before === undefined) {
      first.set(name, entry);
    } else if (entry.options !== undefined || before.options !== undefined) {
      issues.push(
        configIssue(
          `modules.${entry.index}`,
          "a module listed once",
          `"${name}" already at modules.${before.index}`,
          "@gwenjs/app",
        ),
      );
    }
  }
  return issues;
}

/** The defaults, each one replaced by the module value of `loaded` that has its name. */
function replaceDefaults(
  defaults: readonly LoadedModule[],
  loaded: readonly LoadedModule[],
): LoadedModule[] {
  return defaults.map(
    (row) =>
      loaded.find(
        (entry) => entry.options !== undefined && entry.mod.meta.name === row.mod.meta.name,
      ) ?? row,
  );
}

const TWEEN_MODULE = "@gwenjs/core:tween";

export function prepareModules(
  config: ResolvedGwenConfig,
  defaults: readonly LoadedModule[],
  loaded: readonly LoadedModule[],
  features: FeatureRegistry,
  featureSources: readonly AnyGwenModule[] = [],
) {
  const record = recordOf(config);
  const slots = replaceDefaults(defaults, loaded);
  const all: LoadedModule[] = [
    ...BUILT_IN_MODULES.map((mod) => ({ name: mod.meta.name, mod })),
    ...slots,
    ...loaded,
  ];
  const earlyMods = new Set<AnyGwenModule>([
    ...BUILT_IN_MODULES,
    ...slots.map((entry) => entry.mod),
  ]);
  // `owners` serves the conflict check. Only the default modules `modules` does not list read a
  // section of the config: `sections` holds their keys, and any other top-level key is unknown.
  const reads = (entry: LoadedModule): boolean =>
    earlyMods.has(entry.mod) && entry.index === undefined;
  const owners = new Map<string, string>();
  const sections = new Set<string>();
  for (const entry of all) {
    const key = entry.mod.meta.configKey;
    if (key && !RESERVED_KEYS.has(key) && !owners.has(key)) {
      owners.set(key, entry.mod.meta.name);
      if (reads(entry)) sections.add(key);
    }
  }
  const unique = [...new Map(all.map((entry) => [entry.mod.meta.name, entry.mod])).values()];
  // The options of every module are resolved first: a `features` function reads them.
  const runIssues: GwenConfigIssue[] = twiceIssues(loaded);
  const builtIn: ModuleRun[] = [];
  const users: ModuleRun[] = [];
  const seenNames = new Set<string>();
  for (const entry of all) {
    const moduleName = entry.mod.meta.name;
    if (seenNames.has(moduleName)) continue;
    seenNames.add(moduleName);
    const run = resolveModuleRun(entry, record, reads(entry), runIssues);
    if (earlyMods.has(entry.mod)) builtIn.push(run);
    else users.push({ ...run, label: entry.name });
  }
  const optionsByName = new Map(
    [...builtIn, ...users].map((run) => [run.mod.meta.name, run.options]),
  );
  const plan = moduleFeatures(
    unique,
    (mod) => optionsByName.get(mod.meta.name) ?? {},
    featureSources,
  );
  const issues: GwenConfigIssue[] = [
    ...featureIssues(record.features, plan.known),
    ...optimizerIssues(record.optimizer),
    ...plan.issues,
  ];
  for (const key of Object.keys(record)) {
    if (RESERVED_KEYS.has(key) || sections.has(key)) continue;
    issues.push(
      configIssue(key, "a known top-level key", formatReceived(record[key]), "@gwenjs/app"),
    );
  }
  for (const { mod } of all) {
    const key = mod.meta.configKey;
    if (!key) continue;
    const name = mod.meta.name;
    const first = owners.get(key);
    let issue: GwenConfigIssue | undefined;
    if (RESERVED_KEYS.has(key)) {
      issue = configIssue(
        key,
        "a configKey that is not reserved by gwen.config",
        `"${key}" declared by module "${name}"`,
        name,
        "@gwenjs/app",
      );
    } else if (first !== undefined && first !== name) {
      issue = configIssue(
        key,
        "a configKey owned by one module",
        `declared by "${first}" and "${name}"`,
        name,
        first,
      );
    }
    if (issue !== undefined) issues.push(issue);
  }
  issues.push(...runIssues);
  // The tween module listed in `modules` is asked for: its runtime stays in the build.
  const listed = loaded.some((entry) => entry.mod.meta.name === TWEEN_MODULE);
  const entries = plan.entries.map((entry) =>
    listed && entry.module === TWEEN_MODULE ? { ...entry, required: true } : entry,
  );
  if (issues.length === 0) features.start(entries, plan.known, readConfigFile(config));
  return { issues, builtIn, users };
}

function resolveModuleRun(
  entry: LoadedModule,
  record: Record<string, unknown>,
  readsSection: boolean,
  issues: GwenConfigIssue[],
): ModuleRun {
  const { mod } = entry;
  const key = mod.meta.configKey;
  const defaults = mod.defaults ?? {};
  const at = entry.index === undefined ? entry.path : `modules.${entry.index}`;
  const owned = key !== undefined && readsSection;
  const user = owned ? record[key] : undefined;
  // The options of the calls, unless the game writes the section of a brought default module.
  if (entry.options !== undefined && at !== undefined && user === undefined) {
    return resolveValueRun(mod, entry.options, at, issues);
  }
  const defaultsRecord = isPlainRecord(defaults) ? defaults : {};
  if (owned && key !== undefined && user !== undefined && !isPlainRecord(user)) {
    issues.push(configIssue(key, "an object", formatReceived(user), mod.meta.name));
    return { mod, options: defaultsRecord, label: mod.meta.name };
  }
  const under = mergeLayers(defaultsRecord, entry.options ?? {});
  const merged = mergeLayers(under, isPlainRecord(user) ? user : {});
  const options = isPlainRecord(merged) ? merged : {};
  if (owned && key !== undefined) {
    pushSerializable(merged, defaults, key, mod.meta.name, issues);
    if (isPlainRecord(merged) && mod.validate) {
      for (const item of mod.validate(merged)) {
        const path = item.path.length === 0 ? key : `${key}.${item.path}`;
        issues.push(
          configIssue(path, item.expected, item.received, mod.meta.name, item.conflictsWith),
        );
      }
    }
  }
  return { mod, options, label: mod.meta.name };
}

/** A module given as a value: its options are the ones of the call, over its defaults. */
function resolveValueRun(
  mod: AnyGwenModule,
  call: Readonly<Record<string, unknown>>,
  path: string,
  issues: GwenConfigIssue[],
): ModuleRun {
  const defaults = mod.defaults ?? {};
  const defaultsRecord = isPlainRecord(defaults) ? defaults : {};
  const merged = mergeLayers(defaultsRecord, call);
  const options = isPlainRecord(merged) ? merged : {};
  pushSerializable(merged, defaults, path, mod.meta.name, issues);
  if (isPlainRecord(merged) && mod.validate) {
    for (const item of mod.validate(merged)) {
      const issuePath = item.path.length === 0 ? path : `${path}.${item.path}`;
      issues.push(
        configIssue(issuePath, item.expected, item.received, mod.meta.name, item.conflictsWith),
      );
    }
  }
  return { mod, options, label: mod.meta.name };
}

function rejectSerializable(
  path: string,
  value: unknown,
  owner: string,
  issues: GwenConfigIssue[],
): void {
  issues.push(configIssue(path, "a JSON-serializable value", formatReceived(value), owner));
}

function pushSerializable(
  value: unknown,
  fallback: unknown,
  path: string,
  owner: string,
  issues: GwenConfigIssue[],
  stack?: WeakSet<object>,
): void {
  if (value === undefined || Object.is(value, fallback)) return;
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  const seen = stack ?? new WeakSet<object>();
  if (Array.isArray(value) || isPlainRecord(value)) {
    if (seen.has(value)) {
      rejectSerializable(path, value, owner, issues);
      return;
    }
    seen.add(value);
    if (Array.isArray(value)) {
      const items = Array.isArray(fallback) ? fallback : [];
      for (let index = 0; index < value.length; index += 1) {
        const item = value[index];
        if (item === undefined) {
          rejectSerializable(`${path}.${index}`, item, owner, issues);
          continue;
        }
        pushSerializable(item, items[index], `${path}.${index}`, owner, issues, seen);
      }
    } else {
      const base = isPlainRecord(fallback) ? fallback : {};
      for (const child of Object.keys(value)) {
        pushSerializable(value[child], base[child], `${path}.${child}`, owner, issues, seen);
      }
    }
    seen.delete(value);
    return;
  }
  rejectSerializable(path, value, owner, issues);
}
