/** @file Which scene leave belongs to a scope: the leave of its own scene. */

import type { GwenSceneName } from "@gwenjs/schema";
import type { GwenScope } from "./scope.js";

/**
 * True when the scene named `leaving` is the scene of `scope`. A scope with no scene name keeps
 * reacting to any leave, as a scene scope did before overlays.
 */
export function isOwnLeave(scope: GwenScope, leaving: GwenSceneName): boolean {
  return scope.sceneName === null || scope.sceneName === leaving;
}
