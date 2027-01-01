/**
 * The feature table of the build: the optional features of the engine and the define each
 * one reads at runtime. A module cannot add a row here.
 */
import type { GwenFeatureRule } from "@gwenjs/schema";
import type { GwenDefiner } from "../pipeline/types.js";
import { ACTOR_SOURCES } from "./no-prefab.js";
import { PLACE_EXPORT, PLACE_WHAT } from "./place-3d.js";
import type { Reach } from "./reach.js";

/** One feature: its `features` key and the define its runtime code reads. */
export interface FeatureEntry {
  readonly name: string;
  readonly flag: string;
  /** `engine`, or the `meta.name` of the module that declares the feature. */
  readonly owner: string;
  /** The feature is also on when one of these is on. */
  readonly with: readonly string[];
}

/** One feature of a module, as `GwenApp.features.list()` gives it. */
export interface ModuleFeatureInput {
  /** The key in `features` of `gwen.config.ts`. */
  readonly name: string;
  /** `meta.name` of the module that declares or needs it. */
  readonly module: string;
  /** The module needs the feature in every build. */
  readonly required: boolean;
  /** The define the runtime reads. Present when the module owns the feature. */
  readonly flag?: string;
  /** The module fixes the feature to `false`. */
  readonly off?: true;
  readonly uses: readonly GwenFeatureRule[];
  readonly with: readonly string[];
  readonly packages: readonly string[];
}

/** One rule of a module, with the feature it turns on and the packages it does not read. */
export interface DeclaredRule {
  readonly feature: string;
  readonly rule: GwenFeatureRule;
  /** The `meta.name` of the module that declares the rule. Its own package is not read. */
  readonly module: string;
  /** Other packages of the module that are not read either. */
  readonly packages: readonly string[];
  /**
   * Engine only, with an `import` rule: a call counts unless it is proven to have a prefab, and
   * `from` is a module id, not a package.
   */
  readonly noPrefab?: true;
  /**
   * Engine only, with the `import` rule of `placeActor`: a call counts when its place can hold
   * three numbers, and `from` is a module id. The calls read by name come with it.
   */
  readonly place?: true;
}

/**
 * Marks a use of a `defineScene` that passes on the parameter `index` of the function `binding`
 * (`pass-on.ts`). `tied: false`: the uses as read. `tied: true`: what stays once the calls of the
 * function are read in its place.
 */
export interface Tie {
  readonly kind: "options";
  readonly binding: string;
  readonly index: number;
  readonly tied: boolean;
}

/** On a doubt of a `defineScene` held by the top-level function `binding`: see `engine.debug`. */
export interface Held {
  readonly binding: string;
  /** The rank of the call among those of the function: the same in the source and compiled. */
  readonly nth: number;
  /** The parameter given itself and used another way: a copy of it would be passed on. */
  readonly copy?: { readonly name: string; readonly index: number };
}

/** A rule that names a method and its option, on any receiver. */
export type MethodRule = DeclaredRule & {
  readonly rule: Extract<GwenFeatureRule, { readonly method: string }>;
};

export function isMethodRule(rule: DeclaredRule): rule is MethodRule {
  return rule.rule.method !== undefined;
}

/** One use of a feature in a module. */
export interface FeatureUse {
  readonly feature: string;
  /** What the use looks like, for a build note. */
  readonly what: string;
  readonly file: string;
  /** 1-based, in the text the scan read: the compiled one in the plugin. Messages do not write it. */
  readonly line: number;
  /** True when the scan cannot prove the use and turns the flag on to stay safe. */
  readonly doubt: boolean;
  /** A doubt of its rule alone, on code the scan read: a normal build prints no note. */
  readonly quiet?: true;
  /** A doubt no warning speaks of: `x[name](…)` of a `method` rule. */
  readonly silent?: true;
  /** In a package module, when the use counts. None: always. */
  readonly reach?: Reach;
  /** Only when the caller of the scan asks for marks. */
  readonly tie?: Tie;
  /** Only when the caller of the scan asks for marks. */
  readonly held?: Held;
  /** A doubt on a take of a definer's function. `passes`: the module passes the function on. */
  readonly via?: { readonly definer: GwenDefiner; readonly passes: boolean };
}

const SCENE_FEATURES = [
  "sceneNavigation",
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

/** The features of the engine. */
export const ENGINE_FEATURES: readonly FeatureEntry[] = [
  // Every scene feature needs scenes.
  engine("scenes", "__GWEN_SCENES__", SCENE_FEATURES),
  // `push`, `back`, overlays and `keepAlive` all go through the navigator.
  engine("sceneNavigation", "__GWEN_SCENE_NAV__", ["sceneStack", "sceneHistory", "sceneKeepAlive"]),
  engine("sceneStack", "__GWEN_SCENE_STACK__"),
  engine("sceneKeepAlive", "__GWEN_SCENE_KEEPALIVE__"),
  engine("sceneGuards", "__GWEN_SCENE_GUARDS__"),
  engine("scenePreload", "__GWEN_SCENE_PRELOAD__"),
  engine("sceneHistory", "__GWEN_SCENE_HISTORY__"),
  // A scene change and the hidden tab hold the simulation.
  engine("simulationHold", "__GWEN_SIM_HOLD__", ["scenes", "hiddenHold"]),
  engine("hiddenHold", "__GWEN_HIDDEN_HOLD__"),
  // `definePrefab` with an `init` option: the spawn path runs the init code.
  engine("prefabInit", "__GWEN_PREFAB_INIT__"),
  // A `defineActor` with no prefab: the code of that form is in the build.
  engine("actorWithoutPrefab", "__GWEN_ACTOR_WITHOUT_PREFAB__"),
  // A place with a three-number `at`: the 3D writer of that path is in the build.
  engine("actorPlace3d", "__GWEN_ACTOR_PLACE_3D__"),
];

const prefabInitRule = (from: string): DeclaredRule => ({
  feature: "prefabInit",
  rule: { call: "definePrefab", from, option: "init", argument: 1, what: "a prefab `init`" },
  module: "engine",
  packages: [],
});

const noPrefabRule = (from: string): DeclaredRule => ({
  feature: "actorWithoutPrefab",
  rule: { import: "defineActor", from, what: "a `defineActor` with no prefab" },
  module: "engine",
  packages: [],
  noPrefab: true,
});

const placeRule = (from: string): DeclaredRule => ({
  feature: "actorPlace3d",
  rule: { import: PLACE_EXPORT, from, what: PLACE_WHAT },
  module: "engine",
  // Its `add(a, b)` records a dropped pair, not a child: every physics game would turn the flag on.
  packages: ["@gwenjs/physics-core"],
  place: true,
});

/**
 * The uses of the engine features that are a call. They read like a module rule.
 * Game code imports `definePrefab` from `@gwenjs/core/actor`; a plugin imports it from `#gwen/actor`.
 */
export const ENGINE_RULES: readonly DeclaredRule[] = [
  prefabInitRule("@gwenjs/core/actor"),
  prefabInitRule("#gwen/actor"),
  ...ACTOR_SOURCES.map(noPrefabRule),
  ...ACTOR_SOURCES.map(placeRule),
];
