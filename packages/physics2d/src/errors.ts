import { GwenError } from "@gwenjs/schema";

import { Physics2DErrorCodes } from "./errors.generated.js";

export { Physics2DErrorCodes };

export type Physics2DErrorCode = (typeof Physics2DErrorCodes)[keyof typeof Physics2DErrorCodes];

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
