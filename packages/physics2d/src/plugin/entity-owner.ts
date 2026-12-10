import { entityIndex, type EntityId } from "@gwenjs/schema";

import { Physics2DStaleEntityError } from "../errors";
import type { P2State } from "./plugin-context";

export function entityIsDead(st: P2State, id: EntityId): boolean {
  return st.currentEngine !== null && !st.currentEngine.isAlive(id);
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

/** The slot of the body `id` owns, `undefined` for a live entity with none. Allocates nothing. */
export function guard(st: P2State, id: EntityId, operation: string): number | undefined {
  const slot = entityIndex(id);
  if (st.ownerBySlot.get(slot) === id) return slot;
  if (entityIsDead(st, id)) throw new Physics2DStaleEntityError(id, operation);
  return undefined;
}

/** Owner record only. Drops a slot with no owner or one changed since the last step. */
export function resolveOwner(st: P2State, slot: number): EntityId | undefined {
  if (st.ownerChangedSinceStep.has(slot)) return undefined;
  return st.ownerBySlot.get(slot);
}
