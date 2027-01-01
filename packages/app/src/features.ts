import {
  formatReceived,
  GWEN_ENGINE_FEATURES,
  type GwenConfigIssue,
  type GwenFeatureRule,
} from "@gwenjs/schema";
import type { GwenBuildHooks, AnyGwenModule } from "@gwenjs/kit/module";
import type { Hookable } from "hookable";
import { GwenAppConfigError } from "./config-error";
import { isPlainRecord } from "./merge";

const OWNER = "@gwenjs/app";
const FLAG_FORM = /^__GWEN_[A-Z][A-Z0-9_]*__$/;

/** One feature of a module, as `GwenApp.features.list()` gives it. */
export interface ModuleFeature {
  /** The key in `features` of `gwen.config.ts`. */
  readonly name: string;
  /** `meta.name` of the module that declares or needs it. */
  readonly module: string;
  /** The module needs the feature in every build: a bare name, or `kit.useFeature`. */
  readonly required: boolean;
  /** The define the runtime reads. Present when the module owns the feature. */
  readonly flag?: string;
  /** The module fixes the feature to `false`. Absent when it does not. */
  readonly off?: true;
  readonly uses: readonly GwenFeatureRule[];
  readonly with: readonly string[];
  readonly packages: readonly string[];
}

/** The features of the modules of the last `setupModules`. */
export interface ModuleFeatureList {
  /** A fresh array, in module order, then the `kit.useFeature` calls. */
  list(): ModuleFeature[];
}

/** What the modules declare: the entries, the names a `features` key may hold, the issues. */
export interface ModuleFeaturePlan {
  entries: ModuleFeature[];
  known: string[];
  issues: GwenConfigIssue[];
}

function issue(path: string, expected: string, value: unknown, owner = OWNER): GwenConfigIssue {
  return { path, expected, received: formatReceived(value), owner };
}

function nameList(names: readonly string[]): string {
  return `one of ${names.map((name) => `"${name}"`).join(", ")}`;
}

/**
 * Issues of the `features` key of `gwen.config.ts`: a plain object of feature name to boolean.
 * `known` holds the names allowed: the engine's, and the ones a module owns.
 */
export function featureIssues(
  value: unknown,
  known: readonly string[] = GWEN_ENGINE_FEATURES,
): GwenConfigIssue[] {
  if (value === undefined) return [];
  if (!isPlainRecord(value))
    return [issue("features", "an object of feature name to boolean", value)];
  const issues: GwenConfigIssue[] = [];
  for (const name of Object.keys(value)) {
    const path = `features.${name}`;
    const entry = value[name];
    if (!known.includes(name)) issues.push(issue(path, nameList(known), entry));
    else if (entry !== undefined && typeof entry !== "boolean")
      issues.push(issue(path, "true or false", entry));
  }
  return issues;
}

function isRule(value: unknown): value is GwenFeatureRule {
  if (!isPlainRecord(value)) return false;
  const text = (key: string) => typeof value[key] === "string" && value[key] !== "";
  if ("method" in value) return namesMethod(value);
  if ("service" in value) return text("service");
  if (!text("from")) return false;
  if (text("import")) return true;
  if (!text("call")) return false;
  if (!("option" in value)) return comparesArgument(value);
  return text("option") && (value["topLevel"] === undefined || value["topLevel"] === true);
}

/** A `call` rule with no `option`: the index of the argument and the value it is compared with. */
function comparesArgument({ argument, value }: Record<string, unknown>): boolean {
  return isIndex(argument) && isCompared(value);
}

function isIndex(argument: unknown): boolean {
  return typeof argument === "number" && Number.isInteger(argument) && argument >= 0;
}

function isCompared(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

/** A `method` rule: a method, an option, and no key of another rule. */
function namesMethod(rule: Record<string, unknown>): boolean {
  if (["from", "import", "call", "service", "doubt"].some((key) => key in rule)) return false;
  const { method, option, argument, value, topLevel } = rule;
  if (!isText(method) || method === "" || !isText(option) || option === "") return false;
  if (topLevel !== undefined && topLevel !== true) return false;
  if (argument !== undefined && !isIndex(argument)) return false;
  return value === undefined || isCompared(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/** `value` as a list of items that all pass `accept`. Absent gives `[]`, anything else `undefined`. */
function listOf<T>(value: unknown, accept: (item: unknown) => item is T): T[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(accept)) return undefined;
  return value;
}

/** The entry of a declaration with `name`. Pushes an issue for each malformed field. */
function declared(
  declaration: Record<string, unknown>,
  name: string,
  module: string,
  issues: GwenConfigIssue[],
): ModuleFeature {
  const path = `${module}.features.${name}`;
  const bad = (expected: string, value: unknown) =>
    issues.push(issue(path, expected, value, module));
  const flag = declaration["flag"];
  const off = declaration["off"];
  const uses = listOf(declaration["uses"], isRule);
  const withNames = listOf(declaration["with"], isText);
  const packages = listOf(declaration["packages"], isText);
  if (uses === undefined)
    bad(
      "uses: an array of { import, from }, { call, from, option }, " +
        "{ call, from, argument, value }, { service } or { method, option }",
      declaration["uses"],
    );
  if (withNames === undefined) bad("with: an array of feature names", declaration["with"]);
  if (packages === undefined) bad("packages: an array of package names", declaration["packages"]);
  if (flag !== undefined && !(typeof flag === "string" && FLAG_FORM.test(flag)))
    bad('a flag "__GWEN_<NAME>__"', flag);
  if (off !== undefined && off !== true) bad("off: true", off);
  const base = {
    name,
    module,
    required: false,
    uses: uses ?? [],
    with: withNames ?? [],
    packages: packages ?? [],
  };
  const entry = typeof flag === "string" ? { ...base, flag } : base;
  return off === true ? { ...entry, off } : entry;
}

/**
 * The list a module declares, as a list. A function gets the resolved `options`. A function that
 * throws, or a value that is not a list, pushes an issue and gives `[]`.
 */
function listOfModule(
  mod: AnyGwenModule,
  options: Record<string, unknown>,
  issues: GwenConfigIssue[],
): readonly unknown[] {
  const module = mod.meta.name;
  const bad = (received: string) =>
    issues.push({
      path: `${module}.features`,
      expected: "a list of features, or a function of the options that returns one",
      received,
      owner: module,
    });
  const features = mod.features;
  if (features === undefined) return [];
  let result: unknown = features;
  if (typeof features === "function") {
    try {
      result = features(options);
    } catch (error) {
      bad(`a function that threw: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }
  if (!Array.isArray(result)) {
    bad(formatReceived(result));
    return [];
  }
  return result;
}

/**
 * The features the modules declare, in module order, and the issues they raise: a flag for an
 * engine feature, a feature or a flag with two owners, a malformed declaration, a bare name no
 * module owns. Only a declaration with a `flag` owns a name. A `features` function is called
 * once per module, with `optionsOf(module)`, and both passes read that result.
 *
 * `sources` are modules the build does not run (a framework provider's). A flag-less name that no
 * module of the build owns takes the declaration of the first source that owns it, listed after
 * the entries of the modules.
 */
export function moduleFeatures(
  modules: readonly AnyGwenModule[],
  optionsOf: (mod: AnyGwenModule) => Record<string, unknown>,
  sources: readonly AnyGwenModule[] = [],
): ModuleFeaturePlan {
  const issues: GwenConfigIssue[] = [];
  const lists = new Map<AnyGwenModule, readonly unknown[]>();
  for (const mod of modules) lists.set(mod, listOfModule(mod, optionsOf(mod), issues));
  const known: string[] = [...GWEN_ENGINE_FEATURES];
  const owners = new Map<string, string>();
  const flags = new Map<string, { module: string; name: string }>();
  for (const mod of modules) {
    const module = mod.meta.name;
    for (const item of lists.get(mod) ?? []) {
      if (!isPlainRecord(item) || typeof item["name"] !== "string") continue;
      const name = item["name"];
      const flag = item["flag"];
      if (typeof flag !== "string") continue;
      if (GWEN_ENGINE_FEATURES.includes(name)) {
        issues.push({
          path: `${module}.features.${name}`,
          expected: "a feature name that is not an engine feature",
          received: `"${name}" is an engine feature`,
          owner: module,
        });
        continue;
      }
      const first = owners.get(name);
      if (first === undefined) {
        owners.set(name, module);
        known.push(name);
      } else if (first !== module) {
        issues.push({
          path: `features.${name}`,
          expected: "a feature owned by one module",
          received: `"${name}" (${flag}) declared by "${first}" and "${module}"`,
          owner: module,
          conflictsWith: first,
        });
      }
      const flagOwner = flags.get(flag);
      if (flagOwner === undefined) flags.set(flag, { module, name });
      else if (flagOwner.module !== module) {
        issues.push({
          path: `features.${name}`,
          expected: "a flag owned by one feature",
          received: `"${name}" (${flag}) declared by "${flagOwner.module}" and "${module}"`,
          owner: module,
          conflictsWith: flagOwner.module,
        });
      }
    }
  }
  const provided = sourceFeatures(modules, lists, sources, optionsOf, known, issues);
  const entries: ModuleFeature[] = [];
  for (const mod of modules) {
    const module = mod.meta.name;
    for (const item of lists.get(mod) ?? []) {
      if (typeof item === "string") {
        if (!known.includes(item))
          issues.push(issue(`${module}.features.${item}`, nameList(known), item, module));
        entries.push({ name: item, module, required: true, uses: [], with: [], packages: [] });
      } else if (isPlainRecord(item) && typeof item["name"] === "string" && item["name"] !== "") {
        const name = item["name"];
        if (item["flag"] === undefined && !known.includes(name))
          issues.push(issue(`${module}.features.${name}`, nameList(known), name, module));
        entries.push(declared(item, name, module, issues));
      } else {
        issues.push(issue(`${module}.features`, "a feature name or a declaration", item, module));
      }
    }
  }
  return { entries: [...entries, ...provided], known, issues };
}

/**
 * The declarations of `sources` that own a name a module of the build extends without a flag.
 * Pushes the names to `known`, so the config's `features` key accepts them.
 */
function sourceFeatures(
  modules: readonly AnyGwenModule[],
  lists: ReadonlyMap<AnyGwenModule, readonly unknown[]>,
  sources: readonly AnyGwenModule[],
  optionsOf: (mod: AnyGwenModule) => Record<string, unknown>,
  known: string[],
  issues: GwenConfigIssue[],
): ModuleFeature[] {
  const wanted = new Set<string>();
  for (const mod of modules) {
    for (const item of lists.get(mod) ?? []) {
      if (isPlainRecord(item) && typeof item["name"] === "string" && item["flag"] === undefined)
        wanted.add(item["name"]);
    }
  }
  const provided: ModuleFeature[] = [];
  for (const source of sources) {
    for (const item of listOfModule(source, optionsOf(source), issues)) {
      if (!isPlainRecord(item) || typeof item["name"] !== "string") continue;
      const name = item["name"];
      if (typeof item["flag"] !== "string" || !wanted.has(name) || known.includes(name)) continue;
      known.push(name);
      provided.push(declared(item, name, source.meta.name, issues));
    }
  }
  return provided;
}

/** One call of `kit.useFeature`. */
interface FeatureUse {
  readonly module: string;
  readonly name: string;
}

/** Issues for the `kit.useFeature` calls whose name no engine feature or module owns. */
function featureUseIssues(
  uses: readonly FeatureUse[],
  known: readonly string[],
): GwenConfigIssue[] {
  return uses
    .filter((use) => !known.includes(use.name))
    .map((use) => ({
      path: `${use.module}.useFeature`,
      expected: nameList(known),
      received: `"${use.name}" in setup of "${use.module}"`,
      owner: use.module,
    }));
}

function usedFeature(use: FeatureUse): ModuleFeature {
  return { name: use.name, module: use.module, required: true, uses: [], with: [], packages: [] };
}

/**
 * The features of one `GwenApp`: the ones the modules declare, then the `kit.useFeature` calls.
 * `start` runs when the modules are prepared. The check of the calls runs at `build:done`,
 * after every `setup`.
 */
export class FeatureRegistry implements ModuleFeatureList {
  private entries: ModuleFeature[] = [];
  private uses: FeatureUse[] = [];
  private known: readonly string[] = [];
  private configFile = "";

  constructor(hooks: Pick<Hookable<GwenBuildHooks>, "hook">) {
    hooks.hook("build:done", () => this.finish());
  }

  list(): ModuleFeature[] {
    return [...this.entries];
  }

  /** Begins a run: the entries the modules declare, the names they own, no call yet. */
  start(declared: readonly ModuleFeature[], known: readonly string[], configFile: string): void {
    this.entries = [...declared];
    this.uses = [];
    this.known = known;
    this.configFile = configFile;
  }

  /** Records a `useFeature` call of `module`. The name is checked once every `setup` has run. */
  use(module: string, name: string): void {
    this.uses.push({ module, name });
  }

  /**
   * Adds one required entry per call.
   *
   * @throws {GwenAppConfigError} `APP:CONFIG_INVALID` when a name is not a known feature.
   */
  private finish(): void {
    const unknown = featureUseIssues(this.uses, this.known);
    if (unknown.length > 0) throw new GwenAppConfigError(this.configFile, unknown);
    for (const use of this.uses) {
      const same = (entry: ModuleFeature) =>
        entry.required && entry.module === use.module && entry.name === use.name;
      if (!this.entries.some(same)) this.entries.push(usedFeature(use));
    }
    this.uses = [];
  }
}
