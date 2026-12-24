/** @file The `scene` states of each scene scope, and their hand-over on a dev hot swap. */

import type { IGwenScope } from "@gwenjs/schema";
import { fillSceneDev } from "../runtime/store-seam.js";

/** The states of each scene scope, by name and fields. */
export const sceneStates = new WeakMap<IGwenScope, Map<string, object>>();

/**
 * Fill the scene runtime seam. A swap makes the new scope share the map of the old one, which
 * keeps it: an actor spawned under the old scope goes on reading the same states. Does nothing
 * when `__GWEN_DEV__` is false.
 */
export function installStoreDev(): void {
  if (__GWEN_DEV__) {
    fillSceneDev({
      takeOver(old, next) {
        const states = sceneStates.get(old) ?? new Map<string, object>();
        sceneStates.set(old, states).set(next, states);
      },
    });
  }
}
