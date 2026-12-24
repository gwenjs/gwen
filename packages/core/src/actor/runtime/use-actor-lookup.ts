import type { EntityId } from "../../engine/engine-api";
import { unwrapEngine, useEngine } from "../../engine/engine-local";
import type { GwenEngineInstanceFacet } from "../../engine/types/engine";
import { DefinitionInstances } from "./definition-instances";
import { instanceApi, isAsleep } from "./instance-api";
import type { ActorDefinition, ActorInstance } from "./types";

/** Finds the actor of an entity id. Made by {@link useActorLookup}. */
export interface ActorLookup<API> {
  /** What the factory returned. `undefined` when `has(id)` is `false` or it returned nothing. */
  get(id: EntityId): API | undefined;
  /** `true` for an awake actor of the lookup whose factory has returned. */
  has(id: EntityId): boolean;
}

type LookupSource<API> = Pick<ActorDefinition<never, API>, "_instances" | "__api__">;
type LookupApi<D> = D extends LookupSource<infer API> ? API : never;

/**
 * Looks an actor up by its entity id, for example the id a contact gives. The lookup keeps the
 * engine it was made on. `get()` and `has()` allocate nothing. It installs no actor.
 *
 * `has()` is `false` and `get()` is `undefined` for a destroyed actor, a sleeping one, one whose
 * factory waits for an open chunk loop (no throw), an actor of another definition and an entity
 * that is not an actor. For a factory that returns nothing, `has()` is `true`, `get()` `undefined`.
 *
 * @param defs - One actor definition, or a list of them.
 * @returns The lookup over the actors of `defs`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ENGINE_CONTEXT` naming `useActorLookup` when no engine is current.
 */
export function useActorLookup<
  const D extends LookupSource<unknown> | readonly LookupSource<unknown>[],
>(
  defs: D,
): ActorLookup<D extends readonly LookupSource<unknown>[] ? LookupApi<D[number]> : LookupApi<D>>;
export function useActorLookup(
  defs: LookupSource<unknown> | readonly LookupSource<unknown>[],
): ActorLookup<unknown> {
  const engine = unwrapEngine(useEngine("useActorLookup"));
  const list = isList(defs) ? [...defs] : [defs];
  return {
    get: (id) => instanceApi(find(list, engine, id)),
    has: (id) => find(list, engine, id) !== undefined,
  };
}

function isList<S>(source: S | readonly S[]): source is readonly S[] {
  return Array.isArray(source);
}

/** The awake, spawned instance of `id` on `engine`. It allocates nothing: no iterator, no closure. */
function find(
  defs: readonly LookupSource<unknown>[],
  engine: GwenEngineInstanceFacet,
  id: EntityId,
): ActorInstance<unknown> | undefined {
  for (let i = 0; i < defs.length; i++) {
    const instances = defs[i]?._instances;
    // Read at each call: the map of an engine is dropped when the actor is torn down.
    const map = instances instanceof DefinitionInstances ? instances.of(engine) : instances;
    const found = map?.get(id);
    if (found !== undefined) return found._pending || isAsleep(found) ? undefined : found;
  }
  return undefined;
}
