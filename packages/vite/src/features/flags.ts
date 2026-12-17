/**
 * From the config and the uses found to the value of each build flag.
 * A feature set to `false` and still needed fails with `VITE:FEATURE_OFF`: a use of it, a feature
 * it follows that is on, or a scene directory when it is `scenes`.
 */
import { GwenError } from "@gwenjs/schema";
import { ViteErrorCodes } from "../errors.generated.js";
import { devHint } from "../pipeline/dev-hint.js";
import { ENGINE_FEATURES, type FeatureEntry, type FeatureUse } from "./names.js";

/** `features` of the config: feature name to `true`, `false` or absent. */
export type FeaturesOption = Readonly<Record<string, boolean | undefined>>;

/** What is known before any module is read. */
export interface FeaturePlan {
  readonly table: readonly FeatureEntry[];
  /** Features with a value before the scan, and why. */
  readonly fixed: ReadonlyMap<string, { readonly on: boolean; readonly why: string }>;
}

/** Why a feature is on, and whether a use proves it (a doubt does not). */
interface Cause {
  readonly text: string;
  readonly sure: boolean;
}

/** `VITE:FEATURE_OFF`: `what` says who needs the feature, `fix` how to go on. */
function featureOff(what: string, fix: string): GwenError {
  return new GwenError(ViteErrorCodes.FEATURE_OFF, what, {
    composable: "gwen",
    hint: devHint(fix),
  });
}

/** A feature the config sets to `false` while `source`, which it follows, is on. */
function sourceOn(why: string, source: string, cause: string, name: string): GwenError {
  return featureOff(
    `${why}, but "${source}" is on: ${cause}.`,
    `Set features.${name} to true in gwen.config.ts, or remove what turns "${source}" on.`,
  );
}

/**
 * The feature table and the values the config fixes. Throws `VITE:FEATURE_OFF` when the config
 * sets a feature to `false` and another value or the project needs it.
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
  if (facts.scenes === true) {
    const scenes = fixed.get("scenes");
    if (scenes === undefined) fixed.set("scenes", { on: true, why: "the project has src/scenes" });
    else if (!scenes.on) {
      throw featureOff(
        `src/scenes needs the feature "scenes", but ${scenes.why}.`,
        "Set features.scenes to true in gwen.config.ts, or remove src/scenes.",
      );
    }
  }
  // The hidden-tab hold has no use to find: it is on unless the config says no.
  if (!fixed.has("hiddenHold")) fixed.set("hiddenHold", { on: true, why: "it is on by default" });
  // A false feature stays false: no feature it follows may be on already.
  for (const entry of ENGINE_FEATURES) {
    const own = fixed.get(entry.name);
    if (own === undefined || own.on) continue;
    for (const source of entry.with) {
      const found = fixed.get(source);
      if (found?.on === true) throw sourceOn(own.why, source, found.why, entry.name);
    }
  }
  return { table: ENGINE_FEATURES, fixed };
}

/**
 * The value of every feature. `uses` are the uses of the modules of the build; `undefined`
 * (before the scan, and in dev) gives only the values that are already certain.
 * Throws `VITE:FEATURE_OFF` for a use of a feature the config sets to `false` (a use the scan only
 * doubts is ignored), and for a feature that needs a `false` one.
 */
export function resolveFeatures(
  plan: FeaturePlan,
  uses: readonly FeatureUse[] | undefined,
): Map<string, boolean> {
  const on = new Map<string, Cause>();
  for (const [name, value] of plan.fixed) {
    if (value.on) on.set(name, { text: value.why, sure: true });
  }
  for (const use of uses ?? []) {
    const fixed = plan.fixed.get(use.feature);
    if (fixed?.on === false) {
      if (use.doubt) continue;
      throw featureOff(
        `${use.file}:${use.line} uses ${use.what}, but ${fixed.why}.`,
        `Set features.${use.feature} to true in gwen.config.ts, or remove this use.`,
      );
    }
    const known = on.get(use.feature);
    if (known === undefined || (!known.sure && !use.doubt)) {
      on.set(use.feature, { text: `${use.file}:${use.line} uses ${use.what}`, sure: !use.doubt });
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
          throw sourceOn(own.why, sure, cause.text, entry.name);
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
