// packages/camera-core/src/camera-system.ts
/**
 * @file CameraSystem — single orchestrator for all camera entities.
 *
 * Pipeline per pass (onAfterUpdate):
 *   1. clearFrame() on CameraManager so stale states don't persist
 *   2. For each active camera row of a `useQuery([Camera])` chunk loop (one pass, in place):
 *      a. Apply FollowTarget (time-based lerp toward the transform of the target, plus its offset,
 *         turned with the heading of the target when `offsetSpace` is 1)  — or —
 *         Advance CameraPath (ease the place, rotation, zoom or fov toward its waypoint)
 *      b. Clamp to CameraBounds: the view of an orthographic camera, or its place
 *         then the adjusters of `addCameraAdjuster`: they write rotX/Y/Z, never Camera.x/y/z
 *      c. Apply CameraShake offset and rotation (does NOT write Camera.x/y/z or rotX/Y/Z)
 *      d. Push CameraState to CameraManager
 *   Time: one `dt` per camera for follow, path and shake. It is the simulation `dt` of the phase
 *   (0 while the simulation is held or at `timeScale` 0), or `engine.time.realDeltaTime` for a
 *   camera on the real clock (`clock.ts`). The shake noise is indexed on the accumulated time of that
 *   clock, so a stopped clock freezes it.
 *   3. Call the paths that reached a waypoint, emit camera:* hooks, then camera:follow-lost
 *      for every follow that lost its target in this pass
 */

import {
  defineSystem,
  onAfterUpdate,
  useComponentLookup,
  useQuery,
  type DiscoverablePlugin,
} from "#gwen/system";
import { useEngine, useHook, onCleanup, emit } from "#gwen/core";
import {
  createEntityId,
  entityGeneration,
  entityIndex,
  type EntityId,
  type TransformSample2D,
  type TransformSample3D,
} from "@gwenjs/schema";
import { useCameraManager, useViewportManager } from "@gwenjs/renderer-core";
import { setCameraPass } from "@gwenjs/renderer-core/internal";
import type { CameraState } from "@gwenjs/renderer-core";
import type { CameraWaypoint } from "./types.js";
import { Camera, FollowTarget, CameraBounds, CameraShake, CameraPath } from "./components.js";
import { createPathCalls, pathRun, writeSegment, PROGRESS, STEP_VALUES } from "./camera-path.js";
import { getCameraStores } from "./camera-stores.js";
import { useCameraPicture } from "./camera-picture.js";
import { uncheckedAt } from "@gwenjs/kit";
import { CameraFollowTargetNoTransformError } from "./errors.js";
import { EMPTY_REFERENCE, readsTransform3D } from "./follow.js";
import { headingOffset2D, headingOffset3D } from "./follow-heading.js";
import { getCameraTargetReader, CameraTargetStatus } from "./target-reader.js";
import { composeShakeRotation, rotateShakeOffset } from "./shake-rotation.js";
import { holdAxis, viewSize } from "./view-bounds.js";

/** The game has scenes: a destroyed camera leaves the side stores. Undefined (tests, Node) counts as on. */
const SCENES = typeof __GWEN_SCENES__ !== "undefined" ? __GWEN_SCENES__ : true;

/** The build has the real camera clock: the cameras and shakes on real time, and their cleanup. */
const REAL_CLOCK =
  typeof __GWEN_CAMERA_REAL_CLOCK__ !== "undefined" ? __GWEN_CAMERA_REAL_CLOCK__ : true;

/**
 * The codes of the warnings of this system. They are not on `CameraErrorCodes`: their rows of
 * `errors.table.json` have `constant: false`, so the codes stay out of that object, which a
 * production build keeps whole. Only the dev branches that log the warnings read them.
 */
const CameraSystemErrorCodes = {
  NO_ACTIVE_CAMERA: "CAMERA:NO_ACTIVE_CAMERA",
  BOUNDS_NO_VIEW_SIZE: "CAMERA:BOUNDS_NO_VIEW_SIZE",
} as const;

/** A trauma at or below this is spent: 1e-5 of the peak offset squared is far under a pixel. */
const TRAUMA_FLOOR = 1e-5;

// Noise function for shake offset — simple deterministic pseudo-random based on trauma
function shakeOffset(trauma: number, seed: number): number {
  return Math.sin(seed * 127.1 + trauma * 311.7) * trauma * trauma;
}

/** The share of the distance a follow covers in `dt` seconds: `lerp` per 1/60 s, `lerp` clamped to [0, 1]. */
function followShare(lerp: number, dt: number): number {
  const kept = 1 - (lerp > 1 ? 1 : lerp > 0 ? lerp : 0);
  return 1 - kept ** (dt > 0 ? dt * 60 : 0);
}

/** The target a camera lost, and what the frame already told about it. */
interface FollowLoss {
  index: number;
  generation: number;
  /** Frame of the last pass that found this camera following: a record that is not renewed is dropped. */
  frame: number;
}

/** The payload of `camera:follow-lost`. */
interface FollowLostEvent {
  cameraId: EntityId;
  targetId: EntityId;
  reason: "destroyed" | "no-transform" | "dormant";
}

/** The `camera:follow-lost` reason of a status that lost the target. */
function lostReason(status: CameraTargetStatus): FollowLostEvent["reason"] {
  if (status === CameraTargetStatus.Gone) return "destroyed";
  if (status === CameraTargetStatus.Dormant) return "dormant";
  return "no-transform";
}

export const CameraSystem: () => DiscoverablePlugin = defineSystem("CameraSystem", () => {
  const engine = useEngine("CameraSystem");
  const cameraStores = getCameraStores(engine);
  const { realCameras, realShakes } = cameraStores;
  const targets = getCameraTargetReader(engine);
  const cameras = useCameraManager();
  const viewports = useViewportManager();

  // The cameras come from chunk columns. Each optional component of a camera is found by entity
  // reference through a component lookup. A lookup's `columns` are a
  // cursor on the chunk of the last successful `locate`: read them right after that `locate` and
  // copy what is needed. A `locate` can rebuild its index and grow wasm memory, which detaches
  // every typed array taken before it: take `chunk.get(Camera)` again after any `locate` and before
  // any write to it. Never read a lookup's `columns` once the chunk loop has closed.
  const cameraQuery = useQuery([Camera]);
  const followLookup = useComponentLookup(FollowTarget);
  const pathLookup = useComponentLookup(CameraPath);
  const boundsLookup = useComponentLookup(CameraBounds);
  const shakeLookup = useComponentLookup(CameraShake);

  // A destroyed entity leaves the side stores, whoever destroyed it (scope cleanup, a system,
  // `engine.destroyEntity`). No per-frame work: the hook runs once per destroyed entity.
  if (SCENES || REAL_CLOCK) {
    useHook("entity:destroy", (id) => {
      if (SCENES) {
        cameraStores.viewports.delete(id);
        cameraStores.paths.delete(id);
        cameraStores.runs.delete(id);
        cameraStores.matrices.delete(id);
        picture.forget(id);
      }
      if (REAL_CLOCK) {
        cameraStores.realCameras.delete(id);
        cameraStores.realShakes.delete(id);
      }
    });
  }

  // per-viewport tracking for semantic hook emission
  const activeEntityPerViewport = new Map<string, EntityId>(); // viewportId → entityId
  // The viewports that already warned of a lost camera (dev only): once per viewport and engine.
  const warnedNoCamera = new Set<string>();
  // The bounds that asked for a view of unknown size were reported (dev only): once per engine.
  let warnedNoViewSize = false;

  // The follows that lost their target, by camera, and the events of this pass. The hook fires
  // after the camera loop, where a handler can change the world at once.
  const losses = new Map<EntityId, FollowLoss>();
  const lostEvents: FollowLostEvent[] = [];

  // Written by a read that returned `Ok`. Hoisted: a read allocates nothing.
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

  const picture = useCameraPicture(cameras, cameraStores, targets, pose2D, pose3D);

  // pass counter: stamps the follow-loss records — scoped per engine instance
  let _frame = 0;
  // Seconds accumulated on each clock by the passes: the shake noise is indexed on them, never on
  // frames, so a stopped clock (`timeScale` 0, a hold) freezes the shake.
  let simSeconds = 0;
  let realSeconds = 0;

  // scratch for the shake math, written before each read: the frame allocates nothing
  const shakeTurn = new Float64Array(3);
  const shakeMove = new Float64Array(3);
  // the local shake of the camera in hand: x, y, pitch, yaw, roll
  const shaken = new Float64Array(5);
  // the follow offset turned with the heading of the target, written before it is read
  const headingMove = new Float64Array(3);
  // the pose that the adjusters read and write
  const adjusted = new Float64Array(6);
  const stepped = new Float64Array(STEP_VALUES);
  const pathCalls = createPathCalls(
    engine,
    cameraStores,
    (id) => pathLookup.locate(entityIndex(id), entityGeneration(id)) >= 0,
  );

  /**
   * Records that `cameraId` follows a target it cannot read, and queues the report once per loss.
   * A target with no transform is also logged, once per loss; `reads3D` names the kind in the log.
   */
  function noteFollow(
    cameraId: EntityId,
    index: number,
    generation: number,
    status: CameraTargetStatus,
    reads3D: boolean,
  ): void {
    // `Ok` does not renew the record: the sweep of the pass drops it, so a target that comes back
    // and is lost again reports again.
    if (status === CameraTargetStatus.Ok) return;
    const record = losses.get(cameraId);
    if (record !== undefined) record.frame = _frame;
    if (status === CameraTargetStatus.Pending) return;
    // The same target is told once, whatever the status it moves through (`NoTransform` or
    // `Dormant`, then `Gone`).
    if (record !== undefined && record.index === index && record.generation === generation) return;
    if (record === undefined) losses.set(cameraId, { index, generation, frame: _frame });
    else {
      record.index = index;
      record.generation = generation;
    }
    const targetId = createEntityId(index, generation);
    const reason = lostReason(status);
    lostEvents.push({ cameraId, targetId, reason });
    if (reason === "no-transform") {
      const error = new CameraFollowTargetNoTransformError(
        cameraId,
        targetId,
        reads3D ? "3d" : "2d",
      );
      engine.logger.error(error.message, { code: error.code });
    }
  }

  /**
   * Drops the record of a camera that no longer follows: no follow, destroyed, inactive, or with no
   * viewport. A camera that was skipped in a pass reports a loss again when it comes back.
   */
  const dropStale = (record: FollowLoss, cameraId: EntityId): void => {
    if (record.frame !== _frame) losses.delete(cameraId);
  };

  /**
   * The CSS pixels of a viewport, or undefined when they are not known: no `screenService`, a
   * viewport that is not registered, or a size of 0. Read at each pass, so a resize applies.
   */
  function viewPixels(viewportId: string) {
    const screen = engine.tryInject("screenService");
    // `getOrCreateInfo` logs for a viewport that is not registered: ask for none.
    if (screen === undefined || viewports.get(viewportId) === undefined) return undefined;
    const { pixels } = screen.getOrCreateInfo(viewportId);
    return pixels.width > 0 && pixels.height > 0 ? pixels : undefined;
  }

  /** Follows, clamps, shakes and pushes the cameras. A picture pushes those that do not stand. */
  function pushCameras(
    atPicture: boolean,
    dt: number,
    realDt: number,
    simSeed: number,
    realSeed: number,
  ): void {
    const inStep = picture.readStep(); // set for a read: it writes no place, `dt` says if time runs
    // The loop stays open for the whole pass: a structural change is queued and applied when it
    // closes. The `onComplete` and `onWaypoint` callbacks run after it, not in here.
    for (const chunk of cameraQuery) {
      for (let row = 0; row < chunk.count; row += 1) {
        let cam = chunk.get(Camera);
        if (uncheckedAt(cam.active, row) !== 1) continue;
        const projectionType = uncheckedAt(cam.projectionType, row); // copied: `locate` below can detach `cam`
        if (projectionType === 2) continue; // XR cameras — managed by XR renderer plugin

        const id = chunk.entityId(row);
        const viewportId = cameraStores.viewports.get(id);
        if (!viewportId || (atPicture && picture.replay(id))) continue;
        const noPlace = uncheckedAt(cam.noPlace, row) === 1; // copied, like `projectionType`
        let jumped = false;
        let played: CameraWaypoint | undefined; // the waypoint that moves this camera
        const index = entityIndex(id);
        const generation = entityGeneration(id);
        // The one step of this camera: follow, path and shake all read it.
        let realClock = false;
        let cameraDt = dt;
        if (REAL_CLOCK && realCameras.size > 0 && realCameras.has(id)) {
          realClock = true;
          cameraDt = realDt;
        }

        // A fractional number is read with no call, here and below: where V8 does not inline a shared
        // reader, its result is allocated. The index is in the array, so `?? 0` changes no value.
        let x = cam.x[row] ?? 0;
        let y = cam.y[row] ?? 0;
        let z = cam.z[row] ?? 0;

        // ── Step 1: base position ──────────────────────────────────────────────

        const followAt = followLookup.locate(index, generation);
        const pathData = cameraStores.paths.get(id);

        // A picture moves no camera that has a place: with no time, a follow covers nothing. The
        // pass of a read has time when the next step has, so one with no delay is on its target.
        const atOnce = followAt >= 0 && (followLookup.columns.lerp[followAt] ?? 0) >= 1;
        if (followAt >= 0 && (!atPicture || noPlace || atOnce)) {
          const follow = followLookup.columns;
          const targetIndex = uncheckedAt(follow.entityId.index, followAt);
          const targetGeneration = uncheckedAt(follow.entityId.generation, followAt);
          const lerp = follow.lerp[followAt] ?? 0;
          const offsetX = follow.offsetX[followAt] ?? 0;
          const offsetY = follow.offsetY[followAt] ?? 0;
          const offsetZ = follow.offsetZ[followAt] ?? 0;
          const source = uncheckedAt(follow.source, followAt);
          const offsetSpace = uncheckedAt(follow.offsetSpace, followAt); // 1 heading, else world
          // Perspective cameras read 3D by default, orthographic ones 2D. `source` forces either.
          const reads3D = readsTransform3D(source, projectionType);
          // The empty reference follows nothing: no read, no hook, no log.
          if (targetIndex !== EMPTY_REFERENCE || targetGeneration !== EMPTY_REFERENCE) {
            const status = reads3D
              ? targets.read3D(targetIndex, targetGeneration, pose3D)
              : targets.read2D(targetIndex, targetGeneration, pose2D);
            // Any status but `Ok` leaves the camera where it is.
            if (status === CameraTargetStatus.Ok) {
              const pose = reads3D ? pose3D : pose2D;
              const targetZ = reads3D ? pose3D.z : 0; // a 2D sample has no z
              const share = noPlace ? 1 : followShare(lerp, cameraDt);
              let goalX = offsetX;
              let goalY = offsetY;
              let goalZ = offsetZ;
              if (offsetSpace === 1) {
                if (reads3D) {
                  const { qx, qy, qz, qw } = pose3D;
                  headingOffset3D(headingMove, qx, qy, qz, qw, offsetX, offsetY, offsetZ);
                } else {
                  headingOffset2D(headingMove, pose2D.rotation, offsetX, offsetY, offsetZ);
                }
                goalX = headingMove[0] ?? 0;
                goalY = headingMove[1] ?? 0;
                goalZ = headingMove[2] ?? 0;
              }
              x = x + (pose.x + goalX - x) * share;
              y = y + (pose.y + goalY - y) * share;
              z = z + (targetZ + goalZ - z) * share;
              if (inStep === undefined) {
                cam = chunk.get(Camera);
                cam.x[row] = x;
                cam.y[row] = y;
                cam.z[row] = z;
                if (noPlace) {
                  cam.noPlace[row] = 0;
                  jumped = true;
                }
              }
            }
            // No place and no pose to take one: the picture leaves the viewport as it is. A read in
            // a step answers what that step will draw: the camera where it is.
            if (atPicture && noPlace && !inStep && status !== CameraTargetStatus.Ok) continue;
            if (!atPicture && (losses.size > 0 || status >= CameraTargetStatus.NoTransform)) {
              noteFollow(id, targetIndex, targetGeneration, status, reads3D);
            }
          }
        } else if (!atPicture && followAt < 0 && pathData !== undefined) {
          const pathAt = pathLookup.locate(index, generation);
          if (pathAt >= 0) {
            const path = pathLookup.columns;
            const waypointIndex = uncheckedAt(path.index, pathAt);
            const wp = pathData.waypoints[waypointIndex];
            if (wp) {
              pathData.elapsed += cameraDt;
              // A duration of 0 or less is a jump on the first step that has time. A step with no
              // time moves nothing: `0 / 0` would write NaN to the camera.
              const progress =
                wp.duration > 0
                  ? Math.min(pathData.elapsed / wp.duration, 1)
                  : cameraDt > 0
                    ? 1
                    : 0;
              path.progress[pathAt] = progress;
              cam = chunk.get(Camera);
              cam.noPlace[row] = 0; // a path gives the camera its place
              // A step with no time moves nothing, keeps no start and reaches no waypoint.
              if (cameraDt > 0) {
                played = wp;
                const orthographic = projectionType === 0;
                const lens = orthographic ? cam.zoom : cam.fov;
                stepped[0] = x;
                stepped[1] = y;
                stepped[2] = z;
                stepped[3] = cam.rotX[row] ?? 0;
                stepped[4] = cam.rotY[row] ?? 0;
                stepped[5] = cam.rotZ[row] ?? 0;
                stepped[6] = lens[row] ?? 0;
                const run = pathRun(cameraStores.runs, id, pathData, waypointIndex, stepped);
                stepped[PROGRESS] = progress;
                writeSegment(stepped, run.from, wp, orthographic);
                x = stepped[0] ?? 0;
                y = stepped[1] ?? 0;
                z = stepped[2] ?? 0;
                cam.x[row] = x;
                cam.y[row] = y;
                cam.z[row] = z;
                cam.rotX[row] = stepped[3] ?? 0;
                cam.rotY[row] = stepped[4] ?? 0;
                cam.rotZ[row] = stepped[5] ?? 0;
                lens[row] = stepped[6] ?? 0;
                const next = progress >= 1 ? pathCalls.end(run) : -1;
                if (next >= 0) {
                  path.index[pathAt] = next;
                  path.progress[pathAt] = 0;
                }
              }
            }
          }
        }

        // ── Step 2: bounds clamp ───────────────────────────────────────────────

        const boundsAt = boundsLookup.locate(index, generation);
        if (boundsAt >= 0) {
          const bounds = boundsLookup.columns;
          const minX = bounds.minX[boundsAt] ?? 0;
          const maxX = bounds.maxX[boundsAt] ?? 0;
          const minY = bounds.minY[boundsAt] ?? 0;
          const maxY = bounds.maxY[boundsAt] ?? 0;
          z = Math.max(bounds.minZ[boundsAt] ?? 0, Math.min(bounds.maxZ[boundsAt] ?? 0, z));
          cam = chunk.get(Camera);
          // 0 by 0 holds the place: a perspective camera, `holds` 1, or a view of unknown size.
          let viewWidth = 0;
          let viewHeight = 0;
          if (projectionType === 0 && uncheckedAt(bounds.holds, boundsAt) !== 1) {
            const pixels = viewPixels(viewportId);
            if (pixels !== undefined) {
              const zoom = cam.zoom[row] ?? 0;
              viewWidth = viewSize(pixels.width, zoom);
              viewHeight = viewSize(pixels.height, zoom);
            } else if (__GWEN_DEV__) {
              // Only a finite side of x or y asks for the view.
              const asked =
                Number.isFinite(minX) ||
                Number.isFinite(maxX) ||
                Number.isFinite(minY) ||
                Number.isFinite(maxY);
              if (asked && !warnedNoViewSize) {
                warnedNoViewSize = true;
                engine.logger.warn(
                  `The camera bounds on viewport "${viewportId}" hold the centre of the camera, not its view: the size of the view is not known.`,
                  {
                    code: CameraSystemErrorCodes.BOUNDS_NO_VIEW_SIZE,
                    hint: 'Install ScreenPlugin, register the viewport and give its container a size, or pass holds: "center" to setBounds.',
                  },
                );
              }
            }
          }
          x = holdAxis(x, minX, maxX, viewWidth);
          y = holdAxis(y, minY, maxY, viewHeight);
          if (inStep === undefined) {
            cam.x[row] = x;
            cam.y[row] = y;
            cam.z[row] = z;
          }
        }

        // ── Step 2b: adjusters ─────────────────────────────────────────────────

        const adjust = cameraStores.adjust;
        if (adjust !== undefined) {
          cam = chunk.get(Camera);
          adjusted[0] = x;
          adjusted[1] = y;
          adjusted[2] = z;
          adjusted[3] = cam.rotX[row] ?? 0;
          adjusted[4] = cam.rotY[row] ?? 0;
          adjusted[5] = cam.rotZ[row] ?? 0;
          adjust(id, viewportId, adjusted, played);
          // The place is for this pass: it is not written to `Camera`. The rotation is kept, but by a
          // read, which writes nothing.
          x = adjusted[0] ?? 0;
          y = adjusted[1] ?? 0;
          z = adjusted[2] ?? 0;
          cam = chunk.get(Camera); // an adjuster can `locate`, which detaches `cam`
          if (inStep === undefined) cam.rotX[row] = adjusted[3] ?? 0;
          if (inStep === undefined) cam.rotY[row] = adjusted[4] ?? 0;
          if (inStep === undefined) cam.rotZ[row] = adjusted[5] ?? 0;
        }

        // ── Step 3: shake offset ───────────────────────────────────────────────

        // Local-frame amounts, before the projection decides how to apply them.
        shaken.fill(0);
        const shakeAt = atPicture ? -1 : shakeLookup.locate(index, generation);
        if (shakeAt >= 0) {
          const shake = shakeLookup.columns;
          const trauma = shake.trauma[shakeAt] ?? 0;
          if (trauma > 0) {
            // One shake can ask for real time on a simulation camera (a UI shake under a pause).
            let seed = simSeed;
            let shakeDt = dt;
            if (REAL_CLOCK && (realClock || (realShakes.size > 0 && realShakes.has(id)))) {
              seed = realSeed;
              shakeDt = realDt;
            }
            shaken[0] = shakeOffset(trauma, seed) * (shake.maxX[shakeAt] ?? 0);
            shaken[1] = shakeOffset(trauma, seed + 100) * (shake.maxY[shakeAt] ?? 0);
            shaken[2] = shakeOffset(trauma, seed + 200) * (shake.maxPitch[shakeAt] ?? 0);
            shaken[3] = shakeOffset(trauma, seed + 300) * (shake.maxYaw[shakeAt] ?? 0);
            shaken[4] = shakeOffset(trauma, seed + 400) * (shake.maxRoll[shakeAt] ?? 0);
            // The trauma is a 32-bit float: `1 - n * (1 / n)` leaves a residue after the nth step.
            // Below `TRAUMA_FLOOR` it is 0, so a 1 s shake ends at frame n of n fps.
            const next = trauma - (shake.decay[shakeAt] ?? 0) * shakeDt;
            shake.trauma[shakeAt] = next > TRAUMA_FLOOR ? next : 0;
          }
        }

        // ── Step 4: push to CameraManager ─────────────────────────────────────

        cam = chunk.get(Camera);
        const orthographic = uncheckedAt(cam.projectionType, row) === 0;
        // With an adjuster, its angles as `Camera` keeps them (32-bit floats): a read wrote none.
        let rotX = adjust === undefined ? (cam.rotX[row] ?? 0) : Math.fround(adjusted[3] ?? 0);
        let rotY = adjust === undefined ? (cam.rotY[row] ?? 0) : Math.fround(adjusted[4] ?? 0);
        let rotZ = adjust === undefined ? (cam.rotZ[row] ?? 0) : Math.fround(adjusted[5] ?? 0);
        if (orthographic) shaken.fill(0, 2, 4); // no pitch, no yaw
        const shakeX = shaken[0] ?? 0;
        const shakeY = shaken[1] ?? 0;
        const shakePitch = shaken[2] ?? 0;
        const shakeYaw = shaken[3] ?? 0;
        const shakeRoll = shaken[4] ?? 0;
        if (shakeX !== 0 || shakeY !== 0) {
          // Orthographic amounts are screen pixels: divide by zoom (0 for a zoom that is not usable).
          const zoom = cam.zoom[row] ?? 0;
          const scale = orthographic ? (Number.isFinite(zoom) && zoom > 0 ? 1 / zoom : 0) : 1;
          rotateShakeOffset(shakeMove, rotX, rotY, rotZ, shakeX * scale, shakeY * scale);
          x += shakeMove[0] ?? 0;
          y += shakeMove[1] ?? 0;
          z += shakeMove[2] ?? 0;
        }
        if (shakePitch !== 0 || shakeYaw !== 0 || shakeRoll !== 0) {
          composeShakeRotation(shakeTurn, rotX, rotY, rotZ, shakePitch, shakeYaw, shakeRoll);
          rotX = shakeTurn[0] ?? 0;
          rotY = shakeTurn[1] ?? 0;
          rotZ = shakeTurn[2] ?? 0;
        }
        const projection: CameraState["projection"] = orthographic
          ? {
              type: "orthographic",
              zoom: cam.zoom[row] ?? 0,
              near: cam.near[row] ?? 0,
              far: cam.far[row] ?? 0,
            }
          : {
              type: "perspective",
              fov: cam.fov[row] ?? 0,
              near: cam.near[row] ?? 0,
              far: cam.far[row] ?? 0,
            };

        const state: CameraState = {
          worldTransform: {
            position: { x, y, z },
            rotation: { x: rotX, y: rotY, z: rotZ },
          },
          projection,
          viewportId,
          active: true,
          priority: cam.priority[row] ?? 0,
        };
        picture.push(id, state, atPicture, jumped, shaken);
      }
    }
    picture.end();
  }

  const layers = engine.tryInject("layerManager");
  const atPicture = () => picture.needsPush() && pushCameras(true, 0, 0, 0, 0);
  if (layers) onCleanup(setCameraPass(layers, atPicture));

  onCleanup(picture.answerReads(pushCameras));

  onAfterUpdate((dt) => {
    _frame++;
    // Noise seeds of this pass: the time at its start, in 1/60 s (+1: frame n at 60 Hz reads seed
    // n, as before). A clock that did not advance gives the same seed: the shake is frozen.
    const simSeed = simSeconds * 60 + 1;
    simSeconds += dt;
    let realDt = dt;
    let realSeed = simSeed;
    if (REAL_CLOCK) {
      realDt = engine.time.realDeltaTime;
      realSeed = realSeconds * 60 + 1;
      realSeconds += realDt;
    }

    cameras.clearFrame();
    picture.step(pushCameras, dt, realDt, simSeed, realSeed);
    // No chunk loop is open: a call changes the world at once. Its error is thrown last.
    const failed = pathCalls.tell();

    if (losses.size > 0) losses.forEach(dropStale);

    // ── Step 5: semantic hook emission ────────────────────────────────────────

    const currentActivePerViewport = new Map<string, EntityId>();
    const priorityPerViewport = new Map<string, number>();

    for (const chunk of cameraQuery) {
      const cam = chunk.get(Camera);
      for (let row = 0; row < chunk.count; row += 1) {
        if (uncheckedAt(cam.active, row) !== 1) continue;
        if (uncheckedAt(cam.projectionType, row) === 2) continue; // XR cameras — managed by XR renderer plugin
        const id = chunk.entityId(row);
        const viewportId = cameraStores.viewports.get(id);
        if (!viewportId) continue;
        if (!cameras.get(viewportId)) continue;
        const priority = cam.priority[row] ?? 0;
        if (priority >= (priorityPerViewport.get(viewportId) ?? -Infinity)) {
          currentActivePerViewport.set(viewportId, id);
          priorityPerViewport.set(viewportId, priority);
        }
      }
    }

    for (const [viewportId, entityId] of currentActivePerViewport) {
      const prev = activeEntityPerViewport.get(viewportId);
      if (prev === undefined) {
        emit("camera:activate", { viewportId, entityId });
      } else if (prev !== entityId) {
        emit("camera:switch", { viewportId, from: prev, to: entityId });
      }
      activeEntityPerViewport.set(viewportId, entityId);
    }

    for (const [viewportId] of activeEntityPerViewport) {
      if (!currentActivePerViewport.has(viewportId)) {
        activeEntityPerViewport.delete(viewportId);
        emit("camera:deactivate", { viewportId });
        // Dev only: once per viewport, and only while the viewport still exists.
        if (__GWEN_DEV__) {
          if (viewports.get(viewportId) !== undefined && !warnedNoCamera.has(viewportId)) {
            warnedNoCamera.add(viewportId);
            engine.logger.warn(
              `Viewport "${viewportId}" has no active camera any more: the scene that is shown made none. 2D layers fall back to world (0, 0) at the centre with zoom 1; a 3D surface draws nothing.`,
              {
                code: CameraSystemErrorCodes.NO_ACTIVE_CAMERA,
                hint: "Call use2DCamera() or use3DCamera() in the scene, or ignore this for a scene with no world (a menu). Listen to camera:deactivate to react.",
              },
            );
          }
        }
      }
    }

    // ── Step 6: follows that lost their target ────────────────────────────────

    if (lostEvents.length > 0) {
      for (const lost of lostEvents.splice(0, lostEvents.length)) emit("camera:follow-lost", lost);
    }
    if (failed !== undefined) throw failed.error;
  });
});
