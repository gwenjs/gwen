import type { ActorDefinition } from "./types";
import { isPendingSkipped, pendingSafeApi } from "./instance-api";
import type { EntityId } from "../../engine/engine-api";
import type { Query } from "../../engine/chunk-query";
import {
  popPerEntitySuppress,
  pushPerEntitySuppress,
  readQueryEngine,
} from "../../engine/engine-internals";
import type { ComponentDef } from "../../system/runtime/define-system";
import { useEngine } from "../../engine/engine-local";

import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";

type EngineParts4 = GwenEngineHooksFacet & GwenEngineStatsFacet;

/**
 * Returns a lazy iterable of the public APIs of actor instances whose entity
 * is in `query` at iteration time.
 *
 * Each `for...of` reads the query again. Pass a {@link Query} from `useQuery`,
 * or any iterable of `{ id }`. A `Query` is read with `each()` for that walk
 * only. That read does not emit the per-entity warning.
 *
 * @param def - The actor definition produced by {@link defineActor}.
 * @param query - A chunk {@link Query}, or an iterable of objects with an `id`.
 * @returns A lazy iterable of the public APIs. Entities with no live instance are skipped, and so is
 *   an instance whose factory has not returned while the outermost chunk loop runs the deferred
 *   factories.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` naming `useActorQuery` when no engine is current.
 * @throws {GwenActorError} `CORE:ACTOR_SPAWN_PENDING` during the walk, for an instance whose factory
 *   waits for an open chunk loop.
 *
 * @example
 * ```ts
 * defineSystem(() => {
 *   const inRange = useQuery([InRangeTag])
 *   const nearby = useActorQuery(EnemyActor, inRange)
 *
 *   onUpdate(() => {
 *     for (const enemy of nearby) {
 *       enemy.takeDamage(10)
 *     }
 *   })
 * })
 * ```
 */
export function useActorQuery<
  P,
  A,
  const C extends readonly ComponentDef[] = readonly ComponentDef[],
>(def: ActorDefinition<P, A>, query: Query<C> | Iterable<{ readonly id: EntityId }>): Iterable<A> {
  const current = useEngine("useActorQuery");
  return {
    [Symbol.iterator](): Iterator<A> {
      return (function* (): Generator<A> {
        if (isRegisteredQuery(query)) {
          const engine = readQueryEngine(query);
          if (engine !== undefined) {
            for (const entry of suppressedEach(query, engine)) {
              const instance = def._instances.get(entry.id);
              if (instance !== undefined && !isPendingSkipped(instance, engine))
                yield pendingSafeApi(instance, def.__actorName__, "useActorQuery");
            }
          }
          return;
        }
        for (const entry of query) {
          const instance = def._instances.get(entry.id);
          if (instance !== undefined && !isPendingSkipped(instance, current))
            yield pendingSafeApi(instance, def.__actorName__, "useActorQuery");
        }
      })();
    },
  };
}

function isRegisteredQuery<const C extends readonly ComponentDef[]>(
  query: Query<C> | Iterable<{ readonly id: EntityId }>,
): query is Query<C> {
  return typeof query === "object" && query !== null && readQueryEngine(query) !== undefined;
}

/** `each()` warns on entry. Suppress only that call, then walk the live query. */
function suppressedEach<const C extends readonly ComponentDef[]>(
  query: Query<C>,
  engine: EngineParts4,
): ReturnType<Query<C>["each"]> {
  pushPerEntitySuppress(engine);
  try {
    return query.each();
  } finally {
    popPerEntitySuppress(engine);
  }
}
