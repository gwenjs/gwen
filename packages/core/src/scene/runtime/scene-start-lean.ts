/**
 * @file The one-scene start of `startScenes`, for a build with the feature `sceneNavigation` off.
 * It enters the main scene and never leaves it: no queue, no navigator, no `scenes` service. It
 * imports neither `scene-instances` nor `scene-navigator`, so such a build drops both.
 */

import type { GwenSceneName, SceneEnterInfo } from "@gwenjs/schema";
import { GwenScope } from "../../context/scope.js";
import { enableScopeOwnership, wakeScene } from "../../context/scope-halt.js";
import { createDisposable } from "../../disposable.js";
import type { requireEngine } from "../../engine/context";
import { unwrapEngine } from "../../engine/engine-local.js";
import { emitHookFailure } from "../../hooks/report-rejected-hook.js";
import type { SceneFactory } from "./define-scene";
import { _runInSceneContext } from "./scene-context";
import { runSceneFactory } from "../../context/scene-factory-mark.js";
import { featureOff } from "./scene-flags";
import type { SceneSetupContext } from "./scene-context";

type SceneEngine = ReturnType<typeof requireEngine>;

interface LeanScene {
  readonly name: GwenSceneName;
  readonly scope: GwenScope;
  readonly ctx: SceneSetupContext;
  readonly installed: string[];
  entered: boolean;
  destroyed: boolean;
}

function destroy(scene: LeanScene): void {
  if (scene.destroyed) return;
  scene.destroyed = true;
  for (const handle of scene.ctx.handles) handle.destroy();
  scene.scope.dispose();
}

/**
 * Run the factory of `scene` once, in a new scene scope and context of `engine`. The systems
 * start paused. When the factory throws, the scope is disposed at once and the error rethrown.
 */
function create(engine: SceneEngine, factory: SceneFactory): LeanScene {
  enableScopeOwnership(unwrapEngine(engine));
  const ctx: SceneSetupContext = {
    systems: [],
    handles: [],
    actorPlugins: [],
    onPreloadCbs: [],
    onEnterCbs: [],
    onExitCbs: [],
  };
  const scope = new GwenScope(engine, { type: "scene" });
  scope.sceneName = factory.sceneName;
  try {
    _runInSceneContext(
      ctx,
      () => runSceneFactory(factory.sceneName, () => scope.run(factory.factory)),
      engine,
    );
  } catch (error) {
    try {
      scope.dispose();
    } catch (cleanupError) {
      emitHookFailure(engine, `scene:${factory.sceneName}`, "scene:enter", cleanupError);
    }
    throw error;
  }
  for (const handle of ctx.handles) handle._scenePause();
  const scene: LeanScene = {
    name: factory.sceneName,
    scope,
    ctx,
    installed: [],
    entered: false,
    destroyed: false,
  };
  // `engine.stop()` runs each `onExit` in call order. One that throws is reported, the next one runs.
  engine.hooks.hook("engine:stop", async () => {
    try {
      for (const cb of scene.entered && !scene.destroyed ? (ctx.onExitCbs ?? []) : []) {
        try {
          await engine.run(() => cb({ to: null, kept: false }));
        } catch (error) {
          emitHookFailure(engine, `scene:${scene.name}`, "scene:leave", error);
        }
      }
    } finally {
      try {
        destroy(scene);
      } catch (error) {
        emitHookFailure(engine, `scene:${scene.name}`, "scene:leave", error);
      }
    }
  });
  // Safety net: a scope that nothing destroyed earlier is disposed with the engine disposables.
  engine.disposables.add(
    "scene-scope",
    createDisposable(() => scope.dispose()),
  );
  return scene;
}

/** Destroy a half-entered scene, tell the hooks and the error bus. Never throws. */
async function fail(engine: SceneEngine, scene: LeanScene, error: unknown): Promise<void> {
  const source = `scene:${scene.name}`;
  for (const name of [...scene.installed].reverse()) {
    await engine
      .unuse(name)
      .catch((e: unknown) => emitHookFailure(engine, source, "scene:enter", e));
  }
  try {
    destroy(scene);
  } catch (cleanupError) {
    emitHookFailure(engine, source, "scene:enter", cleanupError);
  }
  try {
    await engine.hooks.callHook("scene:error", { scene: scene.name, error });
  } catch (hookError) {
    emitHookFailure(engine, source, "scene:error", hookError);
  }
  emitHookFailure(engine, source, "scene:enter", error);
}

/** Install the systems, await each `onEnter` in call order, then resume the systems. */
async function enter(engine: SceneEngine, scene: LeanScene): Promise<void> {
  const info: SceneEnterInfo = { from: null, fresh: true };
  try {
    // Not in `installed`: they stay with the engine.
    for (const plugin of scene.ctx.actorPlugins ?? []) {
      if (!engine.getStats().plugins.includes(plugin.name)) await engine.use(plugin);
    }
    for (const plugin of scene.ctx.systems) {
      const taken = engine.getStats().plugins.includes(plugin.name);
      await engine.use(plugin);
      if (!taken) scene.installed.push(plugin.name);
    }
    // Born under the scene scope, so the scene disposes what `onEnter` made, before the factory's.
    const entry = scene.scope.run(
      () => new GwenScope(engine, { type: "zone", name: "entry" }, scene.scope),
    );
    for (const cb of scene.ctx.onEnterCbs ?? []) {
      await engine.run(() => entry.run(() => cb(undefined, info)));
    }
  } catch (error) {
    await fail(engine, scene, error);
    throw error;
  }
  for (const handle of scene.ctx.handles) handle._sceneResume();
  scene.entered = true;
  wakeScene(unwrapEngine(engine), scene.scope);
}

/**
 * Register the scenes of `manifest` and enter `main`, with no navigator and no `scenes` service.
 * Resolves to `undefined` and runs nothing when `main` is `undefined` or names no registered
 * scene. A throwing factory or a rejecting `onEnter` rejects with the same error.
 *
 * @param engine   The engine the scene belongs to.
 * @param manifest Registers the scenes of the game.
 * @param main     The scene to enter.
 * @throws {GwenError} `CORE:FEATURE_DISABLED` when `main` is a modal scene: the build has `sceneNavigation` off.
 */
export async function startLean(
  engine: SceneEngine,
  manifest: (registry: { register(scene: SceneFactory): void }) => void,
  main: GwenSceneName | undefined,
): Promise<void> {
  const scenes = new Map<GwenSceneName, SceneFactory>();
  manifest({
    register(scene) {
      scenes.set(scene.sceneName, scene);
    },
  });
  const factory = main === undefined ? undefined : scenes.get(main);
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
  await enter(engine, scene);
  await engine.hooks.callHook("scene:enter", scene.name, undefined);
}
