/**
 * @file collider-id.ts — per-engine auto-incrementing collider ID counter.
 *
 * Each engine has its own counter. IDs are unique inside that engine.
 */

import { createEngineLocal } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { GwenContextError } from "@gwenjs/kit";

/** The ids under it are the indices of the colliders of an actor. */
const LAST_INDEX = 0xffff;

const counters = createEngineLocal(() => ({ next: LAST_INDEX }));

/**
 * Returns the next collider ID for the current engine.
 *
 * IDs are monotonically increasing integers starting from 65536.
 *
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` when no engine is current.
 */
export function nextColliderId(): number {
  const box = counters.use();
  box.next += 1;
  return box.next;
}

/**
 * Next collider id for `engine`. Same counter as {@link nextColliderId}.
 *
 * A service call after `engine.stop()` does not reach this: the body map is
 * cleared first and `addCompoundCollider` returns null.
 *
 * @param engine - The engine that owns the counter.
 * @returns The next id, starting at 65536.
 * @throws {GwenError} `CORE:ENGINE_DISPOSED` — `packages/core/src/engine/engine-local.ts:75` throws it when `disposables.closed` is true.
 * @throws {GwenError} `CORE:INVALID_ENGINE` — `packages/core/src/engine/engine-local.ts:63` throws it when `disposables.add` is not a function.
 */
export function nextColliderIdFor(engine: GwenPluginEngine): number {
  const box = counters.get(engine);
  box.next += 1;
  return box.next;
}

/**
 * Reset the current engine's collider ID counter back to its start.
 *
 * Outside an engine this is a no-op.
 *
 * @internal
 */
export function _resetColliderId(): void {
  try {
    counters.use().next = LAST_INDEX;
  } catch (error) {
    if (error instanceof GwenContextError) return;
    throw error;
  }
}
