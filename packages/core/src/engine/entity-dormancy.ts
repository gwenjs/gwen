/**
 * Public read of the dormancy flag that an actor pool sets on a released slot.
 */

import type { EntityId } from "@gwenjs/schema";
import { entityGeneration, entityIndex } from "../types/entity";
import type { GwenPluginEngine } from "@gwenjs/schema";

/**
 * Whether `id` is a live entity whose row the engine marks dormant.
 *
 * A pooled actor becomes dormant when its `release()` is flushed, at the end of the
 * frame (`engine:afterTick`), and wakes when an `acquire()` reuses its slot. In the
 * frame of the `release()` this still returns `false`.
 *
 * Returns `false` for a dead or destroyed entity, a stale generation, an index never
 * allocated or past the capacity, and the empty reference (index and generation
 * 4294967295). A pooled actor needs at least one component for the pool to mark it
 * dormant: one with no component row always reads `false`.
 *
 * @param engine - The engine that owns the entity.
 * @param id - The entity to read.
 * @returns `true` only for a live, dormant entity.
 * @throws GwenError `CORE:INVALID_ENTITY_ID` when `id` is not a bigint.
 * @throws GwenError `CORE:ENGINE_DISPOSED` once the engine has stopped.
 *
 * @example
 * ```ts
 * pool.release(id);
 * await engine.advance(1 / 60);
 * isEntityDormant(engine, id); // true
 * ```
 */
export function isEntityDormant(engine: Pick<GwenPluginEngine, "inject">, id: EntityId): boolean {
  return engine.inject("wasm:bridge").isEntityDormant(entityIndex(id), entityGeneration(id));
}
