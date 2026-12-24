/**
 * @file The ids a pool takes a release of: an active actor, and one whose life is starting, from
 * its factory on. Either is applied at the end of the frame. `useSelf()` asks the same of a slot.
 */

import type { GwenPluginEngine, SpawnPlace } from "@gwenjs/schema";

import type { EntityId } from "../../../engine/engine-api";
import { _spawningPool, actorTablesFor, type SelfRelease } from "../actor-context";
import { spawnFromHandle } from "../spawn-tuple";
import type { ActorDefinition } from "../types";
import type { DeferredReleaseQueue } from "./release-queue";

/**
 * The `release(id)` of one pool on one engine, and the `useSelf()` side of its slots. Built once
 * by `defineActorPool()`.
 */
export function createReleaseRequest(
  queue: DeferredReleaseQueue,
  isActive: (id: EntityId) => boolean,
  engineOf: () => GwenPluginEngine | null,
) {
  // An actor that is not active yet is starting, unless a pool paused its scope: a sleeping one is
  // paused, and a dead one has left the tables. One that is not of this pool is queued too: the
  // flush drops it, since it is never active here.
  function isStarting(id: EntityId): boolean {
    const engine = engineOf();
    if (engine === null) return false;
    return actorTablesFor(engine).instances.get(id)?._scope.pausedOnItsOwn === false;
  }

  function release(id: EntityId): void {
    if (isActive(id) || isStarting(id)) queue.enqueue(id);
  }

  // One per installation: a slot of a removed one is refused, also once the pool is installed again.
  let installed: SelfRelease | undefined;

  function install(maxEntities: number): void {
    queue.bind(maxEntities);
    const self: SelfRelease = (id) => {
      if (installed !== self) return false;
      release(id);
      queue.mark(id);
      return true;
    };
    installed = self;
  }

  /** `end` takes each actor that asked to go back and still waits: no flush will come. */
  function remove(end: (id: EntityId) => void): void {
    installed = undefined;
    for (const id of queue.reset()) end(id);
  }

  /** `spawnFromHandle` of a new slot. Cleared also when the spawn never reaches the actor. */
  function spawn<Props, PublicAPI>(
    engine: Parameters<typeof spawnFromHandle>[0],
    definition: ActorDefinition<Props, PublicAPI>,
    a: unknown,
    b: SpawnPlace | undefined,
  ): EntityId {
    _spawningPool.release = installed;
    try {
      return spawnFromHandle(engine, definition, a, b);
    } finally {
      _spawningPool.release = undefined;
    }
  }

  return { release, install, remove, spawn };
}
