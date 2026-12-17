import {
  formatReceived,
  GWEN_ENGINE_FEATURES,
  type GwenConfigIssue,
  type GwenFeatureRule,
} from "@gwenjs/schema";
import type { GwenBuildHooks, GwenModule } from "@gwenjs/kit/module";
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
  return text("from") && (text("import") || (text("call") && text("option")));
}

function strings(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return undefined;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    items.push(item);
  }
  return items;
}

function rules(value: unknown): GwenFeatureRule[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return undefined;
  const items: GwenFeatureRule[] = [];
  for (const item of value) {
    if (!isRule(item)) return undefined;
    items.push(item);
  }
  return items;
}

/** The entry of a declaration with `name`. Pushes an issue for each malformed field. */
function declared(
  declaration: Record<string, unknown>,
  name: string,
  module: string,
  issues: GwenConfigIssue[],
): ModuleFeature {
  const path = `${module}.features.${name}`;
  const flag = declaration["flag"];
  const uses = rules(declaration["uses"]);
  const withNames = strings(declaration["with"]);
  const packages = strings(declaration["packages"]);
  if (uses === undefined)
    issues.push(
      issue(
        path,
        "uses: an array of { import, from } or { call, option, from }",
        declaration["uses"],
        module,
      ),
    );
  if (withNames === undefined)
    issues.push(issue(path, "with: an array of feature names", declaration["with"], module));
  if (packages === undefined)
    issues.push(
      issue(path, "packages: an array of package names", declaration["packages"], module),
    );
  if (flag !== undefined && !(typeof flag === "string" && FLAG_FORM.test(flag)))
    issues.push(issue(path, 'a flag "__GWEN_<NAME>__"', flag, module));
  const base = {
    name,
    module,
    required: false,
    uses: uses ?? [],
    with: withNames ?? [],
    packages: packages ?? [],
  };
  return typeof flag === "string" ? { ...base, flag } : base;
}

/**
 * The features the modules declare, in module order, and the issues they raise: a flag for an
 * engine feature, a feature or a flag with two owners, a malformed declaration, a bare name no
 * module owns. Only a declaration with a `flag` owns a name.
 */
export function moduleFeatures(modules: readonly GwenModule[]): ModuleFeaturePlan {
  const issues: GwenConfigIssue[] = [];
  const known: string[] = [...GWEN_ENGINE_FEATURES];
  const owners = new Map<string, string>();
  const flags = new Map<string, { module: string; name: string }>();
  for (const mod of modules) {
    const module = mod.meta.name;
    for (const item of mod.features ?? []) {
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
  const entries: ModuleFeature[] = [];
  for (const mod of modules) {
    const module = mod.meta.name;
    for (const item of mod.features ?? []) {
      if (typeof item === "string") {
        if (!known.includes(item))
          issues.push(issue(`${module}.features.${item}`, nameList(known), item, module));
        entries.push({ name: item, module, required: true, uses: [], with: [], packages: [] });
      } else if (isPlainRecord(item) && typeof item["name"] === "string" && item["name"] !== "") {
        entries.push(declared(item, item["name"], module, issues));
      } else {
        issues.push(issue(`${module}.features`, "a feature name or a declaration", item, module));
      }
    }
  }
  return { entries, known, issues };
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
