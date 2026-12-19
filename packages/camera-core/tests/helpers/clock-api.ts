// packages/camera-core/tests/helpers/clock-api.ts
/**
 * @file The clock verbs of the package entry, read through the namespace: a build that does not
 * export one yet answers with a plain string, so a test fails on its assertion and not on a
 * `TypeError`.
 */

import type { EntityId, GwenPluginEngine } from "@gwenjs/schema";
import * as api from "../../src/index.js";

/** `getCameraClock`, or the name of the export that is missing. */
export function readClock(
  engine: GwenPluginEngine,
  cameraId: EntityId,
): ReturnType<typeof api.getCameraClock> | "getCameraClock is not exported" {
  return typeof api.getCameraClock === "function"
    ? api.getCameraClock(engine, cameraId)
    : "getCameraClock is not exported";
}

/** `setCameraClock`, or a failure that names the export that is missing. */
export function writeClock(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  clock: Parameters<typeof api.setCameraClock>[2],
): void {
  if (typeof api.setCameraClock !== "function") {
    throw new Error("setCameraClock is not exported");
  }
  api.setCameraClock(engine, cameraId, clock);
}

/** The ids of `getRealClockCameras`, or the name of the export that is missing. */
export function realClockIds(
  engine: GwenPluginEngine,
): EntityId[] | "getRealClockCameras is not exported" {
  return typeof api.getRealClockCameras === "function"
    ? [...api.getRealClockCameras(engine)]
    : "getRealClockCameras is not exported";
}
