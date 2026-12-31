/**
 * @file The clock a camera runs on.
 *
 * `"sim"` (default): follow, path and shake advance with the simulation `dt`. They stop while the
 * simulation is held (modal overlay, `engine.time.holdSimulation`, hidden tab) and at
 * `timeScale` 0, and slow down with `timeScale`.
 * `"real"`: they advance with `engine.time.realDeltaTime`: no hold, no `timeScale`.
 *
 * The real clock is the build feature `cameraRealClock`, owned by the camera-core module. The
 * cameras and the shakes on real time are two per-engine sets of the camera stores, not component
 * columns: a game that never asks for the real clock ships none of this file and a frame reads
 * nothing.
 */

import { getComponentAfterPendingOps } from "#gwen/core";
import { featureDisabled, getCurrentScope } from "@gwenjs/kit";
import type { EntityId, GwenPluginEngine } from "@gwenjs/schema";
import { Camera } from "./components.js";
import { getCameraStores } from "./camera-stores.js";
import { CameraInvalidClockError, CameraNotACameraError } from "./errors.js";

declare global {
  /** The build has the real camera clock. Undefined when no build defines it: on. */
  var __GWEN_CAMERA_REAL_CLOCK__: boolean | undefined;
}

/** The clock of a camera or of one shake. */
export type CameraClock = "sim" | "real";

/** The build has the real camera clock. An unset define counts as on. Read at each call. */
function realClockOn(): boolean {
  return typeof __GWEN_CAMERA_REAL_CLOCK__ !== "undefined" ? __GWEN_CAMERA_REAL_CLOCK__ : true;
}

/**
 * For a camera composable or a verb, before it writes anything: a refused `clock` leaves nothing
 * behind. Dev: a `clock` that is not `"sim"`, `"real"` or omitted throws `CAMERA:INVALID_CLOCK`,
 * and `"real"` in a build without the real clock throws `CAMERA:FEATURE_DISABLED`. A production
 * build never throws: such a `clock` reads `"sim"`.
 *
 * @param clock - The value to check.
 * @param composable - The caller, named in the error.
 * @throws {GwenError} `CAMERA:INVALID_CLOCK` or `CAMERA:FEATURE_DISABLED`, dev only.
 */
export function assertCameraClock(clock: unknown, composable: string): void {
  if (__GWEN_DEV__) {
    if (clock === undefined) return;
    if (clock !== "sim" && clock !== "real") throw new CameraInvalidClockError(clock, composable);
    if (clock === "real" && !realClockOn()) {
      throw featureDisabled("CAMERA", "cameraRealClock", 'clock: "real"');
    }
  }
}

/**
 * Give a new camera its clock: `clock`, or the clock of the scope that is current (`"real"` inside
 * a scene that runs on the real clock: a modal overlay, and what sits on it). Called once by every
 * camera composable. The value is checked first by {@link assertCameraClock}.
 *
 * @param engine - The engine of the camera.
 * @param cameraId - The camera that was just made.
 * @param clock - The `clock` option. Omitted: the clock of the current scope.
 * @param composable - The caller, named in an error.
 */
export function initCameraClock(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  clock: CameraClock | undefined,
  composable: string,
): void {
  assertCameraClock(clock, composable);
  if (!realClockOn()) return;
  const chosen = clock ?? (getCurrentScope()?.realTime === true ? "real" : "sim");
  if (chosen === "real") getCameraStores(engine).realCameras.add(cameraId);
}

/**
 * Set the clock of `cameraId`.
 *
 * @throws {CameraNotACameraError} When `cameraId` is not a live camera.
 * @throws {GwenError} `CAMERA:INVALID_CLOCK` or `CAMERA:FEATURE_DISABLED`, dev only.
 */
export function setCameraClock(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  clock: CameraClock,
): void {
  if (getComponentAfterPendingOps(engine, cameraId, Camera) === undefined) {
    throw new CameraNotACameraError(cameraId, "setCameraClock");
  }
  assertCameraClock(clock, "setCameraClock");
  if (!realClockOn()) return;
  const { realCameras } = getCameraStores(engine);
  if (clock === "real") realCameras.add(cameraId);
  else realCameras.delete(cameraId);
}

/** The clock of `cameraId`, or `undefined` when it is not a live camera. */
export function getCameraClock(
  engine: GwenPluginEngine,
  cameraId: EntityId,
): CameraClock | undefined {
  if (!engine.hasComponent(cameraId, Camera)) return undefined;
  return realClockOn() && getCameraStores(engine).realCameras.has(cameraId) ? "real" : "sim";
}

/**
 * The cameras on real time, live: take it once, read it each frame
 * (`set.size > 0 && set.has(id)`). For a plugin that moves cameras itself.
 */
export function getRealClockCameras(engine: GwenPluginEngine): ReadonlySet<EntityId> {
  return getCameraStores(engine).realCameras;
}

/** @internal The `clock` option of one `addCameraShake` call. Omitted: the stored choice stays. */
export function setShakeClock(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  clock: CameraClock | undefined,
): void {
  if (clock === undefined || !realClockOn()) return;
  const { realShakes } = getCameraStores(engine);
  if (clock === "real") realShakes.add(cameraId);
  else realShakes.delete(cameraId);
}
