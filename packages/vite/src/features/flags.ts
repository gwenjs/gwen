import type { FeatureEntry, FeatureUse } from "./names.js";

export type FeaturesOption = Readonly<Record<string, boolean | undefined>>;

export interface FeaturePlan {
  readonly table: readonly FeatureEntry[];
  readonly fixed: ReadonlyMap<string, { readonly on: boolean; readonly why: string }>;
}

export function planFeatures(
  _option: FeaturesOption = {},
  _facts: { readonly scenes?: boolean } = {},
): FeaturePlan {
  return { table: [], fixed: new Map() };
}

export function resolveFeatures(
  _plan: FeaturePlan,
  _uses: readonly FeatureUse[] | undefined,
): Map<string, boolean> {
  return new Map();
}

export function definesOf(
  _plan: FeaturePlan,
  _values: ReadonlyMap<string, boolean>,
): Record<string, string> {
  return {};
}
