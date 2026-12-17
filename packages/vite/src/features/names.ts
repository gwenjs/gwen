/**
 * The feature table of the build: the optional features of the engine and the define each
 * one reads at runtime. A module cannot add a row here.
 */
import type { GwenFeatureRule } from "@gwenjs/schema";

/** One feature: its `features` key and the define its runtime code reads. */
export interface FeatureEntry {
  readonly name: string;
  readonly flag: string;
  /** `engine`, or the `meta.name` of the module that declares the feature. */
  readonly owner: string;
  /** The feature is also on when one of these is on. */
  readonly with: readonly string[];
}

/** One rule of a module, with the feature it turns on and the packages it does not read. */
export interface DeclaredRule {
  readonly feature: string;
  readonly rule: GwenFeatureRule;
  /** The `meta.name` of the module that declares the rule. */
  readonly module: string;
  readonly packages: readonly string[];
}

/** One use of a feature in a module. */
export interface FeatureUse {
  readonly feature: string;
  /** What the use looks like, for a build note. */
  readonly what: string;
  readonly file: string;
  /** 1-based. */
  readonly line: number;
  /** True when the scan cannot prove the use and turns the flag on to stay safe. */
  readonly doubt: boolean;
}

const SCENE_FEATURES = [
  "sceneStack",
  "sceneKeepAlive",
  "sceneGuards",
  "scenePreload",
  "sceneHistory",
];

const engine = (name: string, flag: string, also: readonly string[] = []): FeatureEntry => ({
  name,
  flag,
  owner: "engine",
  with: also,
});

/** The features of the engine. `sceneNavigation` has no row yet. */
export const ENGINE_FEATURES: readonly FeatureEntry[] = [
  // Every scene feature needs scenes.
  engine("scenes", "__GWEN_SCENES__", SCENE_FEATURES),
  engine("sceneStack", "__GWEN_SCENE_STACK__"),
  engine("sceneKeepAlive", "__GWEN_SCENE_KEEPALIVE__"),
  engine("sceneGuards", "__GWEN_SCENE_GUARDS__"),
  engine("scenePreload", "__GWEN_SCENE_PRELOAD__"),
  engine("sceneHistory", "__GWEN_SCENE_HISTORY__"),
  // A scene change and the hidden tab hold the simulation.
  engine("simulationHold", "__GWEN_SIM_HOLD__", ["scenes", "hiddenHold"]),
  engine("hiddenHold", "__GWEN_HIDDEN_HOLD__"),
];
