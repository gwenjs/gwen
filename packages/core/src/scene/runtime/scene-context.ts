/**
 * @file Scene composable context.
 *
 * Provides the module-level context variable and composables for `defineScene()`.
 * Pattern is identical to the actor context in `define-actor.ts`.
 *
 * Composables valid inside a `defineScene()` factory:
 * - `useSystem(plugins)` — declare active systems
 * - `onEnter(cb)` — callback when scene is entered
 * - `onExit(cb)` — callback when scene is exited
 * - `onPreload(cb)` — callback while this scene is the preload target
 */

import type { SceneEnterInfo, SceneExitInfo, ScenePreloadEvent } from "@gwenjs/schema";
import { GwenContextError, GwenContextErrorCodes, engineContext } from "../../engine/context";
import type { GwenPlugin } from "../../engine/engine-types";
import { ContextSlot } from "../../engine/context-slot";
import { createSystemHandle } from "./system-handle";
import type { SystemHandle } from "./system-handle";
import type { DiscoverablePlugin } from "../../system/runtime/define-system";
import { SCENE_REGISTRAR_KEY } from "../../actor/runtime/scene-registrar-key";
import type { SceneRegistrar } from "../../actor/runtime/scene-registrar-key.js";
import { GwenScope } from "../../context/scope.js";
import { createDisposable } from "../../disposable.js";
import { sceneDev } from "./dev-seam.js";
import { featureOff, PRELOAD } from "./scene-flags";

// ─── Internal context type ────────────────────────────────────────────────────

/** A callback of `onPreload()`: it gets the event of the preload it runs in. */
export type ScenePreloadCallback = (event: ScenePreloadEvent) => void | Promise<void>;

/**
 * A callback of `onEnter`. `info` is given by `startScenes` only: the old path calls it with `params`.
 */
export type SceneEnterCallback = (
  params?: Record<string, unknown>,
  info?: SceneEnterInfo,
) => void | Promise<void>;

/**
 * A callback of `onExit`. `info` is given by the scene runtime; the old router path calls it with
 * none. It is optional here and bivariant (a method type) so a callback that requires it, which
 * is what `onExit` accepts, is stored as it is.
 */
export type SceneExitCallback = {
  bivarianceHack(info?: SceneExitInfo): void | Promise<void>;
}["bivarianceHack"];

/** A callback of `onTransitionExit` or `onTransitionEnter`: it gets the two scenes of the move. */
export type SceneTransitionCallback = (payload: {
  from: string;
  to: string;
}) => void | Promise<void>;

export interface SceneSetupContext {
  systems: GwenPlugin[];
  handles: SystemHandle[];
  onEnterCb?: SceneEnterCallback;
  onExitCb?: SceneExitCallback;
  /**
   * Set only by the per-call builder of `scene-setup.ts`. `onExit` pushes to it, in call order.
   * A context without it keeps the one-callback overwrite of `onExitCb`.
   */
  onExitCbs?: SceneExitCallback[];
  /**
   * Set only by the per-call builder of `scene-setup.ts`. `onEnter` pushes to it, in call order.
   * A context without it (`_withSceneContext`) keeps the one-callback overwrite of `onEnterCb`.
   */
  onEnterCbs?: SceneEnterCallback[];
  onTransitionExitCb?: SceneTransitionCallback;
  onTransitionEnterCb?: SceneTransitionCallback;
  /**
   * Set only by the per-call builder of `createInstance`. `onTransitionExit` pushes to it, in call
   * order. A context without it keeps the one-callback overwrite of `onTransitionExitCb`.
   */
  onTransitionExitCbs?: SceneTransitionCallback[];
  /** As `onTransitionExitCbs`, for `onTransitionEnter`. */
  onTransitionEnterCbs?: SceneTransitionCallback[];
  onPreloadCbs: ScenePreloadCallback[];
  registrar?: SceneRegistrar;
  /**
   * Set only by the scene runtime (`createInstance`, the lean start). The plugins `useActor` and
   * `useActorPool` register while the factory runs, with their deps, in call order, each once. They
   * are not in `systems`: an enter installs them first and never undoes them on a leave.
   */
  actorPlugins?: GwenPlugin[];
}

// ─── Module-level context slot ────────────────────────────────────────────────

/**
 * The active scene setup context. Set by `_withSceneContext`, cleared after.
 * @internal
 */
const _sceneCtx = /* @__PURE__ */ new ContextSlot<SceneSetupContext>();

function _getActiveSceneContext(): SceneSetupContext | null {
  return _sceneCtx.get();
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Run `factory` inside a fresh scene context, then return the captured context.
 * Restores any previous context on completion (supports nested calls).
 * @internal
 */
export function _withSceneContext(factory: () => void, owner?: object): SceneSetupContext {
  const ctx: SceneSetupContext = { systems: [], handles: [], onPreloadCbs: [] };

  // Build an idempotent registrar and expose it via engine.provide() so that
  // useActor() / useActorPool() can read it with engine.tryInject(SCENE_REGISTRAR_KEY)
  // without importing anything from this module (no actor→scene coupling).
  // The service is never removed, so useActorPool() also checks that the active
  // GwenScope is a scene scope before it uses the registrar.
  const registrar: SceneRegistrar = {
    register(plugin: GwenPlugin): void {
      if (ctx.systems.includes(plugin)) return;
      ctx.systems.push(plugin);
    },
  };
  ctx.registrar = registrar;

  // Provide the registrar for the duration of the factory call.
  // engine.provide() is a simple Map.set — safe to call each time.
  const engine = engineContext.tryUse();
  if (engine) engine.provide(SCENE_REGISTRAR_KEY, registrar);

  // The scope lives as long as the scene stays registered on this engine: hooks the factory
  // opened (useActor, useActorPool, useHook) must fire on every leave, so a leave keeps it.
  // engine.stop() disposes it; createDisposable and GwenScope.dispose make a second call a no-op.
  // Dev only: each hotReplaceScene adds one more scene-scope disposable; the old entry stays until stop(), bounded by the swap count, with no second cleanup run.
  const sceneScope = engine ? new GwenScope(engine, { type: "scene" }) : null;
  if (sceneScope) {
    sceneScope.engine.disposables.add(
      "scene-scope",
      createDisposable(() => sceneScope.dispose()),
    );
  }
  // Dev only: a swap also disposes this scope, before stop(). A production build stores nothing.
  if (__GWEN_DEV__) {
    if (owner !== undefined && sceneScope !== null) sceneDev().rememberScope(owner, sceneScope);
  }

  _sceneCtx.run(ctx, () => {
    if (sceneScope) {
      sceneScope.run(factory);
    } else {
      factory();
    }
  });

  return ctx;
}

/** The engine a scene runs on: it hosts the registrar for the factory call. */
type RegistrarHost = NonNullable<ReturnType<typeof engineContext.tryUse>>;

/**
 * Run `fn` with `ctx` as the active scene context, then restore the previous one.
 *
 * With `host` and a `ctx.actorPlugins` list, `scene:registrar` is provided on `host` for the call
 * only: `useActor` and `useActorPool` fill the list. After the call the registrar that was there
 * is put back; a registrar of a call that ended ignores every later `register`.
 * @internal
 */
export function _runInSceneContext<T>(
  ctx: SceneSetupContext,
  fn: () => T,
  host?: RegistrarHost,
): T {
  const list = ctx.actorPlugins;
  if (host === undefined || list === undefined) return _sceneCtx.run(ctx, fn);
  let open = true;
  const registrar: SceneRegistrar = {
    register(plugin: GwenPlugin): void {
      if (open && !list.includes(plugin)) list.push(plugin);
    },
  };
  const outer = host.tryInject(SCENE_REGISTRAR_KEY);
  host.provide(SCENE_REGISTRAR_KEY, registrar);
  try {
    return _sceneCtx.run(ctx, fn);
  } finally {
    open = false;
    if (outer !== undefined) host.provide(SCENE_REGISTRAR_KEY, outer);
  }
}

/**
 * Register a plugin against the active scene context, if any.
 * Used by scene-aware composables such as `useActor()` so bootstrap can
 * install all required plugins before scene lifecycle hooks run.
 * @internal
 */
export function _registerScenePlugin(plugin: GwenPlugin): void {
  const ctx = _getActiveSceneContext();
  if (!ctx) return;
  if (ctx.systems.includes(plugin)) return;
  ctx.systems.push(plugin);
}

// ─── Public composables ───────────────────────────────────────────────────────
/**
 * Register a system to run while this scene is active.
 *
 * Must be called inside a `defineScene()` factory. Each call registers one
 * system and returns a `SystemHandle` for runtime lifecycle control.
 *
 * **Collect pass:** if the plugin produced by `defineSystem()` exposes a
 * `_discover()` method, `useSystem` runs it before registration. The collect
 * pass executes the system's setup function with no-op frame callbacks so
 * that `useActor()` calls inside the factory register their actor plugins as
 * scene dependencies. Actor plugins are therefore installed before this
 * system during the bootstrap — the correct installation order is guaranteed
 * automatically.
 *
 * @param plugin - A plugin produced by calling a `defineSystem()` factory,
 *                 e.g. `MovementSystem()` or `CombatSystem(player)`.
 * @returns A {@link SystemHandle} with `pause()`, `resume()`, and `destroy()`.
 *
 * @throws {GwenContextError} If called outside a `defineScene()` factory.
 *
 * @example
 * ```ts
 * defineScene('game', () => {
 *   const player = useActor(PlayerActor)
 *
 *   const movement = useSystem(MovementSystem())
 *   const combat   = useSystem(CombatSystem(player))
 *
 *   onEnter(() => player.spawnOnce({ x: 400, y: 530 }))
 *   onExit(() => player.despawnAll())
 * })
 * ```
 */
export function useSystem(plugin: GwenPlugin & Partial<DiscoverablePlugin>): SystemHandle {
  const ctx = _getActiveSceneContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "useSystem");
  }

  // Collect pass: run the system setup in no-op mode to discover useActor() deps.
  // This must happen BEFORE we push the wrapped plugin so that discovered actor
  // plugins appear earlier in ctx.systems — actors must be installed before
  // the systems that depend on them.
  if (typeof plugin._discover === "function") plugin._discover();

  // Wrap the plugin with pause/resume/destroy lifecycle gates.
  const { plugin: wrappedPlugin, handle } = createSystemHandle(plugin);
  ctx.systems.push(wrappedPlugin);
  ctx.handles.push(handle);

  return handle;
}

/**
 * Register a callback to run when this scene becomes active.
 *
 * Must be called inside a `defineScene()` factory.
 *
 * @param cb - Called when the scene is entered. Receives optional params from `nav.send()`.
 * @throws {GwenContextError} If called outside a `defineScene()` factory.
 *
 * @example
 * ```ts
 * defineScene('Game', () => {
 *   const player = useActor(PlayerActor)
 *   onEnter((params) => player.spawnOnce({ x: 400, y: 530 }))
 * })
 * ```
 */
export function onEnter(cb: SceneEnterCallback): void {
  const ctx = _getActiveSceneContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "onEnter");
  }
  if (ctx.onEnterCbs) ctx.onEnterCbs.push(cb);
  else ctx.onEnterCb = cb;
}

/**
 * Register a callback to run when this scene is deactivated.
 *
 * Must be called inside a `defineScene()` factory. Under `startScenes`, several calls
 * accumulate and run in call order at `engine.stop()`, before the scene scope is disposed.
 *
 * @param cb - Called when the engine routes away from this scene.
 * @throws {GwenContextError} If called outside a `defineScene()` factory.
 *
 * @example
 * ```ts
 * defineScene('Game', () => {
 *   const player = useActor(PlayerActor)
 *   onExit(() => player.despawnAll())
 * })
 * ```
 */
export function onExit(cb: (info: SceneExitInfo) => void | Promise<void>): void {
  const ctx = _getActiveSceneContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "onExit");
  }
  if (ctx.onExitCbs) ctx.onExitCbs.push(cb);
  else ctx.onExitCb = cb;
}

/**
 * Register a callback to run while this scene is the preload target.
 *
 * Must be called inside a `defineScene()` factory.
 * Several calls accumulate, in call order.
 *
 * @param cb - Called on `scene:preload` when this scene is the target.
 * @throws {GwenContextError} If called outside a `defineScene()` factory.
 * @throws {GwenError} `CORE:FEATURE_DISABLED` when the build has the feature `scenePreload` off.
 *
 * @example
 * ```ts
 * defineScene('Game', () => {
 *   onPreload((event) => {
 *     event.progress('level', 1, 1)
 *   })
 * })
 * ```
 */
export function onPreload(cb: ScenePreloadCallback): void {
  if (!PRELOAD) throw featureOff("scenePreload", "onPreload()", "onPreload");
  const ctx = _getActiveSceneContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "onPreload");
  }
  ctx.onPreloadCbs.push(cb);
}

/**
 * Register an async callback that runs before the leave animation for this scene.
 *
 * Fires on `scene:transition:leave` when this scene is the one being left.
 * Awaited before `onExit` — use it to play a fade-out or slide animation.
 *
 * Must be called inside a `defineScene()` factory.
 *
 * @param cb - Receives `{ from, to }` — the scene names involved in the transition.
 * @throws {GwenContextError} If called outside a `defineScene()` factory.
 *
 * @example
 * ```ts
 * defineScene('Game', () => {
 *   onTransitionExit(async ({ to }) => {
 *     await fadeOut(300)
 *   })
 * })
 * ```
 */
export function onTransitionExit(cb: SceneTransitionCallback): void {
  const ctx = _getActiveSceneContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "onTransitionExit");
  }
  if (ctx.onTransitionExitCbs) ctx.onTransitionExitCbs.push(cb);
  else ctx.onTransitionExitCb = cb;
}

/**
 * Register an async callback that runs after the scene becomes active.
 *
 * Fires on `scene:transition:enter` after `onEnter` completes.
 * Awaited — use it to play a fade-in or slide-in animation.
 *
 * Must be called inside a `defineScene()` factory.
 *
 * @param cb - Receives `{ from, to }` — the scene names involved in the transition.
 * @throws {GwenContextError} If called outside a `defineScene()` factory.
 *
 * @example
 * ```ts
 * defineScene('Game', () => {
 *   onTransitionEnter(async ({ from }) => {
 *     await slideIn(400)
 *   })
 * })
 * ```
 */
export function onTransitionEnter(cb: SceneTransitionCallback): void {
  const ctx = _getActiveSceneContext();
  if (!ctx) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_SCENE_CONTEXT, "onTransitionEnter");
  }
  if (ctx.onTransitionEnterCbs) ctx.onTransitionEnterCbs.push(cb);
  else ctx.onTransitionEnterCb = cb;
}
