/**
 * @file screenToRay — the ray of the world under a point of the game.
 */

import type { Vec3 } from "@gwenjs/math";
import type { CameraState } from "@gwenjs/schema";
import { cameraAtPoint } from "./camera-at-point.js";
import { readCameraPose } from "./camera-history.js";
import { writeOrtho, writePerspective, writeViewMatrix } from "./write-camera-views.js";
import { useEngine } from "#gwen/core";

// Reused by every call: nothing of them leaves it.
const rect = { x: 0, y: 0, width: 0, height: 0 };
const view = new Float64Array(16);
const lens = new Float64Array(16);

/** One row of the camera axes of `view`: the world axis of `vx` to the right and `vy` up. */
function across(axis: 0 | 4 | 8, vx: number, vy: number): number {
  return vx * (view[axis] ?? 0) + vy * (view[axis + 1] ?? 0);
}

/** @internal The ray under `x`, `y` through `camera`, whose viewport takes `at` in the game. */
export function rayThrough(
  engine: Parameters<typeof readCameraPose>[0],
  camera: CameraState,
  at: Readonly<typeof rect>,
  x: number,
  y: number,
): { origin: Vec3; direction: Vec3 } {
  // The pose it is drawn with, and the matrices `writeCameraViews` builds from it.
  const pose = readCameraPose(engine, camera);
  writeViewMatrix(pose, view);
  const { projection } = camera;
  const perspective = projection.type === "perspective";
  if (perspective) writePerspective(at.width, at.height, projection, lens);
  else writeOrtho(at.width, at.height, pose, projection, lens);
  // From -1 to 1, y up, as the matrices give it. A side of 0 reads its centre.
  const nx = at.width === 0 ? 0 : (2 * (x - at.x)) / at.width - 1;
  const ny = at.height === 0 ? 0 : 1 - (2 * (y - at.y)) / at.height;
  // A zoom of 0 gives no scale, 0 or NaN in the lens: the offset from the camera is then 0.
  const vx = nx / (lens[0] || Infinity);
  const vy = ny / (lens[5] || Infinity);
  const ox = across(0, vx, vy);
  const oy = across(4, vx, vy);
  const oz = across(8, vx, vy);
  const [px, py, pz] = pose;
  // The camera looks along -z of its own axes.
  const bx = view[2] ?? 0;
  const by = view[6] ?? 0;
  const bz = view[10] ?? 0;
  if (!perspective) {
    return {
      origin: { x: px + ox, y: py + oy, z: pz + oz },
      direction: { x: 0 - bx, y: 0 - by, z: 0 - bz },
    };
  }
  const length = Math.hypot(ox - bx, oy - by, oz - bz);
  return {
    origin: { x: px, y: py, z: pz },
    direction: { x: (ox - bx) / length, y: (oy - by) / length, z: (oz - bz) / length },
  };
}

/**
 * The ray of the world under a point of the game, for a perspective or an orthographic camera.
 * It follows the pose the camera is drawn with, as `readCameraPose` gives it. World y goes up the
 * screen with a perspective camera and down it with an orthographic one: not turned, a point of the
 * top half gives `direction.y > 0` in perspective, and `origin.y` under the camera's in orthographic.
 *
 * Outside a render, the camera of a scene answers from its first `onUpdate`: a camera made since
 * the last step counts, and one that is destroyed, asleep or inactive does not. The answer is what
 * the next step draws when nothing moves: no path, no shake, no moving target, no follow with a
 * `lerp` under 1. Between two steps, a picture can still show the camera that left, while the call
 * finds none.
 *
 * @param x - CSS pixels from the left of the game, as `toGamePoint` gives them.
 * @param y - CSS pixels from the top of the game.
 * @param viewportId - The viewport to read, even for a point outside it. Omitted: the viewport
 *   under the point that has an active camera, the one drawn on top if several, else the active
 *   camera of the highest priority.
 * @returns `origin`, on a perspective camera its place and on an orthographic one a point of its
 *   plane, and `direction`, of length 1.
 * @throws {GwenContextError} Outside an engine context.
 * @throws {UnavailableCameraError} No active camera on a registered viewport.
 *
 * @example
 * ```ts
 * const physics = usePhysics3D() // taken at setup
 * // In a callback of your game:
 * const { origin, direction } = screenToRay(x, y)
 * const hit = physics.castRay(origin, direction, 100)
 * ```
 */
export function screenToRay(
  x: number,
  y: number,
  viewportId?: string,
): { origin: Vec3; direction: Vec3 } {
  const engine = useEngine("screenToRay");
  const camera = cameraAtPoint(engine, x, y, viewportId, rect);
  return rayThrough(engine, camera, rect, x, y);
}
