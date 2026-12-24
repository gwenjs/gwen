/**
 * @file The ids a pool takes a release of: an active actor, and one whose life is starting, from
 * its factory on. Either is applied at the end of the frame.
 */

import type { GwenPluginEngine } from "@gwenjs/schema";

import type { EntityId } from "../../../engine/engine-api";
import { actorTablesFor } from "../actor-context";
import type { DeferredReleaseQueue } from "./release-queue";

/** The `release(id)` of one pool on one engine, built once by `defineActorPool()`. */
export function createReleaseRequest(
  queue: DeferredReleaseQueue,
  isActive: (id: EntityId) => boolean,
  engineOf: () => GwenPluginEngine | null,
): (id: EntityId) => void {
  // An actor that is not active yet is starting, unless a pool paused its scope: a sleeping one is
  // paused, and a dead one has left the tables. One that is not of this pool is queued too: the
  // flush drops it, since it is never active here.
  function isStarting(id: EntityId): boolean {
    const engine = engineOf();
    if (engine === null) return false;
    return actorTablesFor(engine).instances.get(id)?._scope.pausedOnItsOwn === false;
  }

  return function release(id: EntityId): void {
    if (isActive(id) || isStarting(id)) queue.enqueue(id);
  };
}
