/** @file The preload of one navigation: build the target, run its preload before anything is left. */

import type { GwenSceneName, NavigationResult, ScenePreloadEvent } from "@gwenjs/schema";
import type { requireEngine } from "../../engine/context";
import { CoreErrorCodes } from "../../errors.generated.js";
import { runScenePreload } from "../run-scene-preload.js";
import { GwenScenePreloadError } from "../scene-preload-error.js";
import type { ScenePreloadVerb } from "../scene-preload-error.js";
import type { SceneFactory } from "./define-scene";
import { PRELOAD } from "./scene-flags";
import { createInstance, leaveInstance } from "./scene-instances";
import type { SceneInstance } from "./scene-instances";

type SceneEngine = ReturnType<typeof requireEngine>;

/** The target as built before the preload: its instance, or the error its factory threw. */
export type Built = { readonly instance: SceneInstance } | { readonly error: unknown };

/** What `prepare` hands to the move: the target to enter, or the result that ends the move. */
export type Prepared =
  | { readonly kind: "ready"; readonly built: Built | undefined }
  | { readonly kind: "over"; readonly result: NavigationResult };

/** A request the preload can learn was superseded: `superseded` is set when a new one is asked. */
export interface Supersedable {
  superseded: boolean;
}

/** The instance of `built`; a factory that threw throws its error here, at the enter. */
export function takeBuilt(built: Built): SceneInstance {
  if ("instance" in built) return built.instance;
  throw built.error;
}

/** Destroy an instance that was built and never entered. A cleanup that throws is logged. */
async function discard(engine: SceneEngine, instance: SceneInstance): Promise<void> {
  try {
    await leaveInstance(engine, instance);
  } catch (error) {
    engine.logger
      .child("scene-setup")
      .error("cleanup threw after a preload", { scene: instance.name, error: String(error) });
  }
}

/** Destroy the instance `prepared` built, when it did and nothing entered it. */
export async function discardBuilt(engine: SceneEngine, prepared: Prepared | undefined) {
  if (prepared?.kind === "ready" && prepared.built !== undefined && "instance" in prepared.built) {
    await discard(engine, prepared.built.instance);
  }
}

/** Run the callbacks of the option `preload` and of `onPreload()` while `instance` is the target. */
async function preloadInstance(
  engine: SceneEngine,
  scene: SceneFactory,
  instance: SceneInstance,
  from: GwenSceneName | null,
  verb: ScenePreloadVerb,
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
      ? runScenePreload(engine, from, instance.name)
      : runScenePreload(engine, from, instance.name, verb));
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

/**
 * Build `scene` and run its preload, `from` being the scene in place and `verb` the verb that asked. Nothing is left yet.
 * With the flag `scenePreload` off the preload is skipped, the build is not.
 * A factory that throws is kept in `built` for the enter to report. A preload that fails
 * destroys the instance and rejects with `CORE:SCENE_PRELOAD_FAILED`. An engine that stopped
 * meanwhile ends the move `stopped` (the stop destroyed the instance). A `request` that was
 * superseded meanwhile ends it `superseded`, the instance destroyed, when the scene has a preload
 * of its own (the option `preload` or `onPreload()`).
 */
export async function prepare(
  engine: SceneEngine,
  scene: SceneFactory,
  from: GwenSceneName | null,
  request: Supersedable | null,
  verb: ScenePreloadVerb,
): Promise<Prepared> {
  let instance: SceneInstance;
  try {
    instance = engine.run(() => createInstance(engine, scene));
  } catch (error) {
    return { kind: "ready", built: { error } };
  }
  if (!PRELOAD) return { kind: "ready", built: { instance } }; // built before the leave all the same
  // Only a scene with a preload of its own gives way: a handler of `scene:preload` may be slow too,
  // but the move then runs to its end, as it did before.
  const own = scene.options?.preload !== undefined || (instance.onPreload?.length ?? 0) > 0;
  if (request !== null) request.superseded = false;
  let failure: { readonly error: unknown } | undefined;
  try {
    await preloadInstance(engine, scene, instance, from, verb);
  } catch (error) {
    failure = { error };
  }
  const { state } = engine;
  if (state === "stopping" || state === "stopped") {
    return { kind: "over", result: { ok: false, reason: "stopped" } };
  }
  if (failure !== undefined) {
    await discard(engine, instance);
    throw failure.error;
  }
  if (own && request?.superseded === true) {
    await discard(engine, instance);
    return { kind: "over", result: { ok: false, reason: "superseded" } };
  }
  return { kind: "ready", built: { instance } };
}
