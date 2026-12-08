import { GwenError, type EntityId } from "@gwenjs/schema";

import { Physics2DErrorCodes } from "./errors.generated.js";

export { Physics2DErrorCodes };

export type Physics2DErrorCode = (typeof Physics2DErrorCodes)[keyof typeof Physics2DErrorCodes];

/** Thrown when a Physics2D call targets an entity that is not alive. */
export class Physics2DStaleEntityError extends GwenError {
  readonly entityId: EntityId;
  readonly operation: string;

  constructor(entityId: EntityId, operation: string) {
    super(Physics2DErrorCodes.STALE_ENTITY, `${operation} rejected a stale entity.`);
    this.name = "Physics2DStaleEntityError";
    this.entityId = entityId;
    this.operation = operation;
  }
}

/**
 * Retained export. The plugin does not throw this class.
 * A collider call on an entity with no rigid body throws `PHYSICS2D:BODY_NOT_FOUND`.
 * A call on an entity that is not alive throws `PHYSICS2D:STALE_ENTITY`.
 * WASM `physics_add_box_collider` and `physics_add_ball_collider` still return
 * `PHYSICS2D:STALE_BODY_HANDLE` when the numeric handle is not registered, and
 * `callPhysicsExport` forwards that code.
 */
export class Physics2DStaleBodyHandleError extends GwenError {
  readonly bodyHandle: number;
  readonly operation: "addBoxCollider" | "addBallCollider";

  constructor(bodyHandle: number, operation: "addBoxCollider" | "addBallCollider") {
    super(
      Physics2DErrorCodes.STALE_BODY_HANDLE,
      `${operation} rejected an unregistered body handle.`,
    );
    this.name = "Physics2DStaleBodyHandleError";
    this.bodyHandle = bodyHandle;
    this.operation = operation;
  }
}
