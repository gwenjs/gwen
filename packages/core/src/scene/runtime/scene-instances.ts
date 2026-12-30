/**
 * @file Scene instances of one engine: create, enter, exit, destroy.
 *
 * An instance is one run of a scene factory on one engine: its scope, its systems and its
 * `onEnter` and `onExit` callbacks. The engine keeps the live ones in an engine-local state.
 * The exit runs from the awaited stop slot of the engine, before `engine:stop` and plugin teardown, so the services
 * `onExit` reads are still live. The instance is destroyed right after its exit.
 */

import type { GwenSceneName, IGwenScope, SceneEnterInfo, SceneExitInfo } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import {
  addOnStop,
  awakeScenes,
  enableScopeOwnership,
  unwakeScene,
  wakeScene,
} from "../../context/scope-halt.js";
import { requireEngine } from "../../engine/context";
import { createDisposable } from "../../disposable.js";
import { collectFrameHooks, type FrameRequest } from "../../context/frame-sink.js";
import { createEngineLocal, unwrapEngine } from "../../engine/engine-local.js";
import { inBuild } from "../../engine/builds.js";
import { publishTransforms } from "../../engine/engine-internals.js";
import type { GwenPlugin } from "../../engine/engine-types";
import { emitHookFailure, reportRejectedHook } from "../../hooks/report-rejected-hook.js";
import type { SceneFactory } from "./define-scene";
import { notifyError } from "./scene-notify";
import { installFollow, trackScope } from "../../context/scope-track.js";
import { actorDev, fillActorDev } from "../../actor/runtime/dev-seam";
import { sceneDev } from "./store-seam.js";
import { CoreErrorCodes } from "../../errors.generated.js";
import { KEEPALIVE, STACK } from "./scene-flags";
import { _runInSceneContext } from "./scene-context";
import { runSceneFactory } from "../../context/scene-factory-mark.js";
import {
  setEntering,
  sleepEntities,
  unwatchEntities,
  wakeEntities,
  watchEntities,
} from "./scene-dormant";
import type {
  SceneEnterCallback,
  SceneExitCallback,
  ScenePreloadCallback,
  SceneSetupContext,
  SceneTransitionCallback,
} from "./scene-context";
import { destroyAtStop, type SystemHandle } from "./system-handle";
import { releaseHold } from "./scene-overlays";

/** The engine a scene runs on: what `requireEngine` returns. */
type SceneEngine = ReturnType<typeof requireEngine>;

/** One run of a scene factory on one engine. */
export interface SceneInstance {
  readonly name: GwenSceneName;
  readonly scope: GwenScope;
  readonly systems: readonly GwenPlugin[];
  /** The plugins `useActor` and `useActorPool` registered: installed before `systems`, never undone. */
  readonly actorPlugins: readonly GwenPlugin[];
  readonly handles: readonly SystemHandle[];
  readonly onEnter: readonly SceneEnterCallback[];
  /** The callbacks of `onPreload()`, run while this instance is the target of a navigation. */
  readonly onPreload?: readonly ScenePreloadCallback[];
  readonly onExit: readonly SceneExitCallback[];
  /** The callbacks of `onTransitionExit()`, run in the leave gate while this instance is left. */
  readonly onTransitionExit: readonly SceneTransitionCallback[];
  /** The callbacks of `onTransitionEnter()`, run in the enter gate once this instance is in. */
  readonly onTransitionEnter: readonly SceneTransitionCallback[];
  /** True once every `onEnter` ended. Only an entered instance runs its `onExit`. */
  entered: boolean;
  /** True while a `push` keeps this instance asleep: its `onExit` already ran. */
  asleep: boolean;
  /** The scope of the current entry, a child of `scope`: what `onEnter` makes lives in it. */
  entry: GwenScope | null;
  /** The frame hooks the factory asked for. */
  readonly frames: readonly FrameRequest[];
  /** The unhook of each frame hook now live: set once `onEnter` ended, emptied at `onExit`. */
  unhooks: (() => void)[];
  readonly installed: string[];
  /** Dev only: the params the entry got, for a hot swap that enters the new code with them. */
  params?: Record<string, unknown> | undefined;
  /** Dev only: the actor plugins the factory asked `useActor` for, for a hot swap of the actors. */
  readonly actors?: readonly GwenPlugin[];
}

/**
 * Dev only: collect the actor plugins `useActor` is called with while a factory runs, so a swap can
 * pair the actors of the old and the new code. `useActor` tells the dev side about each handle:
 * this wraps that call for the factory only. Nothing is provided on the engine and nothing is installed.
 * @returns the function that puts the previous dev side back.
 */
function collectActors(actors: GwenPlugin[]): () => void {
  const previous = actorDev();
  fillActorDev({
    ...previous,
    trackActorHandle(definition, engine, drop) {
      if (!actors.includes(definition._plugin)) actors.push(definition._plugin);
      previous.trackActorHandle(definition, engine, drop);
    },
  });
  return () => fillActorDev(previous);
}

/** The state of one engine: its live instances in creation order. */
interface SceneRuntime {
  readonly live: SceneInstance[];
  /** True once the stop function of this engine is added. */
  stopHooked: boolean;
}

const runtimes = createEngineLocal<SceneRuntime>(() => ({ live: [], stopHooked: false }));

/**
 * Dispose the scope of `instance` once and forget the instance. A system handle is destroyed; with
 * `atStop`, its system still hears `engine:stop`. The first error of the scope cleanups is rethrown.
 */
function destroyInstance(engine: SceneEngine, instance: SceneInstance, atStop = false): void {
  const live = runtimes.get(engine).live;
  const at = live.indexOf(instance);
  if (at !== -1) live.splice(at, 1);
  unwakeScene(unwrapEngine(engine), instance.scope);
  trackAwake(engine);
  if (KEEPALIVE) unwatchEntities(instance.scope);
  for (const handle of instance.handles) {
    if (atStop) destroyAtStop(handle);
    else handle.destroy();
  }
  try {
    instance.scope.dispose();
  } finally {
    instance.scope._play = "gone";
  }
}

/**
 * With several scenes awake no frame slot is current: each handler of a scene runs with its own
 * scene current. With one, the frame slot does it and no handler carries a switch.
 */
function trackAwake(engine: SceneEngine): void {
  if (!STACK) return;
  const awake = awakeScenes(unwrapEngine(engine));
  for (const scene of awake) trackScope(scene, awake.length > 1 ? scene : null);
}

/** The engine disposable of the runtime: dispose the scope of each instance still live. */
function disposeLive(runtime: SceneRuntime): void {
  let failure: { error: unknown } | undefined;
  for (const instance of runtime.live.splice(0)) {
    try {
      instance.scope.dispose();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure !== undefined) throw failure.error;
}

/**
 * Run the `onExit` callbacks of `instance` in call order, awaiting each. A callback that throws
 * is reported once on the error bus (`context.hook === "scene:leave"`). The next one still runs.
 */
async function exitInstance(
  engine: SceneEngine,
  instance: SceneInstance,
  info: SceneExitInfo,
): Promise<void> {
  try {
    for (const cb of instance.onExit) {
      try {
        await engine.run(() => cb(info));
      } catch (error) {
        emitHookFailure(engine, `scene:${instance.name}`, "scene:leave", error);
      }
    }
  } finally {
    unhookFrames(instance);
  }
}

/** Hook the frame hooks of `instance`: called once its `onEnter` callbacks all ended. */
function hookFrames(instance: SceneInstance): void {
  instance.unhooks = instance.frames.map(({ name, fn }) => instance.scope.hook(name, fn));
}

/** Unhook the frame hooks of `instance`, once. */
function unhookFrames(instance: SceneInstance): void {
  for (const unhook of instance.unhooks.splice(0)) unhook();
}

/** What `onExit` gets at `engine.stop()`. */
const STOPPED: SceneExitInfo = { to: null, kept: false };

/**
 * The stop function of the engine: exit then destroy each live instance, last created first. A cleanup
 * that throws does not stop the loop. The first error is thrown by ONE `scene-scope` disposable,
 * so `stop()` rejects with it (`disposeAll` runs last in first out: one per error would surface the
 * last). Each later error is reported on the error bus.
 */
async function stopInstances(engine: SceneEngine, runtime: SceneRuntime): Promise<void> {
  let failure: { error: unknown } | undefined;
  for (const instance of [...runtime.live].reverse()) {
    try {
      if (instance.entered && !instance.asleep) await exitInstance(engine, instance, STOPPED);
    } finally {
      try {
        destroyInstance(engine, instance, true);
      } catch (error) {
        if (failure === undefined) failure = { error };
        else emitHookFailure(engine, `scene:${instance.name}`, "scene:leave", error);
      }
    }
  }
  releaseHold(engine);
  if (failure === undefined) return;
  const { error } = failure;
  engine.disposables.add(
    "scene-scope",
    createDisposable(() => {
      throw error;
    }),
  );
}

/** Dev only: what a hot swap tells {@link createInstance}. */
export interface HotSwap {
  /** The scene scope the new instance replaces, or the last one a broken save left. */
  readonly from: IGwenScope | undefined;
}

/**
 * Run the factory of `scene` once, in a new scene scope and a new context of `engine`. `params` are
 * those of the entry, what the factory reads in `self.params`.
 * The systems start paused. When the factory throws, its systems end and the scope is disposed at
 * once (their cleanups run once) and the error is rethrown: nothing stays behind. A cleanup that throws too is reported
 * on the error bus, with the hook `hot-replace` on a hot swap (`hot`), else `scene:leave`.
 * A hot swap hands the states of the scope it replaces to the new one before the factory runs.
 */
export function createInstance(
  engine: SceneEngine,
  scene: SceneFactory,
  params: Record<string, unknown> | undefined,
  hot?: HotSwap,
): SceneInstance {
  const runtime = runtimes.get(engine);
  // From the first scene on, a scope born under a scene of this engine is owned by it.
  enableScopeOwnership(unwrapEngine(engine));
  const ctx: SceneSetupContext = {
    systems: [],
    handles: [],
    actorPlugins: [],
    onPreloadCbs: [],
    onEnterCbs: [],
    onExitCbs: [],
    onTransitionExitCbs: [],
    onTransitionEnterCbs: [],
  };
  const scope = new GwenScope(engine, { type: "scene", name: scene.sceneName });
  scope.sceneName = scene.sceneName;
  scope._play = "out";
  if (__GWEN_DEV__) {
    if (hot?.from !== undefined) sceneDev().takeOver(hot.from, scope);
  }
  // A modal runs on the real clock unless it asks for `sim`. Set before the factory: a scope reads it at birth.
  const clock = scene.options?.clock;
  if (STACK) {
    installFollow(scope);
    scope.realTime =
      clock === "real" || (clock === undefined && scene.options?.overlay === "modal");
  }
  if (KEEPALIVE && scene.options?.keepAlive === true) watchEntities(engine, scope);
  const frames: FrameRequest[] = [];
  const actors: GwenPlugin[] = [];
  const closeActors = __GWEN_DEV__ ? collectActors(actors) : undefined;
  // A factory of length 0 is stored as given: it gets no argument, even when it reads one.
  const { factory } = scene;
  const build = factory.length ? () => factory(params) : factory;
  try {
    _runInSceneContext(
      ctx,
      () =>
        collectFrameHooks({ scope, add: (name, fn) => void frames.push({ name, fn }) }, () =>
          runSceneFactory(scene.sceneName, () => scope.run(build)),
        ),
      engine,
    );
  } catch (error) {
    if (KEEPALIVE) unwatchEntities(scope);
    for (const handle of ctx.handles) handle.destroy();
    try {
      scope.dispose();
    } catch (cleanupError) {
      // The factory error is the one that rejects. A cleanup that fails too is reported once.
      emitHookFailure(
        engine,
        `scene:${scene.sceneName}`,
        (__GWEN_DEV__ ? hot !== undefined : false) ? "hot-replace" : "scene:leave",
        cleanupError,
      );
    }
    throw error;
  } finally {
    closeActors?.();
  }
  // `useSystem` already hooked each system. Pause them before anything can await.
  for (const handle of ctx.handles) handle._scenePause();
  const instance: SceneInstance = {
    name: scene.sceneName,
    scope,
    systems: ctx.systems,
    actorPlugins: ctx.actorPlugins ?? [],
    handles: ctx.handles,
    onEnter: ctx.onEnterCbs ?? [],
    onPreload: ctx.onPreloadCbs,
    onExit: ctx.onExitCbs ?? [],
    onTransitionExit: ctx.onTransitionExitCbs ?? [],
    onTransitionEnter: ctx.onTransitionEnterCbs ?? [],
    entered: false,
    asleep: false,
    entry: null,
    frames,
    unhooks: [],
    installed: [],
    ...(__GWEN_DEV__ ? { actors } : {}),
  };
  runtime.live.push(instance);
  if (!runtime.stopHooked) {
    runtime.stopHooked = true;
    addOnStop(unwrapEngine(engine), () => stopInstances(engine, runtime));
    // Safety net, made once per engine: a scope nothing destroyed earlier is disposed with it.
    engine.disposables.add(
      "scene-scope",
      createDisposable(() => disposeLive(runtime)),
    );
  }
  return instance;
}

/** Uninstall the systems of `instance`, last first. An `unuse` that rejects is logged. */
async function unuseInstalled(
  engine: SceneEngine,
  instance: SceneInstance,
  when: string,
): Promise<void> {
  for (const name of [...instance.installed].reverse()) {
    try {
      await engine.unuse(name);
    } catch (unuseError) {
      engine.logger
        .child("scene-setup")
        .error(`unuse threw after ${when}`, { scene: instance.name, error: String(unuseError) });
    }
  }
}

/**
 * Leave `instance` for `to`: run its `onExit` callbacks, uninstall the systems it installed (one
 * left installed would hide a later instance of the same scene), then destroy it. With `ending`,
 * a navigation leaves the scene: its actors and pools end after `onExit`, while its systems still
 * hear. Without it, they end with the scope.
 */
export async function leaveInstance(
  engine: SceneEngine,
  instance: SceneInstance,
  to: GwenSceneName | null = null,
  ending = false,
): Promise<void> {
  try {
    if (instance.entered && !instance.asleep) {
      await exitInstance(engine, instance, { to, kept: false });
    }
    instance.scope._play = ending ? "leaving" : "out";
    if (ending) instance.scope._atLeave?.forEach((end) => end());
    await unuseInstalled(engine, instance, "the scene left");
  } finally {
    destroyInstance(engine, instance);
  }
}

/** `engine.use` for `instance`: dev records which scene file asked. */
function useInScene(
  engine: SceneEngine,
  instance: SceneInstance,
  plugin: GwenPlugin,
): Promise<void> {
  if (__GWEN_DEV__) {
    const keys = [`scene:${instance.name}`];
    return inBuild(keys, () => engine.use(plugin), instance.actorPlugins);
  }
  return engine.use(plugin);
}

/**
 * Install the systems of `instance`, await each `onEnter` in call order, then resume the systems.
 * `onEnter` gets `params` and `{ from, fresh: true }`. On a failure the instance is destroyed,
 * `scene:error` fires once, the failure is reported once (`context.hook === "scene:enter"`) and
 * the error is rethrown. Resolves `false` when `engine.stop()` destroyed the instance meanwhile:
 * it never gets in.
 */
export async function enterInstance(
  engine: SceneEngine,
  instance: SceneInstance,
  from: GwenSceneName | null = null,
  params?: Record<string, unknown>,
): Promise<boolean> {
  const info: SceneEnterInfo = { from, fresh: true };
  const installed = instance.installed;
  if (__GWEN_DEV__) instance.params = params;
  // Before the systems: an owner that goes from here on leaves what this scene acquires alone.
  instance.scope._play = undefined;
  try {
    // Not in `installed`: a leave keeps them, and so does a hot swap, which leaves first.
    for (const plugin of instance.actorPlugins) {
      // One the game or an earlier scene installed stays as it is: no second `use`, no warning.
      // An actor still asks: a second definition of its name is refused, a saved one takes it.
      // In dev a pool asks too: a saved one replaces the held one.
      if (
        "_twin" in plugin ||
        (__GWEN_DEV__ ? "_destroyActors" in plugin : false) ||
        !engine.getStats().plugins.includes(plugin.name)
      ) {
        await useInScene(engine, instance, plugin);
      }
    }
    for (const plugin of instance.systems) {
      // `use` resolves without installing when the name is taken: only an absent one is ours to undo.
      const taken = engine.getStats().plugins.includes(plugin.name);
      await engine.use(plugin);
      if (!taken) installed.push(plugin.name);
    }
    await runEnter(engine, instance, params, info);
  } catch (error) {
    await failInstance(engine, instance, installed, error);
    throw error;
  }
  // `engine.stop()` destroyed it, and dropped the runtime with the engine.
  if (runtimes.peek(engine)?.live.includes(instance) !== true) return false;
  hookFrames(instance);
  for (const handle of instance.handles) handle._sceneResume();
  instance.entered = true;
  wakeScene(unwrapEngine(engine), instance.scope);
  trackAwake(engine);
  // Still under the hold of the move: a frame with no step draws what this scene made.
  publishTransforms(unwrapEngine(engine));
  return true;
}

/**
 * Await each `onEnter` of `instance` in call order, in a new entry scope, a child of the scene
 * scope, in every build. A leave, a sleep or a stop disposes what they made (a timer, a hook, an
 * `onCleanup`). With `keepAlive` built in the scene scope is marked as entering meanwhile.
 */
async function runEnter(
  engine: SceneEngine,
  instance: SceneInstance,
  params: Record<string, unknown> | undefined,
  info: SceneEnterInfo,
): Promise<void> {
  const scene = instance.scope;
  // Born under the scene scope: the scene owns it, so it is halted with the scene.
  const entry = scene.run(() => new GwenScope(engine, { type: "zone", name: "entry" }, scene));
  instance.entry = entry;
  if (KEEPALIVE) setEntering(scene, true);
  try {
    for (const cb of instance.onEnter) {
      await engine.run(() => entry.run(() => cb(params, info)));
    }
  } finally {
    if (KEEPALIVE) setEntering(scene, false);
  }
}

/**
 * Put `instance` to sleep for a `push` to `to`: run its `onExit` with `kept: true`, dispose its
 * entry scope, halt its scope and everything it owns, and tell `scene:sleep` without awaiting it.
 * A listener that throws or rejects is reported on the error bus. Nothing is destroyed.
 */
export async function sleepInstance(
  engine: SceneEngine,
  instance: SceneInstance,
  to: GwenSceneName,
): Promise<void> {
  await exitInstance(engine, instance, { to, kept: true });
  try {
    instance.entry?.dispose();
  } catch (error) {
    emitHookFailure(engine, `scene:${instance.name}`, "scene:leave", error);
  }
  instance.entry = null;
  instance.scope._halt(2);
  instance.asleep = true;
  const slept = sleepEntities(engine, instance.scope);
  unwakeScene(unwrapEngine(engine), instance.scope);
  trackAwake(engine);
  try {
    const told = engine.hooks.callHook("scene:sleep", instance.name, slept);
    reportRejectedHook(engine, `scene:${instance.name}`, "scene:sleep", told);
  } catch (error) {
    emitHookFailure(engine, `scene:${instance.name}`, "scene:sleep", error);
  }
}

/**
 * Wake a sleeping `instance` (a `back`, or the rollback of the push that slept it): pause its
 * systems, lift the halt, run its `onEnter` in a new entry scope with `{ from, fresh: false }`,
 * resume its systems and tell `scene:wake` without awaiting it. On a failure the instance is
 * destroyed like a failed first entry, and the error is rethrown.
 */
export async function wakeInstance(
  engine: SceneEngine,
  instance: SceneInstance,
  from: GwenSceneName | null,
  params?: Record<string, unknown>,
): Promise<void> {
  for (const handle of instance.handles) handle._scenePause();
  instance.scope._halt(0);
  instance.asleep = false;
  const woke = wakeEntities(engine, instance.scope);
  try {
    await runEnter(engine, instance, params, { from, fresh: false });
  } catch (error) {
    await failInstance(engine, instance, instance.installed, error);
    throw error;
  }
  hookFrames(instance);
  for (const handle of instance.handles) handle._sceneResume();
  wakeScene(unwrapEngine(engine), instance.scope);
  trackAwake(engine);
  try {
    const told = engine.hooks.callHook("scene:wake", instance.name, woke);
    reportRejectedHook(engine, `scene:${instance.name}`, "scene:wake", told);
  } catch (error) {
    emitHookFailure(engine, `scene:${instance.name}`, "scene:wake", error);
  }
  // As at the end of `enterInstance`. A stop meanwhile dropped the instance, and its bridge.
  if (runtimes.peek(engine)?.live.includes(instance) === true) {
    publishTransforms(unwrapEngine(engine));
  }
}

/** Undo a half-entered instance, tell the hooks and the error bus. Never throws. */
async function failInstance(
  engine: SceneEngine,
  instance: SceneInstance,
  installed: readonly string[],
  error: unknown,
): Promise<void> {
  instance.scope._play = "leaving";
  await unuseInstalled(engine, instance, "onEnter failed");
  try {
    destroyInstance(engine, instance);
  } catch (cleanupError) {
    engine.logger.child("scene-setup").error("cleanup threw after onEnter failed", {
      scene: instance.name,
      error: String(cleanupError),
    });
  }
  reportFailure(engine, instance.name, error);
}

/**
 * Tell `scene:error` and the error bus (`context.hook === "scene:enter"`) that `scene` failed to
 * enter, once. Never throws, never waits: a `scene:error` handler that throws is on the bus too.
 */
export function reportFailure(
  engine: SceneEngine,
  scene: GwenSceneName,
  error: unknown,
  hotFactory = false,
): void {
  notifyError(engine, scene, error);
  if (__GWEN_DEV__ ? hotFactory : false) emitSetupFailure(engine, scene, error);
  else emitHookFailure(engine, `scene:${scene}`, "scene:enter", error);
}

/** A factory that throws on a hot swap: reported like the old swap did, as a setup failure of `scene`. */
function emitSetupFailure(engine: SceneEngine, scene: GwenSceneName, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  engine.errors.emit({
    level: "error",
    code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: `[${scene}] setup threw: ${detail}`,
    source: scene,
    error,
    context: { phase: "setup" },
  });
}
