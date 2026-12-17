/**
 * From the config and the uses found to the value of each build flag.
 * A feature set to `false` keeps `false`, whatever needs it: nothing here throws.
 */
import { ENGINE_FEATURES, type FeatureEntry, type FeatureUse } from "./names.js";

/** `features` of the config: feature name to `true`, `false` or absent. */
export type FeaturesOption = Readonly<Record<string, boolean | undefined>>;

/** What is known before any module is read. */
export interface FeaturePlan {
  readonly table: readonly FeatureEntry[];
  /** Features with a value before the scan, and why. */
  readonly fixed: ReadonlyMap<string, { readonly on: boolean; readonly why: string }>;
}

/**
 * The feature table and the values the config fixes.
 * `facts.scenes`: the project has a scene directory.
 */
export function planFeatures(
  option: FeaturesOption = {},
  facts: { readonly scenes?: boolean } = {},
): FeaturePlan {
  const fixed = new Map<string, { on: boolean; why: string }>();
  for (const [name, on] of Object.entries(option)) {
    if (on === undefined) continue;
    fixed.set(name, { on, why: `features.${name} is ${String(on)} in the config` });
  }
  if (facts.scenes === true && !fixed.has("scenes")) {
    fixed.set("scenes", { on: true, why: "the project has src/scenes" });
  }
  // The hidden-tab hold has no use to find: it is on unless the config says no.
  if (!fixed.has("hiddenHold")) fixed.set("hiddenHold", { on: true, why: "it is on by default" });
  return { table: ENGINE_FEATURES, fixed };
}

/**
 * The value of every feature. `uses` are the uses of the modules of the build; `undefined`
 * (before the scan, and in dev) gives only the values that are already certain.
 * A feature the config sets to `false` stays `false`: a use of it, or a feature that needs it, is ignored.
 */
export function resolveFeatures(
  plan: FeaturePlan,
  uses: readonly FeatureUse[] | undefined,
): Map<string, boolean> {
  const on = new Map<string, boolean>();
  for (const [name, value] of plan.fixed) {
    if (value.on) on.set(name, true);
  }
  for (const use of uses ?? []) {
    if (plan.fixed.get(use.feature)?.on === false) continue;
    on.set(use.feature, true);
  }
  // `with`: a feature follows the ones it serves. Loop until nothing changes.
  for (let changed = true; changed; ) {
    changed = false;
    for (const entry of plan.table) {
      if (on.get(entry.name) === true) continue;
      if (plan.fixed.get(entry.name)?.on === false) continue;
      if (!entry.with.some((name) => on.get(name) === true)) continue;
      on.set(entry.name, true);
      changed = true;
    }
  }
  const values = new Map<string, boolean>();
  for (const entry of plan.table) {
    if (on.get(entry.name) === true) values.set(entry.name, true);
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
