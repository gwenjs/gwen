import { isStaleEntity, ownerOf, ownsBody, PhysicsStaleEntityError } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import { Physics2DErrorCodes } from "../errors";
import type { P2State } from "./plugin-context";

export function entityIsDead(st: P2State, id: EntityId): boolean {
  return isStaleEntity(st.currentEngine, id);
}

export function setOwner(st: P2State, slot: number, id: EntityId, handle: number): void {
  const prev = st.handleBySlot.get(slot);
  if (prev !== undefined && prev !== handle) st.ownerByHandle.delete(prev);
  st.ownerBySlot.set(slot, id);
  st.ownerByHandle.set(handle, id);
  st.handleBySlot.set(slot, handle);
  st.ownerChangedSinceStep.add(slot);
}

export function clearOwner(st: P2State, slot: number): void {
  const handle = st.handleBySlot.get(slot);
  if (handle !== undefined) st.ownerByHandle.delete(handle);
  st.handleBySlot.delete(slot);
  st.ownerBySlot.delete(slot);
  st.kindBySlot.delete(slot);
  st.ownerChangedSinceStep.add(slot);
}

/** The error a Physics2D call throws for a dead entity. */
export function staleEntityError(id: EntityId, operation: string): PhysicsStaleEntityError {
  return new PhysicsStaleEntityError(Physics2DErrorCodes.STALE_ENTITY, id, operation);
}

/**
 * The slot of the body `id` owns, `undefined` for a live entity with none.
 * Throws `PhysicsStaleEntityError` when `id` is dead. Allocates nothing.
 */
export function guard(st: P2State, id: EntityId, operation: string): number | undefined {
  if (ownsBody(st, id)) return entityIndex(id);
  if (entityIsDead(st, id)) throw staleEntityError(id, operation);
  return undefined;
}

/** Owner record only. Drops a slot with no owner or one changed since the last step. */
export function resolveOwner(st: P2State, slot: number): EntityId | undefined {
  return ownerOf(st, slot);
}
