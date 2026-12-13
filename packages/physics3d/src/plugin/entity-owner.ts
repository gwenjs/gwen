import {
  isStaleEntity,
  ownerOf,
  ownsBody as ownsSlot,
  PhysicsStaleEntityError,
} from "@gwenjs/physics-core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";

import { Physics3DErrorCodes } from "../errors/codes";
import type { BodyKind, Physics3DBodyHandle } from "../types/bodies";
import type { PluginContext } from "./plugin-context";

/** The error a Physics3D call throws for a dead entity. */
function staleEntityError(id: EntityId, operation: string): PhysicsStaleEntityError {
  return new PhysicsStaleEntityError(Physics3DErrorCodes.STALE_ENTITY, id, operation);
}

/** Thrown when a kinematic command targets a fixed or dynamic body. The body stays where it is. */
export class Physics3DBodyNotKinematicError extends GwenError {
  readonly entityId: EntityId;
  readonly operation: string;
  /** The kind the body has: `"fixed"` or `"dynamic"`. */
  readonly kind: Exclude<BodyKind, "kinematic">;

  constructor(entityId: EntityId, operation: string, kind: Exclude<BodyKind, "kinematic">) {
    super(
      Physics3DErrorCodes.BODY_NOT_KINEMATIC,
      `${operation} rejected a ${kind} body of entity ${entityId}: only a kinematic body can be aimed.`,
    );
    this.name = "Physics3DBodyNotKinematicError";
    this.entityId = entityId;
    this.operation = operation;
    this.kind = kind;
  }
}

export function entitySlot(id: EntityId): number {
  return entityIndex(id);
}

function noteOwnerChange(ctx: PluginContext, slot: number): void {
  ctx.ownerChangedSinceStep.add(slot);
}

export function clearOwnerChanges(ctx: PluginContext): void {
  ctx.ownerChangedSinceStep.clear();
}

/** The only writer of the owner record. `ownerBySlot` is a view of `bodyByEntity`. */
export function setBodyOwner(ctx: PluginContext, slot: number, handle: Physics3DBodyHandle): void {
  ctx.bodyByEntity.set(slot, handle);
  noteOwnerChange(ctx, slot);
}

/** Drops the body of `slot` from the owner record. True when it held one. */
export function clearBodyOwner(ctx: PluginContext, slot: number): boolean {
  const removed = ctx.bodyByEntity.delete(slot);
  if (removed) noteOwnerChange(ctx, slot);
  return removed;
}

/** Empties the owner record, for engine disposal. */
export function clearAllBodyOwners(ctx: PluginContext): void {
  ctx.bodyByEntity.clear();
}

/** Owner record only. Drops slots with no owner or changed since the last step. */
export function ownerEntityId(ctx: PluginContext, slot: number): EntityId | undefined {
  return ownerOf(ctx, slot);
}

export function ownedSlot(
  ctx: PluginContext,
  id: EntityId,
): { eid: EntityId; slot: number; handle: Physics3DBodyHandle } | null {
  const slot = entitySlot(id);
  const handle = ctx.bodyByEntity.get(slot);
  if (!handle || !ownsSlot(ctx, id)) return null;
  return { eid: id, slot, handle };
}

/** True when `id` owns its slot. Allocates nothing. */
export function ownsBody(ctx: PluginContext, id: EntityId): boolean {
  return ownsSlot(ctx, id);
}

/**
 * The slot `id` owns.
 * Throws when the id is dead. Returns `undefined` when it is alive but has no body: slot 0 is a
 * valid slot, so test the result against `undefined`. Allocates nothing.
 */
export function guardOwned(
  ctx: PluginContext,
  id: EntityId,
  operation: string,
): number | undefined {
  if (ownsSlot(ctx, id)) return entitySlot(id);
  if (isStaleEntity(ctx._engine, id)) throw staleEntityError(id, operation);
  return undefined;
}

/** Throws when `id` is dead. Does not require a body. */
export function guardAlive(
  ctx: PluginContext,
  id: EntityId,
  operation: string,
): { eid: EntityId; slot: number } {
  if (isStaleEntity(ctx._engine, id)) throw staleEntityError(id, operation);
  return { eid: id, slot: entitySlot(id) };
}
