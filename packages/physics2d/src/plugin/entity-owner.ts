import { isStaleEntity, ownerOf, ownsBody, PhysicsStaleEntityError } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import { Physics2DErrorCodes } from "../errors";
import { forgetShapes } from "./debug-shapes";
import type { P2State } from "./plugin-context";

export function entityIsDead(st: P2State, id: EntityId): boolean {
  return isStaleEntity(st.currentEngine, id);
}

/** Call before the owner of `slot` changes: the first owner lost since a step is that step's. */
function keepSteppedOwner(st: P2State, slot: number): void {
  const owner = st.ownerBySlot.get(slot);
  if (owner !== undefined && !st.steppedOwners.has(slot)) st.steppedOwners.set(slot, owner);
}

/** A step ran: the owners kept before it name the removed colliders of its events. */
export function rotateOwners(st: P2State): void {
  const spent = st.removedOwners;
  spent.clear();
  st.removedOwners = st.steppedOwners;
  st.steppedOwners = spent;
}

export function setOwner(st: P2State, slot: number, id: EntityId, handle: number): void {
  keepSteppedOwner(st, slot);
  const prev = st.handleBySlot.get(slot);
  if (prev !== undefined && prev !== handle) st.ownerByHandle.delete(prev);
  st.ownerBySlot.set(slot, id);
  st.ownerByHandle.set(handle, id);
  st.handleBySlot.set(slot, handle);
  st.ownerChangedSinceStep.add(slot);
  if (__GWEN_DEV__) forgetShapes(st, slot);
}

export function clearOwner(st: P2State, slot: number): void {
  keepSteppedOwner(st, slot);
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

/** `ownsBody`, after building the colliders an actor still in its factory has declared. */
export function ownsBuiltBody(st: P2State, id: EntityId): boolean {
  st.pending.get(id)?.build();
  return ownsBody(st, id);
}

/**
 * The slot of the body `id` owns, `undefined` for a live entity with none.
 * Throws `PhysicsStaleEntityError` when `id` is dead. Allocates nothing.
 */
export function guard(st: P2State, id: EntityId, operation: string): number | undefined {
  if (ownsBuiltBody(st, id)) return entityIndex(id);
  if (entityIsDead(st, id)) throw staleEntityError(id, operation);
  return undefined;
}

/** The owner `slot` had at the last step, even when it changed since. */
export function steppedOwner(st: P2State, slot: number): EntityId | undefined {
  return st.steppedOwners.get(slot) ?? st.ownerBySlot.get(slot);
}

/**
 * Owner record only. A `removed` collider names the owner it had. A slot changed since the last
 * step names nobody, except on an `ended` pair: the owner it had at that step.
 */
export function resolveOwner(st: P2State, slot: number, removed?: boolean, ended?: boolean) {
  if (removed === true) return st.removedOwners.get(slot) ?? steppedOwner(st, slot);
  return ownerOf(st, slot) ?? (ended === true ? st.steppedOwners.get(slot) : undefined);
}
