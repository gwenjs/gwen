// packages/camera-core/src/index.ts
/**
 * @file Public API for `@gwenjs/camera-core`.
 *
 * @example
 * ```ts
 * import {
 *   Camera,
 *   FollowTarget,
 *   CameraShake,
 *   CameraCorePlugin,
 *   CameraErrorCodes,
 * } from '@gwenjs/camera-core'
 * ```
 */

// Error codes and classes
export {
  CameraErrorCodes,
  type CameraErrorCode,
  CameraViewportNotFoundError,
  CameraEmptyPathError,
  CameraInvalidShakeOptionsError,
  CameraInvalidClockError,
  CameraNotACameraError,
  CameraFollowTargetDeadError,
  CameraFollowTargetDormantError,
  CameraFollowTargetNoTransformError,
  CameraInvalidFollowOptionsError,
} from "./errors";

// Follow targets: the shared reader and what a read found
export {
  CameraTargetStatus,
  getCameraTargetReader,
  type CameraTargetReader,
} from "./target-reader";

// The camera state contract, owned by the schema
export type { CameraState } from "@gwenjs/schema";

// Shared value types
export type {
  EasingName,
  CameraWaypoint,
  PathOpts,
  CameraPathData,
  BlendOpts,
  FollowOpts,
  FollowOffsetSpace,
  CameraTargetSource,
  CameraFollowInfo,
  ShakeOpts,
} from "./types";

// ECS components
export { Camera, FollowTarget, CameraBounds, CameraShake, CameraPath } from "./components";

// System and plugin
export { CameraSystem } from "./camera-system";
export { CameraCorePlugin } from "./camera-core-plugin";

export {
  setCameraViewport,
  getCameraViewport,
  setCameraPath,
  getCameraPath,
  clearCameraPath,
  addCameraShake,
  clearCameraShake,
  setCameraFollow,
  clearCameraFollow,
  getCameraFollow,
} from "./engine-verbs";

// Camera clock: `"sim"` stops with the game, `"real"` never stops
export {
  setCameraClock,
  getCameraClock,
  initCameraClock,
  assertCameraClock,
  getRealClockCameras,
  type CameraClock,
} from "./clock";

export { OrthographicCameraPrefab, PerspectiveCameraPrefab } from "./camera-prefabs";
export { useCamera } from "./use-camera";
export type { Camera2DOpts, Camera3DOpts } from "./use-camera";
export type {
  CameraHandleBase,
  Camera2DHandle,
  Camera3DHandle,
  BoundsOpts2D,
  BoundsOpts3D,
} from "./camera-handle";

// XR cameras
export { XRCameraPrefab } from "./xr-camera-prefab";
export { useXRCamera } from "./use-xr-camera";
export type { XRCameraOpts } from "./use-xr-camera";
export type { XRViewData, XRCameraHandle } from "./xr-camera-handle";

// ── GwenRuntimeHooks augmentation — camera:* hooks ───────────────────────────
// viewport:* hooks are declared in @gwenjs/schema.
import type { EntityId } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenPluginRegistry {
    "camera-core": {};
  }
  interface GwenRuntimeHooks {
    /**
     * Fired the first time a camera becomes active on a viewport.
     * Not fired again until the camera is deactivated and a new one activates.
     */
    "camera:activate": (payload: { viewportId: string; entityId: EntityId }) => void;
    /**
     * Fired when the previously active camera on a viewport loses its active state
     * and no replacement camera is found for that frame.
     */
    "camera:deactivate": (payload: { viewportId: string }) => void;
    /**
     * Fired when the active camera on a viewport changes from one entity to another.
     * Not fired on initial activation — use `camera:activate` for that.
     */
    "camera:switch": (payload: { viewportId: string; from: EntityId; to: EntityId }) => void;
    /**
     * Fired once, after the camera loop of a frame, when a camera loses the target it follows:
     * `"destroyed"` for a destroyed target or a recycled slot, `"no-transform"` for a live target
     * with no transform of the wanted kind (`CameraSystem` also logs that one, once), `"dormant"`
     * for a pooled target that its pool released (no log). The camera keeps its last position, and
     * follows a dormant slot again once the pool acquires it. Fired again only after the camera
     * followed a target again, or points at another one, or came back after a pass in which it was
     * inactive or had no viewport. Never fired for a `FollowTarget` with no `entityId`.
     */
    "camera:follow-lost": (payload: {
      cameraId: EntityId;
      targetId: EntityId;
      reason: "destroyed" | "no-transform" | "dormant";
    }) => void;
  }
}
