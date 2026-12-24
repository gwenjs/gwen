/**
 * @file The ids a pool takes a release of: an active actor, and one whose life is starting, from
 * its factory on. Either is applied at the end of the frame.
 */

import type { ScopeEngine } from "../../../context/scope";
import type { EntityId } from "../../../engine/engine-api";
import { actorTablesFor } from "../actor-context";
import type { DeferredReleaseQueue } from "./release-queue";

/** The `release(id)` of one pool on one engine, built once by `defineActorPool()`. */
export function createReleaseRequest(
  plugin: object,
  queue: DeferredReleaseQueue,
  isActive: (id: EntityId) => boolean,
  engineOf: () => ScopeEngine | null,
): (id: EntityId) => void {
  // An instance of this actor that is not active yet is starting, unless the pool paused its scope:
  // a sleeping one is paused, and a dead one has left the tables. One spawned outside the pool is
  // queued too, and the flush drops it since it is never active.
  function isStarting(id: EntityId): boolean {
    const engine = engineOf();
    if (engine === null) return false;
    const tables = actorTablesFor(engine);
    if (tables.actors.get(id) !== plugin) return false;
    return tables.instances.get(id)?._scope.pausedOnItsOwn === false;
  }

  return function release(id: EntityId): void {
    if (isActive(id) || isStarting(id)) queue.enqueue(id);
  };
}
