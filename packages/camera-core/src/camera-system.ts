// packages/camera-core/src/camera-system.ts
/**
 * @file CameraSystem — single orchestrator for all camera entities.
 *
 * Pipeline per frame (onAfterUpdate):
 *   1. clearFrame() on CameraManager so stale states don't persist
 *   2. For each active camera row of a `useQuery([Camera])` chunk loop (one pass, in place):
 *      a. Apply FollowTarget (time-based lerp toward the transform of the target)  — or —
 *         Advance CameraPath (interpolate waypoints)
 *      b. Clamp to CameraBounds
 *      c. Apply CameraShake offset and rotation (does NOT write Camera.x/y/z or rotX/Y/Z)
 *      d. Push CameraState to CameraManager
 *   3. Detect semantic changes per viewport and emit camera:* hooks
 */

import {
  defineSystem,
  onAfterUpdate,
  useComponentLookup,
  useQuery,
  type DiscoverablePlugin,
} from "@gwenjs/core/system";
import { useEngine, emit } from "@gwenjs/core";
import { entityGeneration, entityIndex, type EntityId } from "@gwenjs/schema";
import { useCameraManager, useViewportManager } from "@gwenjs/renderer-core";
import type { CameraState } from "@gwenjs/renderer-core";
import { Camera, FollowTarget, CameraBounds, CameraShake, CameraPath } from "./components.js";
import { getCameraStores } from "./camera-stores.js";
import { uncheckedAt } from "./internal/unchecked.js";
import { getTargetReader, TargetStatus } from "./target-reader.js";
import { composeShakeRotation, rotateShakeOffset } from "./shake-rotation.js";

// Noise function for shake offset — simple deterministic pseudo-random based on trauma
function shakeOffset(trauma: number, seed: number): number {
  return Math.sin(seed * 127.1 + trauma * 311.7) * trauma * trauma;
}

/** The share of the distance a follow covers in `dt` seconds: `lerp` per 1/60 s, `lerp` clamped to [0, 1]. */
function followShare(lerp: number, dt: number): number {
  const kept = 1 - (lerp > 1 ? 1 : lerp > 0 ? lerp : 0);
  return 1 - kept ** (dt > 0 ? dt * 60 : 0);
}

export const CameraSystem: () => DiscoverablePlugin = defineSystem("CameraSystem", () => {
  const engine = useEngine("CameraSystem");
  const cameraStores = getCameraStores(engine);
  const targets = getTargetReader(engine);
  const cameras = useCameraManager();
  const _viewports = useViewportManager();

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

  // per-viewport tracking for semantic hook emission
  const activeEntityPerViewport = new Map<string, EntityId>(); // viewportId → entityId

  // frame counter used as seed for shake noise — scoped per engine instance
  let _frame = 0;

  // scratch for the shake math, written before each read: the frame allocates nothing
  const shakeTurn = new Float64Array(3);
  const shakeMove = new Float64Array(3);

  onAfterUpdate((dt) => {
    _frame++;

    cameras.clearFrame();
    targets.beginFrame();

    // The loop stays open for the whole pass. A structural change is queued and applied when it
    // closes: the `removeComponent` of a path that ends, and anything the `onComplete` and
    // `onWaypoint` callbacks do (destroy, spawn, add, remove). So a camera that the pass has not
    // reached yet is still read and pushed in this frame, and is gone after the pass.
    for (const chunk of cameraQuery) {
      for (let row = 0; row < chunk.count; row += 1) {
        let cam = chunk.get(Camera);
        if (uncheckedAt(cam.active, row) !== 1) continue;
        const projectionType = uncheckedAt(cam.projectionType, row); // copied: `locate` below can detach `cam`
        if (projectionType === 2) continue; // XR cameras — managed by XR renderer plugin

        const id = chunk.entityId(row);
        const viewportId = cameraStores.viewports.get(id);
        if (!viewportId) continue;
        const index = entityIndex(id);
        const generation = entityGeneration(id);

        let x = uncheckedAt(cam.x, row);
        let y = uncheckedAt(cam.y, row);
        let z = uncheckedAt(cam.z, row);

        // ── Step 1: base position ──────────────────────────────────────────────

        const followAt = followLookup.locate(index, generation);
        const pathData = cameraStores.paths.get(id);

        if (followAt >= 0) {
          const follow = followLookup.columns;
          const targetIndex = uncheckedAt(follow.entityId.index, followAt);
          const targetGeneration = uncheckedAt(follow.entityId.generation, followAt);
          const lerp = uncheckedAt(follow.lerp, followAt);
          const offsetX = uncheckedAt(follow.offsetX, followAt);
          const offsetY = uncheckedAt(follow.offsetY, followAt);
          const offsetZ = uncheckedAt(follow.offsetZ, followAt);
          const source = uncheckedAt(follow.source, followAt);
          // Perspective cameras read 3D by default, orthographic ones 2D. `source` forces either.
          const reads3D = source === 2 || (source !== 1 && projectionType === 1);
          const status = reads3D
            ? targets.read3D(targetIndex, targetGeneration)
            : targets.read2D(targetIndex, targetGeneration);
          // Any status but `Ok` leaves the camera where it is.
          if (status === TargetStatus.Ok) {
            const pose = reads3D ? targets.pose3D : targets.pose2D;
            const targetZ = reads3D ? targets.pose3D.z : 0; // a 2D sample has no z
            const share = followShare(lerp, dt);
            x = x + (pose.x + offsetX - x) * share;
            y = y + (pose.y + offsetY - y) * share;
            z = z + (targetZ + offsetZ - z) * share;
            cam = chunk.get(Camera);
            cam.x[row] = x;
            cam.y[row] = y;
            cam.z[row] = z;
          }
        } else if (pathData !== undefined) {
          const pathAt = pathLookup.locate(index, generation);
          if (pathAt >= 0) {
            const path = pathLookup.columns;
            const waypointIndex = uncheckedAt(path.index, pathAt);
            const wp = pathData.waypoints[waypointIndex];
            if (wp) {
              pathData.elapsed += dt;
              const progress = Math.min(pathData.elapsed / wp.duration, 1);
              path.progress[pathAt] = progress;
              cam = chunk.get(Camera);
              if (progress >= 1) {
                x = wp.position.x;
                y = wp.position.y;
                z = wp.position.z;
                cam.x[row] = x;
                cam.y[row] = y;
                cam.z[row] = z;
                const nextIndex = waypointIndex + 1;
                if (nextIndex < pathData.waypoints.length) {
                  path.index[pathAt] = nextIndex;
                  path.progress[pathAt] = 0;
                  pathData.elapsed = 0;
                } else if (pathData.opts.loop) {
                  path.index[pathAt] = 0;
                  path.progress[pathAt] = 0;
                  pathData.elapsed = 0;
                  pathData.opts.onWaypoint?.(nextIndex - 1);
                } else {
                  pathData.opts.onComplete?.();
                  cameraStores.paths.delete(id);
                  engine.removeComponent(id, CameraPath);
                }
              } else {
                const prev = pathData.waypoints[waypointIndex - 1];
                const startX = prev ? prev.position.x : x;
                const startY = prev ? prev.position.y : y;
                const startZ = prev ? prev.position.z : z;
                x = startX + (wp.position.x - startX) * progress;
                y = startY + (wp.position.y - startY) * progress;
                z = startZ + (wp.position.z - startZ) * progress;
                cam.x[row] = x;
                cam.y[row] = y;
                cam.z[row] = z;
              }
            }
          }
        }

        // ── Step 2: bounds clamp ───────────────────────────────────────────────

        const boundsAt = boundsLookup.locate(index, generation);
        if (boundsAt >= 0) {
          const bounds = boundsLookup.columns;
          x = Math.max(
            uncheckedAt(bounds.minX, boundsAt),
            Math.min(uncheckedAt(bounds.maxX, boundsAt), x),
          );
          y = Math.max(
            uncheckedAt(bounds.minY, boundsAt),
            Math.min(uncheckedAt(bounds.maxY, boundsAt), y),
          );
          z = Math.max(
            uncheckedAt(bounds.minZ, boundsAt),
            Math.min(uncheckedAt(bounds.maxZ, boundsAt), z),
          );
          cam = chunk.get(Camera);
          cam.x[row] = x;
          cam.y[row] = y;
          cam.z[row] = z;
        }

        // ── Step 3: shake offset ───────────────────────────────────────────────

        // Local-frame amounts, before the projection decides how to apply them.
        let shakeX = 0;
        let shakeY = 0;
        let shakePitch = 0;
        let shakeYaw = 0;
        let shakeRoll = 0;
        const shakeAt = shakeLookup.locate(index, generation);
        if (shakeAt >= 0) {
          const shake = shakeLookup.columns;
          const trauma = uncheckedAt(shake.trauma, shakeAt);
          if (trauma > 0) {
            shakeX = shakeOffset(trauma, _frame) * uncheckedAt(shake.maxX, shakeAt);
            shakeY = shakeOffset(trauma, _frame + 100) * uncheckedAt(shake.maxY, shakeAt);
            shakePitch = shakeOffset(trauma, _frame + 200) * uncheckedAt(shake.maxPitch, shakeAt);
            shakeYaw = shakeOffset(trauma, _frame + 300) * uncheckedAt(shake.maxYaw, shakeAt);
            shakeRoll = shakeOffset(trauma, _frame + 400) * uncheckedAt(shake.maxRoll, shakeAt);
            shake.trauma[shakeAt] = Math.max(0, trauma - uncheckedAt(shake.decay, shakeAt) * dt);
          }
        }

        // ── Step 4: push to CameraManager ─────────────────────────────────────

        cam = chunk.get(Camera);
        const orthographic = uncheckedAt(cam.projectionType, row) === 0;
        let rotX = uncheckedAt(cam.rotX, row);
        let rotY = uncheckedAt(cam.rotY, row);
        let rotZ = uncheckedAt(cam.rotZ, row);
        if (shakeX !== 0 || shakeY !== 0) {
          // Orthographic amounts are screen pixels: divide by zoom (0 for a zoom that is not usable).
          const zoom = uncheckedAt(cam.zoom, row);
          const scale = orthographic ? (Number.isFinite(zoom) && zoom > 0 ? 1 / zoom : 0) : 1;
          rotateShakeOffset(shakeMove, rotX, rotY, rotZ, shakeX * scale, shakeY * scale);
          x += uncheckedAt(shakeMove, 0);
          y += uncheckedAt(shakeMove, 1);
          z += uncheckedAt(shakeMove, 2);
        }
        if (orthographic) {
          shakePitch = 0;
          shakeYaw = 0;
        }
        if (shakePitch !== 0 || shakeYaw !== 0 || shakeRoll !== 0) {
          composeShakeRotation(shakeTurn, rotX, rotY, rotZ, shakePitch, shakeYaw, shakeRoll);
          rotX = uncheckedAt(shakeTurn, 0);
          rotY = uncheckedAt(shakeTurn, 1);
          rotZ = uncheckedAt(shakeTurn, 2);
        }
        const projection: CameraState["projection"] = orthographic
          ? {
              type: "orthographic",
              zoom: uncheckedAt(cam.zoom, row),
              near: uncheckedAt(cam.near, row),
              far: uncheckedAt(cam.far, row),
            }
          : {
              type: "perspective",
              fov: uncheckedAt(cam.fov, row),
              near: uncheckedAt(cam.near, row),
              far: uncheckedAt(cam.far, row),
            };

        cameras.set(viewportId, {
          worldTransform: {
            position: { x, y, z },
            rotation: { x: rotX, y: rotY, z: rotZ },
          },
          projection,
          viewportId,
          active: true,
          priority: uncheckedAt(cam.priority, row),
        });
      }
    }

    targets.endFrame();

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
        const priority = uncheckedAt(cam.priority, row);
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
      }
    }
  });
});
