/**
 * @file Seam between the scene hot swap and `defineStore`. A swap asks the dev side to hand the
 * `scene` states of the instance it replaces to the new one. The default does nothing. The store
 * entry fills the slot, so a game with no store loads none of it.
 *
 * @module
 */

import type { IGwenScope } from "@gwenjs/schema";

/** What a scene swap asks of the dev side. */
export interface SceneDev {
  /** Make the scene scope `next` read the states of `old`: the same objects, for both. */
  takeOver(old: IGwenScope, next: IGwenScope): void;
}

let current: SceneDev = { takeOver: () => {} };

/** The dev side now in place. */
export function sceneDev(): SceneDev {
  return current;
}

/** Put the dev side in place. The store entry calls it. */
export function fillSceneDev(next: SceneDev): void {
  current = next;
}
