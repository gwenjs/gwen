/**
 * Entity-id contact helpers shared by both dimension packages.
 *
 * All helpers are pure functions over `CollisionContact`, with no WASM dependency.
 */

import type { EntityId } from "@gwenjs/schema";
import type { CollisionContact } from "./types.js";

/**
 * Filter a contact batch to those involving a specific entity.
 *
 * The entity may appear on either side of the contact pair.
 *
 * @param batch    - Contacts from `physics3d.getCollisionContacts()`.
 * @param entityId - Packed `EntityId` to filter on.
 * @returns All contacts where `entityId` is `entityA` or `entityB`.
 *
 * @example
 * ```ts
 * const myContacts = selectContactsForEntityId(physics3d.getCollisionContacts(), playerId);
 * ```
 */
export function selectContactsForEntityId(
  batch: ReadonlyArray<CollisionContact>,
  entityId: EntityId,
): CollisionContact[] {
  return batch.filter((c) => c.entityA === entityId || c.entityB === entityId);
}

/**
 * Deduplicate contacts by ordered pair identity within a single frame.
 *
 * Pair identity is **order-independent**: `(A, B, started)` deduplicates
 * `(B, A, started)`. The **first** occurrence is kept.
 *
 * When collider ids are present they are included in the pair key, so
 * multi-collider contacts between the same entity pair are preserved.
 * Contacts without collider ids share a sentinel key per `started` state —
 * only the first such event per state is kept.
 *
 * With `coalesceEvents: false`, a very fast body that crosses a sensor can start or end the same
 * pair more than once in one step. Only the first event of each kind is kept: `end, start, end`
 * gives `end, start`. Use the result to react once per pair, never to know whether two bodies still
 * touch: the last event of that pair in the full list tells that.
 *
 * @param contacts - Input contacts, typically from `getCollisionContacts()`.
 * @returns A new deduplicated array preserving source order of first occurrences.
 *
 * @example
 * ```ts
 * const unique = dedupeContactsByPair(physics3d.getCollisionContacts());
 * ```
 */
export function dedupeContactsByPair(
  contacts: ReadonlyArray<CollisionContact>,
): CollisionContact[] {
  const out: CollisionContact[] = [];
  const seen = new Set<string>();

  for (const c of contacts) {
    const idA = c.aColliderId ?? -1;
    const idB = c.bColliderId ?? -1;
    const pairMin = idA < idB ? idA : idB;
    const pairMax = idA < idB ? idB : idA;
    // Include entity ids to distinguish same-collider contacts across different entities
    const eA = String(c.entityA);
    const eB = String(c.entityB);
    const pairEntityMin = eA < eB ? eA : eB;
    const pairEntityMax = eA < eB ? eB : eA;
    const key = `${pairEntityMin}:${pairEntityMax}:${pairMin}:${pairMax}:${c.started ? 1 : 0}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }

  return out;
}

/**
 * Filter already-resolved contacts for one specific packed `EntityId`.
 *
 * Use this when you already hold a contact array (e.g. from the hook) and
 * want an EntityId-first view without calling the full service API again.
 *
 * @param contacts - Pre-resolved contact array.
 * @param entityId - Packed `EntityId` to filter on.
 * @returns All contacts where `entityId` participates.
 */
export function selectResolvedContactsForEntityId(
  contacts: ReadonlyArray<CollisionContact>,
  entityId: EntityId,
): CollisionContact[] {
  return contacts.filter((c) => c.entityA === entityId || c.entityB === entityId);
}
