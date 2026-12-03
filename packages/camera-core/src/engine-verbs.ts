/**
 * Public per-engine camera verbs.
 * Each call reads or writes the stores from `getCameraStores`.
 * `CameraSystem` and `useCamera` use those same stores.
 */

import type { GwenEngine } from "@gwenjs/core";
import type { EntityId } from "@gwenjs/schema";
import { getCameraStores } from "./camera-stores.js";
import { Camera, CameraShake } from "./components.js";
import { CameraEmptyPathError, CameraNotACameraError } from "./errors.js";
import { parseShakeOptions, SHAKE_DEFAULTS } from "./shake.js";
import type { CameraPathData, ShakeOpts } from "./types.js";

/** Bind `cameraId` to `viewportId` on `engine`. Does not check that the viewport exists. */
export function setCameraViewport(
  engine: GwenEngine,
  cameraId: EntityId,
  viewportId: string,
): void {
  getCameraStores(engine).viewports.set(cameraId, viewportId);
}

/** Viewport id bound to `cameraId` on `engine`, or `undefined` when none is bound. */
export function getCameraViewport(engine: GwenEngine, cameraId: EntityId): string | undefined {
  return getCameraStores(engine).viewports.get(cameraId);
}

/**
 * Store `path` on `engine` for `cameraId`, by reference.
 * Throws `CameraEmptyPathError` when `path.waypoints` is empty.
 */
export function setCameraPath(engine: GwenEngine, cameraId: EntityId, path: CameraPathData): void {
  if (path.waypoints.length === 0) {
    throw new CameraEmptyPathError();
  }
  getCameraStores(engine).paths.set(cameraId, path);
}

/** Path stored for `cameraId` on `engine`, or `undefined` when none is set. */
export function getCameraPath(engine: GwenEngine, cameraId: EntityId): CameraPathData | undefined {
  return getCameraStores(engine).paths.get(cameraId);
}

/** Drop the path stored for `cameraId` on `engine`. No path is a no-op. */
export function clearCameraPath(engine: GwenEngine, cameraId: EntityId): void {
  getCameraStores(engine).paths.delete(cameraId);
}

/**
 * Add `intensity` trauma (0 or more, the total is capped at 1) to the shake of `cameraId` and
 * store the options. An omitted option keeps the stored value; a camera with no `CameraShake`
 * gets the defaults of its projection first.
 *
 * Throws `CameraInvalidShakeOptionsError` when an argument is out of range, then
 * `CameraNotACameraError` when `cameraId` is not a live camera. Nothing is written in both cases.
 * Two calls inside one open chunk loop read the same trauma: the write is deferred.
 */
export function addCameraShake(
  engine: GwenEngine,
  cameraId: EntityId,
  intensity: number,
  opts?: ShakeOpts,
): void {
  const fields = parseShakeOptions(intensity, opts);
  const camera = engine.getComponent(cameraId, Camera);
  if (camera === undefined) throw new CameraNotACameraError(cameraId, "addCameraShake");
  const stored =
    engine.getComponent(cameraId, CameraShake) ??
    (camera.projectionType === 0 ? SHAKE_DEFAULTS.orthographic : SHAKE_DEFAULTS.perspective);
  engine.addComponent(cameraId, CameraShake, {
    ...stored,
    ...fields,
    trauma: Math.min(1, stored.trauma + intensity),
  });
}

/**
 * Set the trauma of `cameraId` to 0 and keep its options: the offset is gone on the next frame.
 * A live camera with no `CameraShake` is left as it is. Throws `CameraNotACameraError` when
 * `cameraId` is not a live camera.
 */
export function clearCameraShake(engine: GwenEngine, cameraId: EntityId): void {
  if (!engine.hasComponent(cameraId, Camera)) {
    throw new CameraNotACameraError(cameraId, "clearCameraShake");
  }
  if (engine.hasComponent(cameraId, CameraShake)) {
    engine.addComponent(cameraId, CameraShake, { trauma: 0 });
  }
}
