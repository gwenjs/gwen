/** @file `useScenes()`, the scene navigator of the current engine. Not on a public entry yet. */

import type { GwenSceneNavigator } from "@gwenjs/schema";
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
