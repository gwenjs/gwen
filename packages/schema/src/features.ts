/**
 * Optional features a build can leave out. A game pays only for the ones it uses.
 * `@gwenjs/vite` (`gwen:features`) turns each one on when a module of the build uses it.
 * The engine declares its own. A module declares more with `features` of `defineGwenModule`.
 */

/**
 * Every optional feature, by its key in `features` of `gwen.config.ts`.
 * A module that declares a feature adds its key by declaration merging:
 * `declare module "@gwenjs/schema" { interface GwenFeatureRegistry { audioTimeScale: boolean } }`.
 *
 * - `scenes`: the game has scenes.
 * - `sceneNavigation`: the game navigates between scenes.
 * - `sceneStack`: overlay scenes (`overlay: "modal" | "passthrough"`).
 * - `sceneKeepAlive`: `keepAlive: true`.
 * - `sceneGuards`: `canEnter`.
 * - `scenePreload`: `preload` and `onPreload()`.
 * - `sceneHistory`: `push()` of a scene and `back()`.
 * - `simulationHold`: `holdSimulation()`.
 * - `hiddenHold`: the simulation holds while the tab is hidden. On unless set to `false`.
 * - `prefabInit`: a `definePrefab` call of the game has an `init` option.
 * - `actorWithoutPrefab`: a `defineActor` call of the game has, or can have, no prefab.
 * - `actorPlace3d`: a call of the game places, or can place, with a three-number `at`.
 */
export interface GwenFeatureRegistry {
  scenes: boolean;
  sceneNavigation: boolean;
  sceneStack: boolean;
  sceneKeepAlive: boolean;
  sceneGuards: boolean;
  scenePreload: boolean;
  sceneHistory: boolean;
  simulationHold: boolean;
  hiddenHold: boolean;
  prefabInit: boolean;
  actorWithoutPrefab: boolean;
  actorPlace3d: boolean;
}

/** One optional feature: of the engine, or declared by a module. */
export type GwenFeatureName = Extract<keyof GwenFeatureRegistry, string>;

/** The features of the engine. A module cannot declare one of these names. */
export const GWEN_ENGINE_FEATURES: readonly string[] = /* @__PURE__ */ Object.freeze([
  "scenes",
  "sceneNavigation",
  "sceneStack",
  "sceneKeepAlive",
  "sceneGuards",
  "scenePreload",
  "sceneHistory",
  "simulationHold",
  "hiddenHold",
  "prefabInit",
  "actorWithoutPrefab",
  "actorPlace3d",
]);

/**
 * The `features` key of `gwen.config.ts`.
 * Absent: the build decides from the modules it bundles. `true`: always in the build.
 * `false`: never in the build, and a use is a build error (`VITE:FEATURE_OFF`).
 *
 * @example
 * ```ts
 * export default defineConfig({ features: { sceneHistory: true, hiddenHold: false } })
 * ```
 */
export type GwenFeaturesConfig = Partial<Record<GwenFeatureName, boolean>>;

/**
 * How a use of a feature looks in source. Data only: the build reads it on the syntax tree.
 * An `import` or `call` rule is tied to a function of one package (`from`): the same word on
 * another function, or as a plain property, is not a use.
 *
 * - `import`: the code uses that export of `from` (`useAsset` of `@gwenjs/assets`). With `doubt`,
 *   the use does not prove the need: under `false` it warns instead of failing.
 * - `call` + `option`: a call of that export of `from` sets the key `option` in an object
 *   literal argument, at any depth. `argument` (0-based) names the one argument to read; absent,
 *   every argument is read. With `value`, only that literal counts. With `topLevel`, the option
 *   is a key of the argument itself: the value of another key is not read, except a literal
 *   `__proto__: value`, which gives its keys to the object, and an array argument is no use.
 * - `call` + `argument` + `value`, no `option`: the argument of that index of the call is compared
 *   with `value` (`defineAsset("image", url)`). A readable literal or constant number that differs,
 *   or an absent argument, is no use. An argument the build cannot read, or a spread at or before
 *   it, turns the feature on.
 * - `service`: the code can reach that service. Its key is an array element, the first argument
 *   of `inject`, `tryInject`, `useService` or `watchService`, or the second argument of
 *   `optionalService`. In these calls a key the build cannot read counts too. It is always a doubt.
 * - `method` + `option`: a call of a method of that name, on any object, sets the key `option`.
 *   `value`, `argument` and `topLevel` are the ones of a `call` rule. The method taken from its
 *   object (a read that keeps its value, or a destructuring) and `x[name](…)` with a name the build
 *   cannot read count too. A read that only tests or computes (`if (x.shake)`, `x.shake * 2`) does
 *   not. A `for` test, a `switch` value and a read beside `&&`, `||` or `??` still count.
 *   The receiver is not proven, so it is always a doubt: every object with that method counts.
 *   Give this rule to a method with a rare name. Under `false`, `x[name](…)` prints no warning:
 *   `engine.debug` lists it. Not seen: a method taken without a call under a name the build cannot
 *   read (`const f = camera[name]`), and a call built from data (`Reflect.apply`).
 *
 * What the build cannot read (a spread, a computed key, options in a variable, the function
 * used as a value) turns the feature on, to stay safe.
 */
export type GwenFeatureRule =
  | {
      readonly import: string;
      readonly from: string;
      readonly doubt?: true;
      readonly what?: string;
      readonly topLevel?: never;
      readonly method?: never;
    }
  | {
      readonly call: string;
      readonly from: string;
      readonly option: string;
      readonly argument?: number;
      readonly value?: string | number | boolean;
      readonly what?: string;
      /** The option is a key of the argument itself. Absent: it is searched at any depth. */
      readonly topLevel?: true;
      readonly method?: never;
    }
  | {
      readonly call: string;
      readonly from: string;
      readonly argument: number;
      readonly value: string | number | boolean;
      readonly what?: string;
      readonly topLevel?: never;
      readonly method?: never;
    }
  | {
      readonly service: string;
      readonly what?: string;
      readonly topLevel?: never;
      readonly method?: never;
    }
  | {
      readonly method: string;
      readonly option: string;
      readonly argument?: number;
      readonly value?: string | number | boolean;
      readonly what?: string;
      readonly topLevel?: true;
      readonly from?: never;
      readonly import?: never;
      readonly call?: never;
      readonly service?: never;
      readonly doubt?: never;
    };

/**
 * One feature a module declares or extends.
 * With `flag`, the module owns the feature: `name` becomes a key of `features`, and the build
 * defines `flag` as `true` or `false`. Runtime code reads it as
 * `typeof __GWEN_X__ !== "undefined" ? __GWEN_X__ : true`.
 * Without `flag`, `name` is an existing feature and `uses` adds ways to turn it on.
 */
export interface GwenFeatureDeclaration {
  /** The key in `features` of `gwen.config.ts`. */
  readonly name: string;
  /** The define the runtime code reads, `__GWEN_<NAME>__`. Only on the module that owns the feature. */
  readonly flag?: `__GWEN_${string}__`;
  /** Each rule turns the feature on when a module of the build matches it. */
  readonly uses?: readonly GwenFeatureRule[];
  /** The feature is also on when one of these features is on. */
  readonly with?: readonly string[];
  /**
   * The module fixes the feature to `false`, as `features.<name>: false` would. A use of it, a
   * module that needs it, or `features.<name>: true` is then a build error (`VITE:FEATURE_OFF`).
   * Meant for a module whose `features` function reads its options: `off: true` when an option
   * turns the feature off. Only `true` is valid. Allowed with or without `flag`.
   */
  readonly off?: true;
  /**
   * Packages that implement the feature: `uses` is not read in their files.
   * The package of the module (`meta.name`) is always one of them.
   */
  readonly packages?: readonly string[];
}

/** A feature name: the module needs it in every build. Or a declaration. */
export type GwenModuleFeature = GwenFeatureName | GwenFeatureDeclaration;
