/**
 * @file Per-call scene context builder and `startScenes`.
 *
 * Unlike `defineScene()`'s cached call, every `startScenes` call runs the factory again on its
 * own engine, in its own scene scope and its own context. `onEnter` and `onExit` push to lists
 * in that context, in call order.
 */

import type { GwenSceneName, SceneEnterInfo } from "@gwenjs/schema";
import { requireEngine } from "../../engine/context";
import type { GwenEngineContextFacet } from "../../engine/types/engine";
import { GwenScope } from "../../context/scope.js";
import { createDisposable } from "../../disposable.js";
import type { SceneFactory } from "./define-scene";
import { _runInSceneContext } from "./scene-context";
import type { SceneEnterCallback, SceneSetupContext } from "./scene-context";

/** What a manifest registers its scenes with. It takes the `SceneFactory`, not its call result. */
export interface SceneManifestRegistry {
  /** Register a scene. A second scene of the same name replaces the first. */
  register(scene: SceneFactory): void;
}

/** What one run of a scene factory left behind. */
interface SceneBuild {
  /** The `onEnter` callbacks, in call order. */
  readonly onEnter: readonly SceneEnterCallback[];
}

/**
 * Run the factory of `scene` once, in a new scene scope and a new context of the active engine.
 * The scope joins `engine.disposables` only after the factory returned. When it throws, the scope
 * is disposed at once (its cleanups run once) and the error is rethrown: nothing stays behind.
 */
function buildScene(scene: SceneFactory): SceneBuild {
  const engine = requireEngine("startScenes");
  const ctx: SceneSetupContext = {
    systems: [],
    handles: [],
    onPreloadCbs: [],
    onEnterCbs: [],
    onExitCbs: [],
  };
  const scope = new GwenScope(engine, { type: "scene" });
  scope.sceneName = scene.sceneName;
  try {
    _runInSceneContext(ctx, () => scope.run(scene.factory));
  } catch (error) {
    try {
      scope.dispose();
    } catch (cleanupError) {
      // The factory error is the one to report. A cleanup that fails too is logged.
      engine.logger.child("scene-setup").error("cleanup threw after the factory threw", {
        scene: scene.sceneName,
        error: String(cleanupError),
      });
    }
    throw error;
  }
  engine.disposables.add(
    "scene-scope",
    createDisposable(() => scope.dispose()),
  );
  return { onEnter: ctx.onEnterCbs ?? [] };
}

/**
 * Build the `main` scene of `manifest` on `engine` and enter it.
 *
 * Runs its factory once, then awaits each `onEnter` in call order, as
 * `cb(undefined, { from: null, fresh: true })`. Resolves to `undefined` and runs nothing when
 * `main` is `undefined` or names no registered scene.
 *
 * @param engine   The engine the scene belongs to. `engine.stop()` disposes its scope.
 * @param manifest Registers the scenes of the game.
 * @param main     The scene to enter.
 */
export async function startScenes(
  engine: GwenEngineContextFacet,
  manifest: (registry: SceneManifestRegistry) => void,
  main: GwenSceneName | undefined,
): Promise<void> {
  const scenes = new Map<GwenSceneName, SceneFactory>();
  manifest({
    register(scene) {
      scenes.set(scene.sceneName, scene);
    },
  });
  if (main === undefined) return;
  const scene = scenes.get(main);
  if (scene === undefined) return;

  const built = engine.run(() => buildScene(scene));
  const info: SceneEnterInfo = { from: null, fresh: true };
  for (const cb of built.onEnter) {
    await engine.run(() => cb(undefined, info));
  }
}
