import { GwenError, type EntityId } from "@gwenjs/schema";
import { CameraErrorCodes } from "./errors.generated.js";
import type { CameraTargetSource } from "./types.js";
/**
 * @file Camera error codes and error classes.
 *
 * Each class extends {@link GwenError}. `docsUrl` is derived from the code.
 * `hint` is passed only inside `__GWEN_DEV__ ? … : undefined`.
 */

export { CameraErrorCodes } from "./errors.generated.js";

export type CameraErrorCode = (typeof CameraErrorCodes)[keyof typeof CameraErrorCodes];

/**
 * Declared for camera consumers. camera-core never throws it.
 *
 * @example
 * ```ts
 * throw new CameraViewportNotFoundError('minimap')
 * ```
 */
export class CameraViewportNotFoundError extends GwenError {
  override readonly code = CameraErrorCodes.VIEWPORT_NOT_FOUND;

  constructor(viewportId: string) {
    super(CameraErrorCodes.VIEWPORT_NOT_FOUND, `Viewport "${viewportId}" not found.`, {
      hint: __GWEN_DEV__
        ? `Declare it in defineConfig({ viewports: { "${viewportId}": { x, y, width, height } } }) or call useViewportManager().set("${viewportId}", region) at runtime.`
        : undefined,
    });
    this.name = "CameraViewportNotFoundError";
  }
}

/**
 * Thrown by `Camera*Handle.playPath()` and `setCameraPath()` when the waypoints array is empty.
 *
 * @example
 * ```ts
 * throw new CameraEmptyPathError()
 * ```
 */
export class CameraEmptyPathError extends GwenError {
  override readonly code = CameraErrorCodes.EMPTY_PATH;

  constructor() {
    super(CameraErrorCodes.EMPTY_PATH, "playPath() requires at least one waypoint.", {
      hint: __GWEN_DEV__ ? "Provide a non-empty waypoints array to playPath()." : undefined,
    });
    this.name = "CameraEmptyPathError";
  }
}

/**
 * Thrown by `addCameraShake` when an argument is out of range: `intensity`, `decay`, `maxOffset`
 * or `maxAngle` (radians, 0 to PI). Nothing is stored.
 *
 * @example
 * ```ts
 * addCameraShake(engine, cameraId, 0.5, { maxAngle: 10 }) // 10 is degrees: throws
 * ```
 */
export class CameraInvalidShakeOptionsError extends GwenError {
  override readonly code = CameraErrorCodes.INVALID_SHAKE_OPTIONS;
  /** Name of the argument, for example `"maxAngle.roll"`. */
  readonly field: string;
  /** The value that was passed. */
  readonly received: number;

  constructor(field: string, received: number, rule: string) {
    super(
      CameraErrorCodes.INVALID_SHAKE_OPTIONS,
      `shake: "${field}" must be ${rule}. Received ${String(received)}.`,
      {
        hint: __GWEN_DEV__
          ? field.startsWith("maxAngle")
            ? "maxAngle is in radians."
            : undefined
          : undefined,
      },
    );
    this.name = "CameraInvalidShakeOptionsError";
    this.field = field;
    this.received = received;
  }
}

/**
 * Thrown in a dev build by `useCamera`, `addCameraShake` and `setCameraClock` when `clock` is not
 * `"sim"` or `"real"`. Nothing is written. A production build never throws and reads `"sim"`.
 *
 * @example
 * ```ts
 * useCamera({ projection: "orthographic", clock: "fast" }) // throws
 * ```
 */
export class CameraInvalidClockError extends GwenError {
  override readonly code = CameraErrorCodes.INVALID_CLOCK;
  /** The value that was passed. */
  readonly received: unknown;

  constructor(received: unknown, composable: string) {
    super(
      CameraErrorCodes.INVALID_CLOCK,
      `clock must be "sim" or "real", got ${String(received)}.`,
      {
        composable,
        hint: __GWEN_DEV__
          ? 'Write clock: "sim" (stops with the game) or clock: "real" (never stops).'
          : undefined,
      },
    );
    this.name = "CameraInvalidClockError";
    this.received = received;
  }
}

/**
 * Thrown by a camera verb (`addCameraShake`, `clearCameraShake`, `setCameraFollow`,
 * `clearCameraFollow`) when `cameraId` is not a live entity that holds a `Camera` component.
 * Nothing is written.
 *
 * @example
 * ```ts
 * clearCameraShake(engine, destroyedId) // throws
 * ```
 */
export class CameraNotACameraError extends GwenError {
  override readonly code = CameraErrorCodes.NOT_A_CAMERA;
  /** The id that is not a live camera. */
  readonly entityId: EntityId;
  /** Name of the verb that was called. */
  readonly verb: string;

  constructor(entityId: EntityId, verb: string) {
    super(
      CameraErrorCodes.NOT_A_CAMERA,
      `${verb}: entity ${String(entityId)} is not a live camera (it is destroyed or has no Camera component).`,
      {
        hint: __GWEN_DEV__
          ? "add the Camera component to the entity, or pass the id of a live camera."
          : undefined,
      },
    );
    this.name = "CameraNotACameraError";
    this.entityId = entityId;
    this.verb = verb;
  }
}

/**
 * Thrown by `setCameraFollow` when the target is destroyed, or its slot was reused by another
 * entity. Nothing is written.
 *
 * @example
 * ```ts
 * setCameraFollow(engine, cameraId, destroyedTarget) // throws
 * ```
 */
export class CameraFollowTargetDeadError extends GwenError {
  override readonly code = CameraErrorCodes.FOLLOW_TARGET_DEAD;
  /** The camera that was to follow. */
  readonly cameraId: EntityId;
  /** The target that is not alive. */
  readonly targetId: EntityId;

  constructor(cameraId: EntityId, targetId: EntityId) {
    super(
      CameraErrorCodes.FOLLOW_TARGET_DEAD,
      `Cannot follow entity ${String(targetId)}: it is not alive.`,
      {
        hint: __GWEN_DEV__
          ? "Follow a live entity, or call clearCameraFollow when the target is destroyed."
          : undefined,
      },
    );
    this.name = "CameraFollowTargetDeadError";
    this.cameraId = cameraId;
    this.targetId = targetId;
  }
}

/**
 * Thrown by `setCameraFollow` when the target is a pooled actor that its pool released, and it has
 * a transform of the kind the camera reads. The pool releases at the end of the frame: a follow
 * asked in the frame of the `release()` is accepted. Nothing is written.
 *
 * @example
 * ```ts
 * pool.release(bullet) // flushed at the end of the frame
 * setCameraFollow(engine, cameraId, bullet) // next frame: throws
 * ```
 */
export class CameraFollowTargetDormantError extends GwenError {
  override readonly code = CameraErrorCodes.FOLLOW_TARGET_DORMANT;
  /** The camera that was to follow. */
  readonly cameraId: EntityId;
  /** The pooled target that its pool released. */
  readonly targetId: EntityId;

  constructor(cameraId: EntityId, targetId: EntityId) {
    super(
      CameraErrorCodes.FOLLOW_TARGET_DORMANT,
      `Camera ${String(cameraId)} cannot follow entity ${String(targetId)}: its pool released it.`,
      {
        hint: __GWEN_DEV__
          ? "Acquire the pooled actor before following it, or listen to camera:follow-lost."
          : undefined,
      },
    );
    this.name = "CameraFollowTargetDormantError";
    this.cameraId = cameraId;
    this.targetId = targetId;
  }
}

/**
 * Thrown by `setCameraFollow`, and logged once by `CameraSystem` for a follow that lost its
 * transform: the target is alive and has no transform of the kind the camera reads. A `Camera`
 * component on the target is never read.
 *
 * @example
 * ```ts
 * setCameraFollow(engine, cameraId, entityWithOnlyACamera) // throws
 * ```
 */
export class CameraFollowTargetNoTransformError extends GwenError {
  override readonly code = CameraErrorCodes.FOLLOW_TARGET_NO_TRANSFORM;
  /** The camera that follows. */
  readonly cameraId: EntityId;
  /** The target that has no such transform. */
  readonly targetId: EntityId;
  /** The kind of transform the camera reads. */
  readonly source: CameraTargetSource;

  constructor(cameraId: EntityId, targetId: EntityId, source: CameraTargetSource) {
    super(
      CameraErrorCodes.FOLLOW_TARGET_NO_TRANSFORM,
      `Camera ${String(cameraId)} cannot follow entity ${String(targetId)}: it has no ${source === "3d" ? "3D" : "2D"} transform.`,
      {
        hint: __GWEN_DEV__
          ? "Call useTransform() or useTransform3D() in the target actor, or give it a physics body. A Camera component on the target is not read."
          : undefined,
      },
    );
    this.name = "CameraFollowTargetNoTransformError";
    this.cameraId = cameraId;
    this.targetId = targetId;
    this.source = source;
  }
}

/**
 * Thrown by `setCameraFollow` when an option is out of range: `lerp` (0 to 1), an `offset` axis
 * (finite), `source` (`"2d"` or `"3d"`) or `offsetSpace` (`"world"` or `"heading"`). Nothing is
 * written.
 *
 * @example
 * ```ts
 * setCameraFollow(engine, cameraId, targetId, { lerp: 1.5 }) // throws
 * ```
 */
export class CameraInvalidFollowOptionsError extends GwenError {
  override readonly code = CameraErrorCodes.INVALID_FOLLOW_OPTIONS;
  /** Name of the option, for example `"offset.x"`. */
  readonly field: string;
  /** The value that was passed. */
  readonly received: unknown;

  constructor(field: string, received: unknown, rule: string) {
    const shown = typeof received === "string" ? JSON.stringify(received) : String(received);
    super(
      CameraErrorCodes.INVALID_FOLLOW_OPTIONS,
      `follow: "${field}" must be ${rule}. Received ${shown}.`,
    );
    this.name = "CameraInvalidFollowOptionsError";
    this.field = field;
    this.received = received;
  }
}
