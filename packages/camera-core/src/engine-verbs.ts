/**
 * Public per-engine camera verbs.
 * The viewport and path verbs read or write the stores from `getCameraStores`; `CameraSystem` and
 * `useCamera` use those same stores. The two shake verbs write the `CameraShake` component and the
 * three follow verbs write the `FollowTarget` component. The shake verbs and the follow writers
 * count what an open chunk loop holds back (`getComponentAfterPendingOps`, and
 * `isAliveAfterPendingOps` for a follow target).
 */

import { getComponentAfterPendingOps, isAliveAfterPendingOps } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import {
  createEntityId,
  unpackEntityId,
  type EntityId,
  type TransformSample2D,
  type TransformSample3D,
} from "@gwenjs/schema";
import { getCameraStores } from "./camera-stores.js";
import { assertCameraClock, setShakeClock } from "./clock.js";
import { Camera, CameraPath, CameraShake, FollowTarget } from "./components.js";
import {
  CameraEmptyPathError,
  CameraFollowTargetDeadError,
  CameraFollowTargetDormantError,
  CameraFollowTargetNoTransformError,
  CameraNotACameraError,
} from "./errors.js";
import {
  EMPTY_REFERENCE,
  offsetSpaceName,
  parseFollowOptions,
  readsTransform3D,
  sourceName,
} from "./follow.js";
import { parseShakeOptions, SHAKE_DEFAULTS } from "./shake.js";
import { CameraTargetStatus, getCameraTargetReader } from "./target-reader.js";
import type { CameraFollowInfo, CameraPathData, FollowOpts, ShakeOpts } from "./types.js";

// Written by the priming read of `setCameraFollow` and never read back: a read allocates nothing.
const pose2D: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
const pose3D: TransformSample3D = {
  x: 0,
  y: 0,
  z: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 1,
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
};

/** Bind `cameraId` to `viewportId` on `engine`. Does not check that the viewport exists. */
export function setCameraViewport(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  viewportId: string,
): void {
  getCameraStores(engine).viewports.set(cameraId, viewportId);
}

/** Viewport id bound to `cameraId` on `engine`, or `undefined` when none is bound. */
export function getCameraViewport(
  engine: GwenPluginEngine,
  cameraId: EntityId,
): string | undefined {
  return getCameraStores(engine).viewports.get(cameraId);
}

/**
 * Store `path` on `engine` for `cameraId`, by reference.
 * Throws `CameraEmptyPathError` when `path.waypoints` is empty.
 */
export function setCameraPath(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  path: CameraPathData,
): void {
  if (path.waypoints.length === 0) {
    throw new CameraEmptyPathError();
  }
  const { paths, runs } = getCameraStores(engine);
  paths.set(cameraId, path);
  runs.delete(cameraId); // the same object set again is a new path
}

/** Path stored for `cameraId` on `engine`, or `undefined` when none is set. */
export function getCameraPath(
  engine: GwenPluginEngine,
  cameraId: EntityId,
): CameraPathData | undefined {
  return getCameraStores(engine).paths.get(cameraId);
}

/** Drop the path stored for `cameraId` on `engine`. No path is a no-op. */
export function clearCameraPath(engine: GwenPluginEngine, cameraId: EntityId): void {
  const { paths, runs } = getCameraStores(engine);
  paths.delete(cameraId);
  runs.delete(cameraId);
}

/**
 * Add `intensity` trauma (0 or more, the total is capped at 1) to the shake of `cameraId` and
 * store the options. An omitted option keeps the stored value; a camera with no `CameraShake`
 * gets the defaults of its projection first.
 *
 * Throws `CameraInvalidShakeOptionsError` when an argument is out of range, then
 * `CameraNotACameraError` when `cameraId` is not a live camera. Nothing is written in both cases.
 * In dev, a `clock` that is not `"sim"` or `"real"` throws `CAMERA:INVALID_CLOCK`, and `"real"` in
 * a build without the real clock throws `CAMERA:FEATURE_DISABLED`. Both come after
 * `CameraNotACameraError` and before any write; a production build never throws for `clock`.
 * Inside an open chunk loop, a camera made there is accepted and a camera removed there is
 * refused. Two calls add up, as out of a loop.
 */
export function addCameraShake(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  intensity: number,
  opts?: ShakeOpts,
): void {
  const fields = parseShakeOptions(intensity, opts);
  const camera = getComponentAfterPendingOps(engine, cameraId, Camera);
  if (camera === undefined) throw new CameraNotACameraError(cameraId, "addCameraShake");
  // Dev always checks the value; the real clock itself exists only behind its flag (the read is
  // spelled out so a build with the flag off drops the calls).
  const realClock = __GWEN_DEV__
    ? true
    : typeof __GWEN_CAMERA_REAL_CLOCK__ !== "undefined"
      ? __GWEN_CAMERA_REAL_CLOCK__
      : true;
  if (realClock) assertCameraClock(opts?.clock, "addCameraShake");
  const stored =
    getComponentAfterPendingOps(engine, cameraId, CameraShake) ??
    (camera.projectionType === 0 ? SHAKE_DEFAULTS.orthographic : SHAKE_DEFAULTS.perspective);
  engine.addComponent(cameraId, CameraShake, {
    ...stored,
    ...fields,
    trauma: Math.min(1, stored.trauma + intensity),
  });
  if (realClock) setShakeClock(engine, cameraId, opts?.clock);
}

/**
 * Set the trauma of `cameraId` to 0 and keep its options: the offset is gone on the next frame.
 * A live camera with no `CameraShake` is left as it is. Throws `CameraNotACameraError` when
 * `cameraId` is not a live camera.
 */
export function clearCameraShake(engine: GwenPluginEngine, cameraId: EntityId): void {
  if (getComponentAfterPendingOps(engine, cameraId, Camera) === undefined) {
    throw new CameraNotACameraError(cameraId, "clearCameraShake");
  }
  if (getComponentAfterPendingOps(engine, cameraId, CameraShake) !== undefined) {
    engine.addComponent(cameraId, CameraShake, { trauma: 0 });
  }
}

/** What a read of the target says now, through the reader `CameraSystem` shares. */
function readTarget(
  engine: GwenPluginEngine,
  targetId: EntityId,
  reads3D: boolean,
): CameraTargetStatus {
  const { index, generation } = unpackEntityId(targetId);
  const reader = getCameraTargetReader(engine);
  return reads3D
    ? reader.read3D(index, generation, pose3D)
    : reader.read2D(index, generation, pose2D);
}

/**
 * Whether `targetId` has the wanted transform. `has` ignores dormancy
 * (docs/essentials/engine.md:308, :337): a released pooled target keeps its answer.
 */
function hasTransform(engine: GwenPluginEngine, targetId: EntityId, reads3D: boolean): boolean {
  return reads3D
    ? engine.inject("transform:3d").has(targetId)
    : engine.inject("transform:2d").has(targetId);
}

/**
 * Make `cameraId` follow the transform of `targetId` from the next frame: 2D for an orthographic
 * camera, 3D for a perspective one, or the `source` option. The call replaces the whole follow:
 * an omitted option takes its default (`lerp` 0.1, `offset` 0, `offsetSpace` `"world"`). It also
 * removes the stored path and the `CameraPath` component of the camera, whose `onComplete` and
 * `onWaypoint` never fire.
 *
 * It reads the target once, so the camera tracks it from the first frame. Throws, in this order,
 * `CameraInvalidFollowOptionsError` for an option out of range or an `offsetSpace` that is not
 * `"world"` or `"heading"`, `CameraNotACameraError` when `cameraId` is not a live camera,
 * `CameraFollowTargetDeadError` when the target is destroyed or its slot was reused,
 * `CameraFollowTargetNoTransformError` when it has no transform of the wanted kind, and
 * `CameraFollowTargetDormantError` when it is a pooled actor that its pool released. The pool
 * releases at the end of the frame, so a follow asked in the frame of the `release()` is accepted.
 * Nothing is written when it throws. An XR camera reads no transform: the follow is written when
 * the target is alive, and the frame leaves the camera alone.
 *
 * Inside an open chunk loop, what the loop holds back counts for the target too. A target made
 * there is accepted, and one destroyed there throws `CameraFollowTargetDeadError`. The transform
 * of a target made there is not checked: its actor factory runs when the loop closes, and
 * `CameraSystem` then reports one with none (`camera:follow-lost`, `no-transform`). A pooled slot
 * that `acquire()` takes back there still reads dormant until the loop closes.
 */
export function setCameraFollow(
  engine: GwenPluginEngine,
  cameraId: EntityId,
  targetId: EntityId,
  opts?: FollowOpts,
): void {
  const fields = parseFollowOptions(opts);
  const camera = getComponentAfterPendingOps(engine, cameraId, Camera);
  if (camera === undefined) throw new CameraNotACameraError(cameraId, "setCameraFollow");
  // The reader does not see a destroy that waits: ask here, for every camera.
  if (!isAliveAfterPendingOps(engine, targetId)) {
    throw new CameraFollowTargetDeadError(cameraId, targetId);
  }
  if (camera.projectionType !== 2) {
    const reads3D = readsTransform3D(fields.source, camera.projectionType);
    const status = readTarget(engine, targetId, reads3D);
    // The reader says Dormant before NoTransform; the verb names the missing transform first.
    const dormant = status === CameraTargetStatus.Dormant;
    if (
      status === CameraTargetStatus.NoTransform ||
      (dormant && !hasTransform(engine, targetId, reads3D))
    ) {
      throw new CameraFollowTargetNoTransformError(cameraId, targetId, reads3D ? "3d" : "2d");
    }
    if (dormant) throw new CameraFollowTargetDormantError(cameraId, targetId);
  }
  engine.addComponent(cameraId, FollowTarget, {
    entityId: unpackEntityId(targetId),
    lerp: fields.lerp,
    offsetX: fields.offsetX,
    offsetY: fields.offsetY,
    offsetZ: fields.offsetZ,
    source: fields.source,
    offsetSpace: fields.offsetSpace,
  });
  clearCameraPath(engine, cameraId);
  engine.removeComponent(cameraId, CameraPath);
}

/**
 * Stop the follow of `cameraId`: the camera stays where it is. A live camera with no follow is
 * left as it is. Throws `CameraNotACameraError` when `cameraId` is not a live camera.
 */
export function clearCameraFollow(engine: GwenPluginEngine, cameraId: EntityId): void {
  if (getComponentAfterPendingOps(engine, cameraId, Camera) === undefined) {
    throw new CameraNotACameraError(cameraId, "clearCameraFollow");
  }
  engine.removeComponent(cameraId, FollowTarget);
}

/**
 * The follow `cameraId` reads, with `source` resolved to `"2d"` or `"3d"` and `offsetSpace` to
 * `"world"` or `"heading"`. An XR camera reports the rule of its `source` option (2D when omitted)
 * although the frame reads nothing. `undefined` for an id that is not a live camera, a camera with
 * no follow, and a `FollowTarget` added with no `entityId` (the empty reference follows nothing).
 * `lerp` and `offset` are 32-bit floats.
 */
export function getCameraFollow(
  engine: GwenPluginEngine,
  cameraId: EntityId,
): CameraFollowInfo | undefined {
  const camera = engine.getComponent(cameraId, Camera);
  if (camera === undefined) return undefined;
  const follow = engine.getComponent(cameraId, FollowTarget);
  if (follow === undefined) return undefined;
  const { index, generation } = follow.entityId;
  if (index === EMPTY_REFERENCE && generation === EMPTY_REFERENCE) return undefined;
  return {
    targetId: createEntityId(index, generation),
    lerp: follow.lerp,
    offset: { x: follow.offsetX, y: follow.offsetY, z: follow.offsetZ },
    source: sourceName(follow.source, camera.projectionType),
    offsetSpace: offsetSpaceName(follow.offsetSpace),
  };
}
