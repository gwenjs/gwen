/**
 * @file screenToWorld — the world point under a point of the game, on an orthographic camera.
 */

import type { Vec3 } from "@gwenjs/math";
import { cameraAtPoint } from "./camera-at-point.js";
import { ScreenToWorldPerspectiveError } from "./errors.js";
import { rayThrough } from "./screen-to-ray.js";
import { useEngine } from "#gwen/core";

// Reused by every call: it does not leave it.
const rect = { x: 0, y: 0, width: 0, height: 0 };

/**
 * The world point under a point of the game, on an orthographic camera. It follows the pose the
 * camera is drawn with, its turn about z included, and `z` is then the z of the camera. On a
 * camera turned about x or y, the point is on the plane of the camera: use {@link screenToRay}.
 * World y goes down the screen. At a zoom of 0 it is the place of the camera.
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
 * @returns The world point, on the plane of the camera.
 * @throws {GwenContextError} Outside an engine context.
 * @throws {UnavailableCameraError} No active camera on a registered viewport.
 * @throws {ScreenToWorldPerspectiveError} The camera is a perspective one: use
 *   {@link screenToRay}.
 *
 * @example
 * ```ts
 * // In a callback of your game:
 * const { x: worldX, y: worldY } = screenToWorld(x, y)
 * ```
 */
export function screenToWorld(x: number, y: number, viewportId?: string): Vec3 {
  const engine = useEngine("screenToWorld");
  const camera = cameraAtPoint(engine, x, y, viewportId, rect);
  const { type } = camera.projection;
  if (type !== "orthographic") throw new ScreenToWorldPerspectiveError(type);
  return rayThrough(engine, camera, rect, x, y).origin;
}
