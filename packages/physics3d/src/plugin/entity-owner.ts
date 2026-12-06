import type { GwenEngine } from "@gwenjs/core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";

import { Physics3DErrorCodes } from "../errors/codes";
import type { BodyKind, Physics3DBodyHandle } from "../types";
import type { PluginContext } from "./plugin-context";

/** Thrown when a Physics3D call targets an entity that is not alive. */
export class Physics3DStaleEntityError extends GwenError {
  readonly entityId: EntityId;
  readonly operation: string;

  constructor(entityId: EntityId, operation: string) {
    super(Physics3DErrorCodes.STALE_ENTITY, `${operation} rejected a stale entity.`);
    this.name = "Physics3DStaleEntityError";
    this.entityId = entityId;
    this.operation = operation;
  }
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

function sameEntity(stored: EntityId, id: EntityId): boolean {
  return stored === id;
}

/** No engine means "not dead". A real engine and every test mock provide `isAlive`. */
export function isDeadEntity(engine: GwenEngine | null, id: EntityId): boolean {
  if (!engine) return false;
  return !engine.isAlive(id);
}

export function noteOwnerChange(ctx: PluginContext, slot: number): void {
  ctx.ownerChangedSinceStep.add(slot);
}

export function clearOwnerChanges(ctx: PluginContext): void {
  ctx.ownerChangedSinceStep.clear();
}

/** Owner record only. Drops slots with no owner or changed since the last step. */
export function ownerEntityId(ctx: PluginContext, slot: number): EntityId | undefined {
  if (ctx.ownerChangedSinceStep.has(slot)) return undefined;
  const handle = ctx.bodyByEntity.get(slot);
  if (!handle) return undefined;
  return handle.entityId;
}

export function ownedSlot(
  ctx: PluginContext,
  id: EntityId,
): { eid: EntityId; slot: number; handle: Physics3DBodyHandle } | null {
  const slot = entitySlot(id);
  const handle = ctx.bodyByEntity.get(slot);
  if (!handle || !sameEntity(handle.entityId, id)) return null;
  return { eid: id, slot, handle };
}

/** True when `id` owns its slot. Allocates nothing. */
export function ownsBody(ctx: PluginContext, id: EntityId): boolean {
  const handle = ctx.bodyByEntity.get(entitySlot(id));
  return handle !== undefined && sameEntity(handle.entityId, id);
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
  const slot = entitySlot(id);
  const handle = ctx.bodyByEntity.get(slot);
  if (handle !== undefined && sameEntity(handle.entityId, id)) return slot;
  if (isDeadEntity(ctx._engine, id)) throw new Physics3DStaleEntityError(id, operation);
  return undefined;
}

/** Throws when `id` is dead. Does not require a body. */
export function guardAlive(
  ctx: PluginContext,
  id: EntityId,
  operation: string,
): { eid: EntityId; slot: number } {
  if (isDeadEntity(ctx._engine, id)) throw new Physics3DStaleEntityError(id, operation);
  return { eid: id, slot: entitySlot(id) };
}
