/** @file `setRotation()` of the handle of a perspective camera actor, as a game calls it. */

import type { EntityId } from "#gwen/core";
import type { CameraActor } from "./place.js";

export function turn(
  actor: CameraActor,
  id: EntityId,
  rotX: number,
  rotY: number,
  rotZ: number,
): void {
  const camera = actor._instances.get(id)?.api?.camera;
  if (camera === undefined || !("setRotation" in camera)) throw new Error("no perspective camera");
  camera.setRotation(rotX, rotY, rotZ);
}
