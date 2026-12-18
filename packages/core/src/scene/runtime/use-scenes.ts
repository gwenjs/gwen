/** @file `useScenes()`, the scene navigator of the current engine, and `useOwnerScene()`. */

import { getCurrentScope } from "@gwenjs/kit";
import type { GwenSceneName, GwenSceneNavigator } from "@gwenjs/schema";
import { requireEngine } from "../../engine/context";
import { featureOff, NAV } from "./scene-flags";

/**
 * The scene navigator of the current engine: the service `scenes`.
 *
 * @throws {GwenError} `CORE:FEATURE_DISABLED` when the build has the feature `sceneNavigation` off.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` outside an engine context.
 */
export function useScenes(): GwenSceneNavigator {
  if (!NAV) throw featureOff("sceneNavigation", "useScenes()", "useScenes");
  return requireEngine("useScenes").inject("scenes");
}

/**
 * The name of the scene that owns the code that runs, or `null` outside any scene. It reads the
 * current scope: the scene factory, a system or an actor of the scene, or a frame hook of it.
 * It throws in no context.
 */
export function useOwnerScene(): GwenSceneName | null {
  return getCurrentScope()?.scene ?? null;
}
