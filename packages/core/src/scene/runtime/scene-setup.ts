/**
 * @file Per-call scene context builder and `startScenes`.
 *
 * Unlike `defineScene()`'s cached call, every `startScenes` call runs the factory again on its
 * own engine, in its own scene scope and its own context. `onEnter` and `onExit` push to lists
 * in that context, in call order.
 */

import type { GwenSceneName } from "@gwenjs/schema";
import { requireEngine } from "../../engine/context";
import type { GwenEngineContextFacet } from "../../engine/types/engine";
import type { SceneFactory } from "./define-scene";
import { NAV } from "./scene-flags";
import { startLean } from "./scene-start-lean";
import { navigationOf } from "./scene-navigator";

/** What a manifest registers its scenes with. It takes the `SceneFactory`, not its call result. */
export interface SceneManifestRegistry {
  /** Register a scene. A second scene of the same name replaces the first. */
  register(scene: SceneFactory): void;
}

/**
 * Provide the navigator of `engine` as the service `scenes`, register the scenes of `manifest`
 * on it, and enter `main` as `replace(main)`.
 *
 * Runs its factory once, installs its systems paused, awaits each `onEnter` in call order, as
 * `cb(undefined, { from: null, fresh: true })`, then resumes the systems. Resolves to `undefined`
 * and runs nothing when `main` is `undefined` or names no registered scene. When an `onEnter`
 * rejects, the instance is destroyed and `startScenes` rejects with the same error.
 *
 * @param engine   The engine the scene belongs to. `engine.stop()` runs each `onExit` in call
 *                 order, then disposes the scope.
 * @param manifest Registers the scenes of the game.
 * @param main     The scene to enter.
 * @throws {GwenError} `CORE:FEATURE_DISABLED` when the build has `sceneNavigation` off and `main` is a modal scene.
 */
export async function startScenes(
  engine: GwenEngineContextFacet,
  manifest: (registry: SceneManifestRegistry) => void,
  main: GwenSceneName | undefined,
): Promise<void> {
  const full = engine.run(() => requireEngine("startScenes"));
  if (!NAV) return startLean(full, manifest, main);
  const { navigator, scenes } = navigationOf(full);
  manifest({
    register(scene) {
      scenes.set(scene.sceneName, scene);
    },
  });
  if (main === undefined || !scenes.has(main)) return;
  await navigator.replace(main);
}
