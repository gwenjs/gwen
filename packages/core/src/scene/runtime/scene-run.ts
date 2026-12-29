/**
 * @file What both starts of a scene share around its preload. It imports neither `scene-instances`
 * nor `scene-navigator`, so a build with `sceneNavigation` off keeps neither.
 */

import type { GwenSceneName, SceneStackEntry, ScenePreloadEvent } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import { CoreErrorCodes } from "../../errors.generated.js";
import { runScenePreload } from "../run-scene-preload.js";
import { GwenScenePreloadError } from "../scene-preload-error.js";
import type { ScenePreloadVerb } from "../scene-preload-error.js";
import type { SceneFactory } from "./define-scene";
import type { ScenePreloadCallback } from "./scene-context";

type SceneEngine = ReturnType<typeof requireEngine>;

/** The scene being preloaded: its name and the callbacks of `onPreload()`. */
interface PreloadTarget {
  readonly name: GwenSceneName;
  readonly onPreload?: readonly ScenePreloadCallback[];
}

/** True once `engine.stop()` was asked: nothing is entered after it. */
export function stopped(engine: SceneEngine): boolean {
  const { state } = engine;
  return state === "stopping" || state === "stopped";
}

/** Destroy a target that was built and never entered. A cleanup that throws is logged. */
export async function discardQuietly(
  engine: SceneEngine,
  scene: GwenSceneName,
  destroy: () => void | Promise<void>,
): Promise<void> {
  try {
    await destroy();
  } catch (error) {
    engine.logger
      .child("scene-setup")
      .error("cleanup threw after a preload", { scene, error: String(error) });
  }
}

/**
 * Run the callbacks of the option `preload` and of `onPreload()` while `instance` is the target.
 * Only an overlay names its `kind`: every other target is the base scene.
 */
export async function preloadInstance(
  engine: SceneEngine,
  scene: SceneFactory,
  instance: PreloadTarget,
  from: GwenSceneName | null,
  verb: ScenePreloadVerb,
  kind: SceneStackEntry["kind"] = "scene",
): Promise<void> {
  const handler = async (event: ScenePreloadEvent): Promise<void> => {
    if (event.to !== instance.name) return;
    const option = scene.options?.preload;
    const callbacks = [...(option === undefined ? [] : [option]), ...(instance.onPreload ?? [])];
    await Promise.all(callbacks.map(async (callback) => engine.run(() => callback(event))));
  };
  engine.hooks.hook("scene:preload", handler);
  try {
    await (from === null
      ? runScenePreload(engine, kind, from, instance.name)
      : runScenePreload(engine, kind, from, instance.name, verb));
  } catch (error) {
    if (error instanceof GwenScenePreloadError) {
      engine.errors.emit({
        level: "warning",
        code: CoreErrorCodes.SCENE_PRELOAD_FAILED,
        message: error.message,
        source: `scene:${instance.name}`,
        error,
        context: { frame: engine.frameCount, from, to: instance.name },
      });
    }
    throw error;
  } finally {
    engine.hooks.removeHook("scene:preload", handler);
  }
}
