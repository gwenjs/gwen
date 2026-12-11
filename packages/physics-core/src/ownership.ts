/**
 * The body owner record, the stale entity guard and the stale entity class.
 * 2D and 3D delegate here. Neither keeps a second copy of the rule.
 */

import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";

/** Thrown when a physics call targets an entity that is not alive. The dimension gives the code. */
export class PhysicsStaleEntityError extends GwenError {
  readonly entityId: EntityId;
  readonly operation: string;

  constructor(code: string, entityId: EntityId, operation: string) {
    super(code, `${operation} rejected a stale entity.`);
    this.name = "PhysicsStaleEntityError";
    this.entityId = entityId;
    this.operation = operation;
  }
}

/** Reads the owner of a body slot. A `Map` fits. So does a view over another registry. */
export interface OwnerLookup {
  get(slot: number): EntityId | undefined;
}

/** Who owns each body slot, and which slots changed owner since the last step. */
export interface BodyOwnership {
  readonly ownerBySlot: OwnerLookup;
  readonly ownerChangedSinceStep: Set<number>;
}

/** The part of an engine the stale guard reads. */
export interface EntityLiveness {
  isAlive(id: EntityId): boolean;
}

/** True when `engine` says `id` is dead. No engine means not stale. */
export function isStaleEntity(engine: EntityLiveness | null, id: EntityId): boolean {
  return engine !== null && !engine.isAlive(id);
}

/** True when `id` owns its slot. Allocates nothing. */
export function ownsBody(ownership: BodyOwnership, id: EntityId): boolean {
  return ownership.ownerBySlot.get(entityIndex(id)) === id;
}

/** Owner record only. Drops a slot with no owner or one changed since the last step. */
export function ownerOf(ownership: BodyOwnership, slot: number): EntityId | undefined {
  if (ownership.ownerChangedSinceStep.has(slot)) return undefined;
  return ownership.ownerBySlot.get(slot);
}

/**
 * The slot of the body `id` owns, `undefined` for a live entity with none.
 * Throws `new ErrorClass(id, operation)` when `id` is dead. Slot 0 is valid: test against
 * `undefined`. Allocates nothing.
 */
export function guardOwner(
  ownership: BodyOwnership,
  engine: EntityLiveness | null,
  id: EntityId,
  operation: string,
  ErrorClass: new (entityId: EntityId, operation: string) => Error,
): number | undefined {
  if (ownsBody(ownership, id)) return entityIndex(id);
  if (isStaleEntity(engine, id)) throw new ErrorClass(id, operation);
  return undefined;
}
