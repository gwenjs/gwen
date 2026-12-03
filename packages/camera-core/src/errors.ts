import { GwenError, type EntityId } from "@gwenjs/schema";
/**
 * @file Camera error codes and error classes.
 *
 * Each class extends {@link GwenError}. `docsUrl` is derived from the code.
 * `hint` is passed only inside `__GWEN_DEV__ ? … : undefined`.
 */

export const CameraErrorCodes = {
  VIEWPORT_NOT_FOUND: "CAMERA:VIEWPORT_NOT_FOUND",
  EMPTY_PATH: "CAMERA:EMPTY_PATH",
  INVALID_SHAKE_OPTIONS: "CAMERA:INVALID_SHAKE_OPTIONS",
  NOT_A_CAMERA: "CAMERA:NOT_A_CAMERA",
  PERSPECTIVE_FALLBACK: "CAMERA:PERSPECTIVE_FALLBACK", // warn only, never thrown
  PRIORITY_CONFLICT: "CAMERA:PRIORITY_CONFLICT", // warn only, never thrown
} as const;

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
 * Thrown by a camera verb (`addCameraShake`, `clearCameraShake`) when `cameraId` is not a live
 * entity that holds a `Camera` component. Nothing is written.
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
