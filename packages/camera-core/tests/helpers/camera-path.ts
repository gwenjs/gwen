/** @file A path played on a camera of `camera-harness.ts`, and what the camera holds. */

import type { EntityId, GwenEngine } from "#gwen/core";
import { Camera, CameraPath } from "../../src/components.js";
import { setCameraPath } from "../../src/engine-verbs.js";
import type { CameraPathData, CameraWaypoint, PathOpts } from "../../src/types.js";

/** An exact binary step: a segment of `4 * STEP` is at a quarter after one. */
export const STEP = 1 / 64;

/** A waypoint at `x`, four steps long unless said. */
export function to(x: number, fields: Partial<CameraWaypoint> = {}): CameraWaypoint {
  return { position: { x, y: 0, z: 0 }, duration: 4 * STEP, ...fields };
}

/** Starts `data` on the camera from its first waypoint, as a camera plugin does. */
export function start(engine: GwenEngine, id: EntityId, data: CameraPathData): void {
  setCameraPath(engine, id, data);
  engine.addComponent(id, CameraPath, { index: 0, progress: 0 });
}

export function play(
  engine: GwenEngine,
  id: EntityId,
  waypoints: CameraWaypoint[],
  opts: PathOpts = {},
): CameraPathData {
  const data: CameraPathData = { waypoints, opts, elapsed: 0 };
  start(engine, id, data);
  return data;
}

export function cameraOf(engine: GwenEngine, id: EntityId) {
  const camera = engine.getComponent(id, Camera);
  if (camera === undefined) throw new Error("no camera");
  return camera;
}

export async function steps(engine: GwenEngine, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) await engine.advance(STEP);
}
