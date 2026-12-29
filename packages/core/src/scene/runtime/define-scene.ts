/**
 * @file Scene primitives — `defineScene()` for declaring game scenes.
 *
 * Scenes are discovered automatically by the GWEN Vite plugin, which scans
 * `src/scenes/` for `defineScene()` calls and generates a registration module.
 *
 * The factory is called inside an engine context (the bootstrap wraps
 * `registerScenes` in `engine.run()`), so all engine composables are
 * available: `useEngine()`, `useActor()`, `usePrefab()`, `useScenes()`.
 *
 * Scene-specific composables (`useSystem`, `onEnter`, `onExit`, `onPreload`) are
 * imported from `@gwenjs/core/scene`.
 *
 * @example
 * ```typescript
 * import { defineScene, useSystem, onEnter, onExit } from '@gwenjs/core/scene'
 * import { useActor } from '@gwenjs/core/actor'
 *
 * export const GameScene = defineScene('game', () => {
 *   useSystem([MovementSystem, RenderSystem])
 *
 *   const player = useActor(PlayerActor)
 *   onEnter(() => player.spawnOnce({ x: 400, y: 530 }))
 *   onExit(() => player.despawnAll())
 * })
 * ```
 */

import { GwenError } from "@gwenjs/schema";
import type {
  GwenSceneName,
  GwenSceneOptions,
  SceneEnterInfo,
  SceneParamsOf,
} from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";
import { onEnter } from "./scene-context";
import { featureOff, GUARDS, KEEPALIVE, PRELOAD, STACK } from "./scene-flags";

// ── Types ─────────────────────────────────────────────────────────────────────

/** The options of a scene: the third argument of `defineScene`. */
export type SceneOptions = GwenSceneOptions;

/**
 * The argument of a scene factory: the params of the entry and what the scene can declare, typed
 * for its name. `onEnter` is the one of `@gwenjs/core/scene`, with `params` typed from `GwenSceneParams`.
 */
export interface SceneSelf<N extends string = string> {
  /** The params of this entry, the same object `onEnter` gets. `undefined` when the move passed none. */
  readonly params: SceneParamsOf<N>;
  /** Run `cb` when the scene is entered. `params` is the entry of `N` in `GwenSceneParams`. */
  onEnter(cb: (params: SceneParamsOf<N>, info: SceneEnterInfo) => void | Promise<void>): void;
}

/**
 * What the `options` literal of `defineScene` must also satisfy, beside `Options` itself:
 * - a key that is not in `SceneOptions` (a typo, an unknown key) is typed `never`, which brings back
 *   the excess-property check the generic `Options` drops. Merged satellite keys are in `keyof SceneOptions`;
 * - with `keepAlive: true` and `overlay`, `overlay` is `never`: an overlay is never kept.
 */
export type SceneOptionsRefusal<Options extends SceneOptions> = {
  readonly [Key in Exclude<keyof Options, keyof SceneOptions>]: never;
} & (Options extends {
  readonly keepAlive: true;
  readonly overlay: NonNullable<SceneOptions["overlay"]>;
}
  ? { readonly overlay: never }
  : unknown);

/**
 * A scene produced by `defineScene(name, factory, options?)`: plain data, not callable.
 * The scene runtime reads it and runs `factory` at each entry.
 */
export interface SceneFactory<N extends GwenSceneName = GwenSceneName> {
  /**
   * Scene name — exposed as a property so tooling (Vite plugin, CLI)
   * can identify scenes without executing the factory.
   */
  readonly sceneName: N;
  /**
   * The factory given to `defineScene`, behind a function that builds its `self` when it takes one.
   * `params` are those of the entry. `defineScene` never runs it.
   */
  readonly factory: (params?: Record<string, unknown>) => void;
  /** The options given to `defineScene`, absent when there were none. */
  readonly options?: SceneOptions;
}

// ── Implementation ────────────────────────────────────────────────────────────

/** True when `factory` has length 0: it runs as written with no argument, `self` or not. */
function takesNoArgument(
  factory: (self: SceneSelf) => void,
): factory is ((self: SceneSelf) => void) & (() => void) {
  return factory.length === 0;
}

/**
 * Define a game scene.
 *
 * The factory receives `self` (see {@link SceneSelf}): `self.params` are the params of this entry,
 * `self.onEnter` types the ones its callback gets.
 * Declare systems and lifecycle hooks via composables:
 * - `useSystem([...])` — systems active while this scene runs
 * - `onEnter(cb)` — called when the engine routes to this scene
 * - `onExit(cb)` — called when the engine routes away from this scene
 * - `onPreload(cb)` — called while this scene is the preload target
 *
 * The factory runs at each entry of the scene, inside the engine context of that entry, so every
 * `useHook` handler and `onCleanup` it opened is tied to the entry. A scene leave keeps a kept scene
 * alive. `onExit` runs on every router leave and at `engine.stop()`, with `{ to: null, kept: false }`.
 * The first error of the cleanups is rethrown by `stop()`.
 *
 * `defineScene` itself never runs the factory: it returns `{ sceneName, factory, options? }`.
 *
 * @param name    Unique scene name (used by the engine router).
 * @param factory Called at each entry of the scene to declare systems and hooks. `self.params` and `self.onEnter` take their types from `GwenSceneParams`.
 * @param options Options of the scene. Kept as data on the returned object.
 * @throws {GwenError} `CORE:SCENE_KEEPALIVE_OVERLAY` in dev when `options` sets both `keepAlive` and `overlay`.
 * @throws {GwenError} `CORE:FEATURE_DISABLED` when `options.keepAlive` is true and the build has the feature `sceneKeepAlive` off, `options.overlay` is set and it has `sceneStack` off, `options.canEnter` is set and it has `sceneGuards` off, or `options.preload` is set and it has `scenePreload` off.
 *
 * @example
 * ```typescript
 * export const GameScene = defineScene('game', () => {
 *   useSystem([MovementSystem, EnemySystem])
 *
 *   const player = useActor(PlayerActor)
 *   onEnter(() => player.spawnOnce({ x: 400, y: 530 }))
 *   onExit(() => player.despawnAll())
 * })
 * ```
 */
export function defineScene<
  const N extends GwenSceneName,
  const Options extends SceneOptions = SceneOptions,
>(
  name: N,
  factory: (self: SceneSelf<N>) => void,
  options?: Options & SceneOptionsRefusal<Options>,
): SceneFactory<N>;
// The implementation signature is loose on purpose: inside it the name is a plain string, so
// `self.onEnter` is the untyped composable. The overload above is the typed contract.
/* @__NO_SIDE_EFFECTS__ */
export function defineScene(
  name: GwenSceneName,
  factory: (self: SceneSelf) => void,
  options?: SceneOptions,
): SceneFactory {
  if (options?.overlay !== undefined && !STACK) {
    throw featureOff("sceneStack", `defineScene("${name}", ..., { overlay })`, "defineScene");
  }
  if (options?.keepAlive === true) {
    if (!KEEPALIVE) {
      throw featureOff(
        "sceneKeepAlive",
        `defineScene("${name}", ..., { keepAlive })`,
        "defineScene",
      );
    }
    if (__GWEN_DEV__) {
      if (options.overlay !== undefined) {
        throw new GwenError(
          CoreErrorCodes.SCENE_KEEPALIVE_OVERLAY,
          `Scene "${name}" sets both keepAlive and overlay. An overlay is never kept.`,
        );
      }
    }
  }
  if (options?.canEnter !== undefined && !GUARDS) {
    throw featureOff("sceneGuards", `defineScene("${name}", ..., { canEnter })`, "defineScene");
  }
  if (options?.preload !== undefined && !PRELOAD) {
    throw featureOff("scenePreload", `defineScene("${name}", ..., { preload })`, "defineScene");
  }
  // A factory that reads its `self` is stored behind a function that builds it from the params the
  // runtime passes. A factory with no parameter is stored as given.
  const stored: SceneFactory["factory"] = takesNoArgument(factory)
    ? factory
    : (params) => factory({ onEnter, params });
  return {
    sceneName: name,
    factory: stored,
    ...(options !== undefined ? { options } : {}),
  };
}
