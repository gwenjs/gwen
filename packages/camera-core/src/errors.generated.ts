// @generated
export const CameraErrorCodes = {
  /** The viewport id is not registered. */
  VIEWPORT_NOT_FOUND: "CAMERA:VIEWPORT_NOT_FOUND",
  /** `playPath()` was called with no waypoints. */
  EMPTY_PATH: "CAMERA:EMPTY_PATH",
  /** `setCameraFollow` got a target that is destroyed or whose slot was reused. Nothing is written. */
  FOLLOW_TARGET_DEAD: "CAMERA:FOLLOW_TARGET_DEAD",
  /** `setCameraFollow` got a pooled actor that its pool released, and that has a transform of the kind the camera reads. A released target with no such transform gets `CAMERA:FOLLOW_TARGET_NO_TRANSFORM` first. The pool releases at the end of the frame: a follow asked in the frame of the `release()` is accepted, and the next frame fires `camera:follow-lost` with reason `dormant`. Nothing is written. */
  FOLLOW_TARGET_DORMANT: "CAMERA:FOLLOW_TARGET_DORMANT",
  /** The target is alive but has no transform of the kind the camera reads (2D for an orthographic camera, 3D for a perspective one, or the `source` option). `setCameraFollow` throws it. For a follow added by hand, or a target that lost its transform later, `CameraSystem` logs it once and fires `camera:follow-lost` with reason `no-transform`. A `Camera` component on the target is never read. */
  FOLLOW_TARGET_NO_TRANSFORM: "CAMERA:FOLLOW_TARGET_NO_TRANSFORM",
  /** An option of `setCameraFollow` is out of range: `lerp` is not a number from 0 to 1, an `offset` axis is not finite, `source` is not `"2d"` or `"3d"`, or `offsetSpace` is not `"world"` or `"heading"`. Nothing is written. */
  INVALID_FOLLOW_OPTIONS: "CAMERA:INVALID_FOLLOW_OPTIONS",
  /** An argument of `addCameraShake` (or `useCamera().shake`) is out of range: `intensity` or `maxOffset` is negative or not finite, `decay` is 0 or less, or `maxAngle` is outside 0 to PI. Nothing is stored. */
  INVALID_SHAKE_OPTIONS: "CAMERA:INVALID_SHAKE_OPTIONS",
  /** A `clock` option or argument is not `"sim"` or `"real"`: `useCamera`, `addCameraShake` (the `clock` option) or `setCameraClock`. Thrown in a dev build only, before anything is written. A production build never throws and reads `"sim"`. */
  INVALID_CLOCK: "CAMERA:INVALID_CLOCK",
  /** `clock: "real"` was used while the build feature `cameraRealClock` is off. Thrown in a dev build only, by `useCamera`, `addCameraShake` and `setCameraClock`. A production build never throws and reads `"sim"`. */
  FEATURE_DISABLED: "CAMERA:FEATURE_DISABLED",
  /** A camera verb (`addCameraShake`, `clearCameraShake`, `setCameraFollow`, `clearCameraFollow`) got an id that is destroyed or has no `Camera` component. Nothing is written. */
  NOT_A_CAMERA: "CAMERA:NOT_A_CAMERA",
  PERSPECTIVE_FALLBACK: "CAMERA:PERSPECTIVE_FALLBACK",
  PRIORITY_CONFLICT: "CAMERA:PRIORITY_CONFLICT",
} as const;

export const ENGINE_CODES = [] as const;
