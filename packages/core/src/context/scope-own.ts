/**
 * @file What a scene scope owns, and which leave of a scene is its own.
 *
 * A scope born under a scene is registered in that scene's owned set. Halting the scene walks the
 * set, never `_children`: an actor spawned from a system is a child of nothing the scene knows.
 */

import type { GwenSceneName } from "@gwenjs/schema";
import type { GwenScope } from "./scope.js";

/** Add `scope` to the owned set of `owner`, created on first use. Returns the set. */
export function ownBy(owned: Set<GwenScope> | null, scope: GwenScope): Set<GwenScope> {
  const set = owned ?? new Set<GwenScope>();
  set.add(scope);
  return set;
}

/**
 * True when the scene named `leaving` is the scene of `scope`. A scope with no scene name keeps
 * reacting to any leave, as a scene scope did before overlays.
 */
export function isOwnLeave(scope: GwenScope, leaving: GwenSceneName): boolean {
  return scope.sceneName === null || scope.sceneName === leaving;
}
