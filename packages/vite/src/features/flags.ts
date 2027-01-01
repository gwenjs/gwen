/**
 * From the config and the uses found to the value of each build flag.
 * A feature set to `false` and still needed fails with `VITE:FEATURE_OFF`: a use of it, a feature
 * it follows that is on, or a scene directory when it is `scenes`.
 */
import { GwenError } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { devHint } from "../pipeline/dev-hint.js";
import {
  ENGINE_FEATURES,
  ENGINE_RULES,
  type DeclaredRule,
  type FeatureEntry,
  type FeatureUse,
  type ModuleFeatureInput,
} from "./names.js";

/**
 * Writes the place a message names for a use: `file:line` of the line the author wrote, or the file
 * alone. `use.line` is a line of the text the scan read, the compiled one: no message writes it.
 */
export type PlaceOf = (use: FeatureUse) => string;

/** The writer of a caller that has no source to read. */
export const fileAlone: PlaceOf = (use) => use.file;

/** `features` of the config: feature name to `true`, `false` or absent. */
export type FeaturesOption = Readonly<Record<string, boolean | undefined>>;

/** What is known before any module is read. */
export interface FeaturePlan {
  readonly table: readonly FeatureEntry[];
  /** Features with a value before the scan, and why. */
  readonly fixed: ReadonlyMap<
    string,
    { readonly on: boolean; readonly why: string; readonly module?: string }
  >;
  /** The rules the modules declare, for the scan. */
  readonly rules: readonly DeclaredRule[];
}

/** Why a feature is on, and whether a use proves it (a doubt does not). */
interface Cause {
  /** Read only to write a message: the place of a use costs a read of its source. */
  readonly text: () => string;
  readonly sure: boolean;
}

/** `VITE:FEATURE_OFF`: `what` says who needs the feature, `fix` how to go on. */
function featureOff(what: string, fix: string): GwenError {
  return new GwenError(ViteErrorCodes.FEATURE_OFF, what, {
    composable: "gwen",
    hint: devHint(fix),
  });
}

/**
 * The way out of a feature fixed `false`. A module that turned it off is not undone in
 * `gwen.config.ts`: `features.<name>: true` fails against it. The way out is its option.
 */
function wayOut(own: { readonly module?: string }, name: string, thing: string): string {
  if (own.module === undefined)
    return `Set features.${name} to true in gwen.config.ts, or ${thing}.`;
  return `Change the module option that turns "${name}" off in "${own.module}", or ${thing}.`;
}

/**
 * The build warning for a use the scan only doubts, of a feature fixed `false`: the build passes
 * and leaves its code out. `at` is `file:line`, or the file alone. `undefined` when not `false`.
 */
export function leftOutWarning(plan: FeaturePlan, use: FeatureUse, at: string): string | undefined {
  const own = plan.fixed.get(use.feature);
  if (own === undefined || own.on) return undefined;
  const config =
    use.feature === "prefabInit"
      ? "write `init` in the call, or remove the flag"
      : `set \`features.${use.feature}\` to true in \`gwen.config.ts\``;
  const fix =
    own.module === undefined
      ? `If the code is needed, ${config}.`
      : wayOut(own, use.feature, "remove this use");
  return (
    `[gwen:features] "${use.feature}" is false, and the build cannot read one use. ` +
    `At ${at}: ${use.what}. The code of the feature is left out of the build. ${fix}`
  );
}

/** A feature the config sets to `false` while `source`, which it follows, is on. */
function sourceOn(
  own: { readonly why: string; readonly module?: string },
  source: string,
  cause: string,
  entry: FeatureEntry,
): GwenError {
  const owner =
    entry.owner === "engine"
      ? ""
      : `The module "${entry.owner}" owns "${entry.name}", which follows "${source}": `;
  return featureOff(
    `${owner}${own.why}, but "${source}" is on: ${cause}.`,
    wayOut(own, entry.name, `remove what turns "${source}" on`),
  );
}

/**
 * The engine table, with the features the modules own and the `with` they add. A feature a module
 * owns has a flag; one without is an engine feature the module only uses.
 */
function tableOf(modules: readonly ModuleFeatureInput[]): FeatureEntry[] {
  const table: FeatureEntry[] = [...ENGINE_FEATURES];
  for (const feature of modules) {
    if (feature.flag === undefined || table.some((entry) => entry.name === feature.name)) continue;
    table.push({ name: feature.name, flag: feature.flag, owner: feature.module, with: [] });
  }
  return table.map((entry) => ({
    ...entry,
    with: [...entry.with, ...modules.filter((m) => m.name === entry.name).flatMap((m) => m.with)],
  }));
}

/**
 * The feature table and the values the config and the modules fix. Throws `VITE:FEATURE_OFF` when
 * the config sets a feature to `false` and another value, a module or the project needs it.
 * `facts.scenes`: the project has a scene directory. `modules`: `GwenApp.features.list()`.
 */
export function planFeatures(
  option: FeaturesOption = {},
  facts: { readonly scenes?: boolean } = {},
  modules: readonly ModuleFeatureInput[] = [],
): FeaturePlan {
  const table = tableOf(modules);
  const fixed = new Map<string, { on: boolean; why: string; module?: string }>();
  for (const [name, on] of Object.entries(option)) {
    if (on === undefined) continue;
    fixed.set(name, { on, why: `features.${name} is ${String(on)} in the config` });
  }
  // A module that turns a feature off: checked before the modules that need it.
  for (const feature of modules) {
    if (feature.off !== true) continue;
    const own = fixed.get(feature.name);
    const why = `the module "${feature.module}" turns "${feature.name}" off`;
    if (own?.on === true) {
      throw featureOff(
        `${own.why}, but ${why}.`,
        wayOut(
          { module: feature.module },
          feature.name,
          `remove features.${feature.name} from gwen.config.ts`,
        ),
      );
    }
    if (own?.module === undefined)
      fixed.set(feature.name, { on: false, why, module: feature.module });
  }
  for (const feature of modules) {
    if (!feature.required) continue;
    const own = fixed.get(feature.name);
    if (own === undefined) {
      fixed.set(feature.name, { on: true, why: `the module "${feature.module}" needs it` });
    } else if (!own.on) {
      throw featureOff(
        `The module "${feature.module}" needs the feature "${feature.name}", but ${own.why}.`,
        wayOut(own, feature.name, `remove the module "${feature.module}"`),
      );
    }
  }
  if (facts.scenes === true) {
    const scenes = fixed.get("scenes");
    if (scenes === undefined) fixed.set("scenes", { on: true, why: "the project has src/scenes" });
    else if (!scenes.on) {
      throw featureOff(
        `src/scenes needs the feature "scenes", but ${scenes.why}.`,
        wayOut(scenes, "scenes", "remove src/scenes"),
      );
    }
  }
  // The hidden-tab hold has no use to find: it is on unless the config says no.
  if (!fixed.has("hiddenHold")) fixed.set("hiddenHold", { on: true, why: "it is on by default" });
  // A false feature stays false: no feature it follows may be on already.
  for (const entry of table) {
    const own = fixed.get(entry.name);
    if (own === undefined || own.on) continue;
    for (const source of entry.with) {
      const found = fixed.get(source);
      if (found?.on === true) throw sourceOn(own, source, found.why, entry);
    }
  }
  const moduleRules = modules.flatMap((feature) =>
    feature.uses.map((rule) => ({
      feature: feature.name,
      rule,
      module: feature.module,
      packages: feature.packages,
    })),
  );
  return { table, fixed, rules: [...ENGINE_RULES, ...moduleRules] };
}

/**
 * The value of every feature. `uses` are the uses of the modules of the build; `undefined`
 * (before the scan, and in dev) gives only the values that are already certain.
 * Throws `VITE:FEATURE_OFF` for a use of a feature the config sets to `false`, and for a feature
 * that needs a `false` one. A use the scan only doubts does not fail: `gwen:features` warns at the
 * end of the build (see {@link leftOutWarning}), but not for a silent one (`x[name](…)` of a
 * `method` rule), which only `engine.debug` lists.
 * `place` writes where a use is in a message, and is called only when one is written.
 */
export function resolveFeatures(
  plan: FeaturePlan,
  uses: readonly FeatureUse[] | undefined,
  place: PlaceOf = fileAlone,
): Map<string, boolean> {
  const on = new Map<string, Cause>();
  for (const [name, value] of plan.fixed) {
    if (value.on) on.set(name, { text: () => value.why, sure: true });
  }
  for (const use of uses ?? []) {
    const fixed = plan.fixed.get(use.feature);
    if (fixed?.on === false) {
      if (use.doubt) continue;
      throw featureOff(
        `${place(use)} uses ${use.what}, but ${fixed.why}.`,
        wayOut(fixed, use.feature, "remove this use"),
      );
    }
    const known = on.get(use.feature);
    if (known === undefined || (!known.sure && !use.doubt)) {
      on.set(use.feature, { text: () => `${place(use)} uses ${use.what}`, sure: !use.doubt });
    }
  }
  // `with`: a feature follows the ones it serves. Loop until nothing changes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const entry of plan.table) {
      const own = plan.fixed.get(entry.name);
      const sure = entry.with.find((name) => on.get(name)?.sure === true);
      if (own?.on === false) {
        const cause = sure === undefined ? undefined : on.get(sure);
        if (sure !== undefined && cause !== undefined) {
          throw sourceOn(own, sure, cause.text(), entry);
        }
        continue;
      }
      const source = sure ?? entry.with.find((name) => on.has(name));
      const cause = source === undefined ? undefined : on.get(source);
      if (cause === undefined) continue;
      const current = on.get(entry.name);
      if (current !== undefined && (current.sure || !cause.sure)) continue;
      on.set(entry.name, cause);
      changed = true;
    }
  }
  const values = new Map<string, boolean>();
  for (const entry of plan.table) {
    if (on.has(entry.name)) values.set(entry.name, true);
    else if (uses !== undefined || plan.fixed.has(entry.name)) values.set(entry.name, false);
  }
  return values;
}

/** The defines of the features that have a value: flag name to `"true"` or `"false"`. */
export function definesOf(
  plan: FeaturePlan,
  values: ReadonlyMap<string, boolean>,
): Record<string, string> {
  const defines: Record<string, string> = {};
  for (const entry of plan.table) {
    const value = values.get(entry.name);
    if (value !== undefined) defines[entry.flag] = String(value);
  }
  return defines;
}
