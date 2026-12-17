/** One feature: its `features` key and the define its runtime code reads. */
export interface FeatureEntry {
  readonly name: string;
  readonly flag: string;
  readonly owner: string;
  readonly with: readonly string[];
}

/** One use of a feature in a module. */
export interface FeatureUse {
  readonly feature: string;
  readonly what: string;
  readonly file: string;
  /** 1-based. */
  readonly line: number;
  readonly doubt: boolean;
}

/** The features of the engine. */
export const ENGINE_FEATURES: readonly FeatureEntry[] = [];
