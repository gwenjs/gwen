/**
 * @file The ids a pool takes a release of: an active actor, and one whose life is starting, from
 * its factory on. Either is applied at the end of the frame.
 */

import type { GwenPluginEngine, SpawnPlace } from "@gwenjs/schema";

import type { EntityId } from "../../../engine/engine-api";
import { _spawningPool, actorTablesFor, type SelfRelease } from "../actor-context";
import { spawnFromHandle } from "../spawn-tuple";
import type { ActorDefinition } from "../types";
import type { ReleaseFailure } from "./release-callbacks";
import type { DeferredReleaseQueue } from "./release-queue";

/** The `release(id)` of one pool on one engine, built once by `defineActorPool()`. */
export function createReleaseRequest(
  queue: DeferredReleaseQueue,
  isActive: (id: EntityId) => boolean,
  engineOf: () => GwenPluginEngine | null,
) {
  // An actor that is not active yet is starting, unless it sleeps in a pool, which marks it, paused
  // or not: a dead one has left the tables, and one with no pool has no mark. One of another pool is
  // queued too: the flush drops it, since it is never active here.
  function isStarting(id: EntityId): boolean {
    const engine = engineOf();
    if (engine === null) return false;
    return actorTablesFor(engine).instances.get(id)?._asleep === false;
  }

  function release(id: EntityId): void {
    if (isActive(id) || isStarting(id)) queue.enqueue(id);
  }

  // One per installation: a slot of a removed one is refused, also once the pool is installed again.
  let installed: SelfRelease | undefined;

  function install(maxEntities: number): SelfRelease {
    queue.bind(maxEntities);
    const self: SelfRelease = (id) => {
      if (installed !== self) return false;
      release(id);
      queue.mark(id);
      return true;
    };
    installed = self;
    return self;
  }

  /** Ends each actor that asked and still waits, each in its own `try`: no flush will come. */
  function remove<E extends Pick<GwenPluginEngine, "destroyEntity">>(
    engine: E | null,
    log: (engine: E, id: EntityId, message: string, error: unknown) => void,
  ) {
    installed = undefined;
    let failure: ReleaseFailure | undefined;
    for (const id of queue.reset()) {
      try {
        engine?.destroyEntity(id);
      } catch (error) {
        if (failure && engine) log(engine, id, "pool destroy callback threw", error);
        else failure = { error };
      }
    }
    if (failure) throw failure.error;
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
