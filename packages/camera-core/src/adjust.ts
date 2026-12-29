/**
 * @file The adjusters of the cameras: a package writes a camera once it has its place. Only
 * `addCameraAdjuster` reaches this file and its registry, so a game that adds none ships neither.
 */

import { createEngineLocal } from "#gwen/core";
import { getCurrentScope, uncheckedAt } from "@gwenjs/kit";
import { createExtensionRegistry } from "@gwenjs/kit/plugin";
import {
  CoreErrorCodes,
  createEntityId,
  GwenError,
  type EntityId,
  type GwenPluginEngine,
} from "@gwenjs/schema";
import { getCameraStores } from "./camera-stores.js";

/**
 * The camera that an adjuster writes. One object for each engine, used again for each camera:
 * copy what you keep.
 */
export interface AdjustedCamera {
  readonly cameraId: EntityId;
  readonly viewportId: string;
  /**
   * The place, for this pass only: it goes to the renderer, with the shake on it, never to
   * `Camera.x/y/z`. The follow does not start from it and the bounds do not limit it again.
   */
  x: number;
  y: number;
  z: number;
  /**
   * The rotation in radians, kept in `Camera.rotX/Y/Z` without the shake. Write it absolute:
   * `rotY += 0.1` adds up at each pass.
   */
  rotX: number;
  rotY: number;
  rotZ: number;
}

/** A function that writes a camera once it has its place. See {@link addCameraAdjuster}. */
export type CameraAdjuster = (camera: AdjustedCamera) => void;

/** `value` was written over `was`, and neither a renderer nor a 32-bit float can hold it. */
function broken(value: number, was: number): boolean {
  return !Number.isFinite(Math.fround(value)) && !Object.is(value, was);
}

const registries = createEngineLocal((engine) => {
  const registry = createExtensionRegistry<CameraAdjuster>({ name: "camera-adjuster" });
  const camera = {
    cameraId: createEntityId(0, 0),
    viewportId: "",
    x: 0,
    y: 0,
    z: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
  };
  // `x, y, z, rotX, rotY, rotZ` of the camera of the pass, as the last adjuster that ran left it.
  let pose: Float64Array;

  // A failed adjuster stores nothing: the next one, and the camera, start from `pose`.
  const run = (adjust: CameraAdjuster): void => {
    camera.x = uncheckedAt(pose, 0);
    camera.y = uncheckedAt(pose, 1);
    camera.z = uncheckedAt(pose, 2);
    camera.rotX = uncheckedAt(pose, 3);
    camera.rotY = uncheckedAt(pose, 4);
    camera.rotZ = uncheckedAt(pose, 5);
    adjust(camera);
    if (
      broken(camera.x, uncheckedAt(pose, 0)) ||
      broken(camera.y, uncheckedAt(pose, 1)) ||
      broken(camera.z, uncheckedAt(pose, 2)) ||
      broken(camera.rotX, uncheckedAt(pose, 3)) ||
      broken(camera.rotY, uncheckedAt(pose, 4)) ||
      broken(camera.rotZ, uncheckedAt(pose, 5))
    ) {
      throw new GwenError(
        CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
        "A camera adjuster wrote a value that is not finite.",
      );
    }
    pose[0] = camera.x;
    pose[1] = camera.y;
    pose[2] = camera.z;
    pose[3] = camera.rotX;
    pose[4] = camera.rotY;
    pose[5] = camera.rotZ;
  };

  getCameraStores(engine).adjust = (cameraId, viewportId, values) => {
    camera.cameraId = cameraId;
    camera.viewportId = viewportId;
    pose = values;
    registry.invokeEach(engine.errors, CoreErrorCodes.PLUGIN_RUNTIME_ERROR, run);
  };
  return registry;
});

/**
 * Add a function that writes each camera of `engine` once it has its place: after the follow or
 * the path and the bounds, before the shake. It runs in a step and in a picture that pushes a
 * camera, not for an XR or inactive one. Adjusters run in the order they were added, and each one
 * reads what the one before wrote.
 *
 * One that throws, or writes a value that is not finite, is reported once on `engine.errors`
 * (`CORE:PLUGIN_RUNTIME_ERROR`, target `owner`) and removed. None of its writes is kept.
 *
 * @param engine - The engine of the cameras.
 * @param owner - The name of the package or plugin, reported in an error.
 * @param adjust - Called for each camera that a pass pushes.
 * @returns Removes the adjuster, once. Added while a scope is current (the `setup` of a plugin, a
 *   system), it also goes away with that scope. After an `await` in `setup` no scope is current:
 *   keep this function and call it in `teardown`.
 */
export function addCameraAdjuster(
  engine: GwenPluginEngine,
  owner: string,
  adjust: CameraAdjuster,
): () => void {
  const remove = registries.get(engine).register(owner, adjust);
  getCurrentScope()?.onCleanup(remove);
  return remove;
}
