/**
 * @file The one-scene start of `startScenes`, for a build with the feature `sceneNavigation` off.
 * It enters the main scene and never leaves it: no queue, no navigator, no `scenes` service. It
 * imports neither `scene-instances` nor `scene-navigator`, so such a build drops both. What it
 * shares with them is in `scene-run`.
 */

import type { GwenSceneName, SceneEnterInfo } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import { addOnStop, enableScopeOwnership, wakeScene } from "../../context/scope-halt.js";
import { createDisposable } from "../../disposable.js";
import type { requireEngine } from "../../engine/context";
import { unwrapEngine } from "../../engine/engine-local.js";
import { loseSaves } from "../../engine/builds.js";
import { publishTransforms } from "../../engine/engine-internals.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import { notifyEnter, notifyError } from "./scene-notify";
import type { SceneFactory } from "./define-scene";
import { collectFrameHooks, type FrameSink } from "../../context/frame-sink.js";
import { featureOff, PRELOAD } from "./scene-flags";
import type { SceneSetupContext } from "./scene-context";
import { _runInSceneContext } from "./scene-context";
import { runSceneFactory } from "../../context/scene-factory-mark.js";
import { discardQuietly, preloadInstance, stopped } from "./scene-run";
import { destroyAtStop } from "./system-handle";

type SceneEngine = ReturnType<typeof requireEngine>;

/**
 * The one scene of the lean start: its scene context, its frame sink and its state. It sets each
 * list it reads.
 */
type LeanScene = FrameSink &
  SceneSetupContext &
  Required<Pick<SceneSetupContext, "actorPlugins" | "onEnterCbs" | "onExitCbs">> & {
    readonly name: GwenSceneName;
    /** The frame hooks the factory asked for: each call hooks one on `scope`. */
    readonly frames: (() => void)[];
    /** Set once every `onEnter` ended. */
    entered?: boolean;
    /** Set by `destroy`: `engine.stop()` can destroy the scene while it is still entering. */
    destroyed?: boolean;
  };

/** Destroy the scene. A second call does nothing: a handle and a scope end once. */
function destroy(scene: LeanScene, atStop = false): void {
  scene.destroyed = true;
  for (const handle of scene.handles) {
    if (atStop) destroyAtStop(handle);
    else handle.destroy();
  }
  scene.scope.dispose();
}

/**
 * Run the factory of `scene` once, in a new scene scope and context of `engine`. The systems
 * start paused. When the factory throws, its systems end, the scope is disposed at once and the
 * error rethrown.
 */
function create(engine: SceneEngine, factory: SceneFactory): LeanScene {
  enableScopeOwnership(unwrapEngine(engine));
  const scope = new GwenScope(engine, { type: "scene", name: factory.sceneName });
  scope.sceneName = factory.sceneName;
  const scene: LeanScene = {
    name: factory.sceneName,
    scope,
    frames: [],
    add: (name, fn) => void scene.frames.push(() => scope.hook(name, fn)),
    systems: [],
    handles: [],
    actorPlugins: [],
    onPreloadCbs: [],
    onEnterCbs: [],
    onExitCbs: [],
  };
  try {
    _runInSceneContext(
      scene,
      () =>
        collectFrameHooks(scene, () =>
          runSceneFactory(factory.sceneName, () => scope.run(factory.factory)),
        ),
      engine,
    );
  } catch (error) {
    for (const handle of scene.handles) handle.destroy();
    try {
      scope.dispose();
    } catch (cleanupError) {
      emitHookFailure(engine, `scene:${factory.sceneName}`, "scene:enter", cleanupError);
    }
    throw error;
  }
  for (const handle of scene.handles) handle._scenePause();
  // The stop slot of the engine runs each `onExit` in call order, before `engine:stop`. One that throws is reported, the next one runs.
  addOnStop(unwrapEngine(engine), async () => {
    for (const cb of scene.entered && !scene.destroyed ? scene.onExitCbs : []) {
      try {
        await engine.run(() => cb({ to: null, kept: false }));
      } catch (error) {
        emitHookFailure(engine, `scene:${scene.name}`, "scene:leave", error);
      }
    }
    try {
      destroy(scene, true);
    } catch (error) {
      emitHookFailure(engine, `scene:${scene.name}`, "scene:leave", error);
    }
  });
  // Safety net: a scope that nothing destroyed earlier is disposed with the engine disposables.
  engine.disposables.add(
    "scene-scope",
    createDisposable(() => scope.dispose()),
  );
  return scene;
}

/**
 * Install the systems, await each `onEnter` in call order, then hook the frame hooks, resume the
 * systems and tell `scene:enter`. An engine stopped meanwhile destroyed the scene: it never gets in.
 * On a failure, uninstall what was installed, destroy the scene, tell the hooks and the error bus,
 * and rethrow.
 */
async function enter(engine: SceneEngine, scene: LeanScene): Promise<void> {
  const info: SceneEnterInfo = { from: null, fresh: true };
  const installed: string[] = [];
  try {
    // Not in `installed`: they stay with the engine.
    // An actor asks even under an installed name: a second definition of it is refused.
    // In dev a pool asks too: a lean scene is never built again, so it holds its pool.
    for (const plugin of scene.actorPlugins) {
      if (
        "_twin" in plugin ||
        (__GWEN_DEV__ ? "_destroyActors" in plugin : false) ||
        !engine.getStats().plugins.includes(plugin.name)
      ) {
        await engine.use(plugin);
      }
    }
    for (const plugin of scene.systems) {
      const taken = engine.getStats().plugins.includes(plugin.name);
      await engine.use(plugin);
      if (!taken) installed.push(plugin.name);
    }
    // Born under the scene scope, so the scene disposes what `onEnter` made, before the factory's.
    const entry = scene.scope.run(
      () => new GwenScope(engine, { type: "zone", name: "entry" }, scene.scope),
    );
    for (const cb of scene.onEnterCbs) {
      await engine.run(() => entry.run(() => cb(undefined, info)));
    }
  } catch (error) {
    const source = `scene:${scene.name}`;
    for (const name of installed.reverse()) {
      await engine
        .unuse(name)
        .catch((e: unknown) => emitHookFailure(engine, source, "scene:enter", e));
    }
    try {
      destroy(scene);
    } catch (cleanupError) {
      emitHookFailure(engine, source, "scene:enter", cleanupError);
    }
    notifyError(engine, scene.name, error);
    emitHookFailure(engine, source, "scene:enter", error);
    throw error;
  }
  if (scene.destroyed) return;
  for (const hook of scene.frames) hook();
  for (const handle of scene.handles) handle._sceneResume();
  scene.entered = true;
  // No save reaches this scene: from here dev cannot tell a saved actor from a second one.
  if (__GWEN_DEV__) loseSaves(engine);
  wakeScene(unwrapEngine(engine), scene.scope);
  publishTransforms(unwrapEngine(engine)); // a picture before the first step draws the scene
  notifyEnter(engine, scene.name, undefined);
}

/**
 * Register the scenes of `manifest` and enter `main`, with no navigator and no `scenes` service.
 * Resolves to `undefined` and runs nothing when `main` is `undefined` or names no registered
 * scene. A throwing factory or a rejecting `onEnter` rejects with the same error. The preload of
 * the scene runs before its `onEnter`; an engine stopped meanwhile enters nothing.
 *
 * @param engine   The engine the scene belongs to.
 * @param manifest Registers the scenes of the game.
 * @param main     The scene to enter.
 * @throws {GwenError} `CORE:FEATURE_DISABLED` when `main` is a modal scene: the build has `sceneNavigation` off.
 * @throws {GwenError} `CORE:SCENE_PRELOAD_FAILED` when the preload fails: the scene is destroyed.
 */
export async function startLean(
  engine: SceneEngine,
  manifest: (registry: { register(scene: SceneFactory): void }) => void,
  main: GwenSceneName | undefined,
): Promise<void> {
  // `get(undefined)` finds nothing.
  const scenes = new Map<GwenSceneName | undefined, SceneFactory>();
  manifest({
    register(scene) {
      scenes.set(scene.sceneName, scene);
    },
  });
  const factory = scenes.get(main);
  if (factory === undefined) return;
  // A modal covers the scene below it: the halt cascade is not in this build.
  if (factory.options?.overlay === "modal") {
    throw featureOff(
      "sceneNavigation",
      `a modal scene "${factory.sceneName}" as main`,
      "startScenes",
    );
  }
  const scene = engine.run(() => create(engine, factory));
  if (PRELOAD) {
    const target = { name: scene.name, onPreload: scene.onPreloadCbs };
    try {
      await preloadInstance(engine, factory, target, null, "replace");
    } catch (error) {
      if (!stopped(engine)) {
        await discardQuietly(engine, scene.name, () => destroy(scene));
        throw error;
      }
    }
    if (stopped(engine)) return;
  }
  await enter(engine, scene);
}
