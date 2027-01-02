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
import type { CameraState } from "@gwenjs/renderer-core";
import { getCameraStores, type KeptCamera } from "./camera-stores.js";
import { composeShakeRotation, rotateShakeOffset } from "./shake-rotation.js";
import type { CameraWaypoint } from "./types.js";

/**
 * The camera that an adjuster writes. One object for each engine, used again for each camera:
 * copy what you keep.
 */
export interface AdjustedCamera {
  readonly cameraId: EntityId;
  readonly viewportId: string;
  /**
   * The waypoint that gave the camera its place in this pass: the object of its path, also in the
   * step that ends it. `undefined` with no path, with a follow, in a step with no time for the
   * camera and in every picture.
   */
  readonly waypoint: CameraWaypoint | undefined;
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
  const camera: { -readonly [Field in keyof AdjustedCamera]: AdjustedCamera[Field] } = {
    cameraId: createEntityId(0, 0),
    viewportId: "",
    waypoint: undefined,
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

  // The place of the last camera before its adjusters: a picture starts from it again.
  const origin = new Float64Array(3);
  // The pose and the shake of a camera that a picture shows again.
  const again = new Float64Array(6);
  const turned = new Float64Array(3);
  const adjust = (
    cameraId: EntityId,
    viewportId: string,
    values: Float64Array,
    waypoint: CameraWaypoint | undefined,
  ): void => {
    camera.cameraId = cameraId;
    camera.viewportId = viewportId;
    camera.waypoint = waypoint;
    origin[0] = values[0] ?? 0;
    origin[1] = values[1] ?? 0;
    origin[2] = values[2] ?? 0;
    pose = values;
    registry.invokeEach(engine.errors, CoreErrorCodes.PLUGIN_RUNTIME_ERROR, run);
  };

  const stores = getCameraStores(engine);
  stores.adjust = adjust;
  stores.pictureAdjust = {
    keep(kept = { adjustedState: undefined, values: new Float64Array(8) }, state, shake) {
      kept.adjustedState = registry.size > 0 ? state : undefined;
      kept.values.set(origin);
      kept.values.set(shake, 3);
      return kept;
    },
    repeat(kept, cameraId, state, cameras, { index, generation }) {
      if (kept === undefined || kept.adjustedState !== state || registry.size === 0) return;
      let at = cameras.locate(index, generation);
      if (at < 0) return;
      let { rotX, rotY, rotZ } = cameras.columns;
      for (let axis = 0; axis < 3; axis += 1) again[axis] = kept.values[axis] ?? 0;
      again[3] = rotX[at] ?? 0;
      again[4] = rotY[at] ?? 0;
      again[5] = rotZ[at] ?? 0;
      adjust(cameraId, state.viewportId, again, undefined);
      at = cameras.locate(index, generation); // an adjuster can `locate`, which detaches the columns
      if (at >= 0) {
        ({ rotX, rotY, rotZ } = cameras.columns);
        rotX[at] = again[3] ?? 0;
        rotY[at] = again[4] ?? 0;
        rotZ[at] = again[5] ?? 0;
      }
      putShake(state, again, kept, turned);
    },
  };
  return registry;
});

/** Writes `state` from `pose`, with the shake of `kept` on it, as `CameraSystem` does in a step. */
function putShake(
  state: CameraState,
  pose: Float64Array,
  { values }: KeptCamera,
  out: Float64Array,
): void {
  let x = pose[0] ?? 0;
  let y = pose[1] ?? 0;
  let z = pose[2] ?? 0;
  // As `Camera` keeps them: 32-bit floats.
  let rotX = Math.fround(pose[3] ?? 0);
  let rotY = Math.fround(pose[4] ?? 0);
  let rotZ = Math.fround(pose[5] ?? 0);
  const dx = values[3] ?? 0;
  const dy = values[4] ?? 0;
  const pitch = values[5] ?? 0;
  const yaw = values[6] ?? 0;
  const roll = values[7] ?? 0;
  if (dx !== 0 || dy !== 0) {
    // Orthographic amounts are screen pixels.
    const zoom = state.projection.type === "orthographic" ? state.projection.zoom : 1;
    const scale = Number.isFinite(zoom) && zoom > 0 ? 1 / zoom : 0;
    rotateShakeOffset(out, rotX, rotY, rotZ, dx * scale, dy * scale);
    x += out[0] ?? 0;
    y += out[1] ?? 0;
    z += out[2] ?? 0;
  }
  if (pitch !== 0 || yaw !== 0 || roll !== 0) {
    composeShakeRotation(out, rotX, rotY, rotZ, pitch, yaw, roll);
    rotX = out[0] ?? 0;
    rotY = out[1] ?? 0;
    rotZ = out[2] ?? 0;
  }
  const { position, rotation } = state.worldTransform;
  position.x = x;
  position.y = y;
  position.z = z;
  rotation.x = rotX;
  rotation.y = rotY;
  rotation.z = rotZ;
}

/**
 * Add a function that writes each camera of `engine` once it has its place: after the follow or
 * the path and the bounds, before the shake. It runs in a step, in a picture that pushes a camera,
 * and in a picture that shows a camera another one hid, not for an XR or inactive one. Adjusters
 * run in the order they were added, and each one reads what the one before wrote. It also runs once
 * per read of the game while a camera waits for its first pass: such a read keeps nothing.
 *
 * A picture that shows a hidden camera starts from the place that camera had before the adjusters
 * at the last step, and from its `Camera.rotX/Y/Z`. The shake of that step goes on what you write.
 *
 * One that throws, or writes a value that is not finite, is reported once on `engine.errors`
 * (`CORE:PLUGIN_RUNTIME_ERROR`, target `owner`) and removed. None of its writes is kept.
 *
 * @param engine - The engine of the cameras.
 * @param owner - The name of the package or plugin, reported in an error.
 * @param adjust - Called for each camera that a pass pushes, or that a picture shows again.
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
