/**
 * @file Scene primitives — `defineScene()` for declaring game scenes.
 *
 * Scenes are discovered automatically by the GWEN Vite plugin, which scans
 * `src/scenes/` for `defineScene()` calls and generates a registration module.
 *
 * The factory is called inside an engine context (the bootstrap wraps
 * `registerScenes` in `engine.run()`), so all engine composables are
 * available: `useEngine()`, `useActor()`, `usePrefab()`, `useSceneRouter()`.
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
  ScenePreloadEvent,
} from "@gwenjs/schema";
import { CoreErrorCodes } from "../../errors.generated.js";
import { _withSceneContext, onEnter } from "./scene-context";
import type { SceneExitCallback } from "./scene-context";
import type { GwenPlugin } from "../../engine/engine-types";
import { engineContext } from "../../engine/context";
import { sceneDev } from "./dev-seam.js";
import { featureOff, GUARDS, KEEPALIVE, PRELOAD, STACK } from "./scene-flags";
import type { SystemHandle } from "./system-handle";
// Type-only: loads the `declare module "@gwenjs/schema"` that adds "scene:hook-registry". No runtime effect.
import type {} from "../engine-plugin";

// ── Types ─────────────────────────────────────────────────────────────────────

/** The options of a scene: the third argument of `defineScene`. */
export type SceneOptions = GwenSceneOptions;

/**
 * The argument of a scene factory: what the scene can declare, typed for its name.
 * `onEnter` is the one of `@gwenjs/core/scene`, with `params` typed from `GwenSceneParams`.
 */
export interface SceneSelf<N extends string = string> {
  /** Run `cb` when the scene is entered. `params` is the entry of `N` in `GwenSceneParams`. */
  onEnter(cb: (params: SceneParamsOf<N>, info?: SceneEnterInfo) => void | Promise<void>): void;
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

/** Minimal scene registry interface passed to scene factories. */
export interface SceneRegistry {
  /** Register a scene definition with the engine. */
  register(scene: SceneDefinition): void;
}

/** A resolved scene definition ready to be registered with the engine. */
export interface SceneDefinition<N extends GwenSceneName = GwenSceneName> {
  /** Unique scene name used by the engine router. */
  readonly name: N;
  /** Systems that run each frame while this scene is active. */
  readonly systems: GwenPlugin[];
  /**
   * Runtime handles for all systems registered via `useSystem()`.
   * Used by the framework bootstrap to pause inactive scenes and resume them
   * on `scene:enter`. Do not call `_scenePause` / `_sceneResume` from game code.
   * @internal
   */
  readonly handles: SystemHandle[];
  /** Optional callback fired when the engine routes to this scene. */
  readonly onEnter?: (params?: Record<string, unknown>) => void | Promise<void>;
  /** Optional callback fired when the engine routes away from this scene. */
  readonly onExit?: SceneExitCallback;
  /** Optional async callback fired before the leave animation (scene:transition:leave). */
  readonly onTransitionExit?: (payload: {
    from: GwenSceneName;
    to: GwenSceneName;
  }) => void | Promise<void>;
  /** Optional async callback fired after the enter animation (scene:transition:enter). */
  readonly onTransitionEnter?: (payload: {
    from: GwenSceneName;
    to: GwenSceneName;
  }) => void | Promise<void>;
  /**
   * Callbacks registered with `onPreload`, in call order.
   * Absent when the factory never calls `onPreload`.
   */
  readonly onPreload?: readonly ((event: ScenePreloadEvent) => void | Promise<void>)[];
}

/**
 * A callable scene factory produced by `defineScene(name, factory)`.
 * Called by the engine bootstrap with the active scene registry.
 * The result is cached after the first call.
 */
export interface SceneFactory<N extends GwenSceneName = GwenSceneName> {
  /** Call to produce the resolved `SceneDefinition`. Result is cached. */
  (registry: SceneRegistry): SceneDefinition<N>;
  /**
   * Scene name — exposed as a property so tooling (Vite plugin, CLI)
   * can identify scenes without executing the factory.
   */
  readonly sceneName: N;
  /** The factory given to `defineScene`. `defineScene` never runs it. */
  readonly factory: () => void;
  /** The options given to `defineScene`, absent when there were none. */
  readonly options?: SceneOptions;
}

// ── Implementation ────────────────────────────────────────────────────────────

/**
 * Define a game scene.
 *
 * The factory receives `self` (see {@link SceneSelf}); read it only for a typed `onEnter`.
 * Declare systems and lifecycle hooks via composables:
 * - `useSystem([...])` — systems active while this scene runs
 * - `onEnter(cb)` — called when the engine routes to this scene
 * - `onExit(cb)` — called when the engine routes away from this scene
 * - `onPreload(cb)` — called while this scene is the preload target
 *
 * The factory result is **cached** — the function is only executed once
 * regardless of how many times the returned `SceneFactory` is called.
 * Its scope belongs to the engine of that first call. A scene leave keeps it, so
 * `useHook` handlers fire on every leave. `engine.stop()` disposes it after the
 * `engine:stop` hook and after every plugin teardown, when plugin services are
 * already released. `onExit` runs on every router leave. It never runs at
 * `engine.stop()`. Use a `useHook("engine:stop", ...)` handler for shutdown work
 * that needs a live service. Every `onCleanup` runs once, and the first
 * error is rethrown by `stop()`.
 *
 * Lifecycle wiring (decoupled from router): when `SceneEnginePlugin` is installed
 * and an engine context is active, `onEnter` / `onExit` / `onPreload` are wired
 * through `SceneHookRegistry` to `scene:enter` / `scene:beforeLeave` /
 * `scene:preload`, with async engine-context propagation.
 * A scene used without that plugin registers no hook.
 * Calling the factory without an engine context (e.g. in tests that access
 * `SceneDefinition.onEnter` directly) still works — the callbacks remain
 * accessible on the returned definition.
 *
 * @param name    Unique scene name (used by the engine router).
 * @param factory Called once at bootstrap to declare systems and hooks. `self.onEnter` types `params` from `GwenSceneParams`.
 * @param options Options of the scene. Kept as data on the returned `SceneFactory`.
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
  // The runtime calls `SceneFactory.factory` with no argument, so a factory that reads its
  // `self` is stored behind a thunk that hands it over. A factory with no parameter is stored as given.
  const stored: (...args: never[]) => void = factory.length ? () => factory({ onEnter }) : factory;
  // The SceneDefinition is engine-independent — factory runs once.
  let _def: SceneDefinition | null = null;

  const call = (_registry: SceneRegistry): SceneDefinition => {
    // Run factory only once — SceneDefinition is engine-independent.
    if (!_def) {
      const ctx = _withSceneContext(stored, call);
      _def = {
        name,
        systems: ctx.systems,
        handles: ctx.handles,
        ...(ctx.onEnterCb !== undefined ? { onEnter: ctx.onEnterCb } : {}),
        ...(ctx.onExitCb !== undefined ? { onExit: ctx.onExitCb } : {}),
        ...(ctx.onTransitionExitCb !== undefined
          ? { onTransitionExit: ctx.onTransitionExitCb }
          : {}),
        ...(ctx.onTransitionEnterCb !== undefined
          ? { onTransitionEnter: ctx.onTransitionEnterCb }
          : {}),
        ...(ctx.onPreloadCbs.length > 0 ? { onPreload: ctx.onPreloadCbs } : {}),
      };
    }

    // Each engine has its own registry, so each one receives the hooks.
    // Without SceneEnginePlugin there is no registry and no hook is registered.
    const engine = engineContext.tryUse();
    if (engine) {
      const hookRegistry = engine.tryInject("scene:hook-registry");
      if (hookRegistry) hookRegistry.hookScene(engine, _def);
      if (__GWEN_DEV__) sceneDev().rememberEngine(call, engine);
    }

    return _def;
  };

  return Object.assign(call, {
    sceneName: name,
    factory: stored,
    ...(options !== undefined ? { options } : {}),
  });
}
