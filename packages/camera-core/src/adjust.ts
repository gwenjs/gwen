/**
 * @file The adjusters of the cameras: a package writes a camera once it has its place. Only
 * `addCameraAdjuster` reaches this file and its registry, so a game that adds none ships neither.
 */

import { createEngineLocal } from "#gwen/core";
import { getCurrentScope } from "@gwenjs/kit";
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
  const written = new Float64Array(6);

  // A failed adjuster stores nothing: the next one, and the camera, start from `pose`. No function
  // of ours takes a number here: V8 boxes it once a second engine has its own `run`.
  const run = (adjust: CameraAdjuster): void => {
    camera.x = pose[0] ?? 0;
    camera.y = pose[1] ?? 0;
    camera.z = pose[2] ?? 0;
    camera.rotX = pose[3] ?? 0;
    camera.rotY = pose[4] ?? 0;
    camera.rotZ = pose[5] ?? 0;
    adjust(camera);
    written[0] = camera.x;
    written[1] = camera.y;
    written[2] = camera.z;
    written[3] = camera.rotX;
    written[4] = camera.rotY;
    written[5] = camera.rotZ;
    for (let at = 0; at < 6; at += 1) {
      const value = written[at] ?? 0;
      // Refused if written over `pose`, and no renderer or 32-bit float can hold it.
      if (!Number.isFinite(Math.fround(value)) && !Object.is(value, pose[at])) {
        throw new GwenError(
          CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
          "A camera adjuster wrote a value that is not finite.",
        );
      }
    }
    pose.set(written);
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
