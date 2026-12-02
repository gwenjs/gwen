// packages/camera-core/src/camera-system.ts
/**
 * @file CameraSystem — single orchestrator for all camera entities.
 *
 * Pipeline per frame (onAfterUpdate):
 *   1. clearFrame() on CameraManager so stale states don't persist
 *   2. For each active camera entity (ids collected from a `useQuery([Camera])` chunk loop):
 *      a. Apply FollowTarget (lerp toward the target read through a component lookup)  — or —
 *         Advance CameraPath (interpolate waypoints)
 *      b. Clamp to CameraBounds
 *      c. Apply CameraShake offset (does NOT write Camera.x/y/z)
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
import type { EntityId } from "@gwenjs/schema";
import { useCameraManager, useViewportManager } from "@gwenjs/renderer-core";
import type { CameraState } from "@gwenjs/renderer-core";
import { Camera, FollowTarget, CameraBounds, CameraShake, CameraPath } from "./components.js";
import { getCameraStores } from "./camera-stores.js";

// Noise function for shake offset — simple deterministic pseudo-random based on trauma
function shakeOffset(trauma: number, seed: number): number {
  return Math.sin(seed * 127.1 + trauma * 311.7) * trauma * trauma;
}

export const CameraSystem: () => DiscoverablePlugin = defineSystem("CameraSystem", () => {
  const engine = useEngine("CameraSystem");
  const cameraStores = getCameraStores(engine);
  const cameras = useCameraManager();
  const _viewports = useViewportManager();

  // Chunk query over Camera. The loops below read and write through `engine`, and a write may
  // change structure (CameraPath is removed when a path ends). So a chunk loop only collects
  // the ids into a reused array, and the work runs after the loop has closed.
  const cameraQuery = useQuery([Camera]);
  // Resolves a FollowTarget's `{ index, generation }` to the target's Camera columns.
  const cameraLookup = useComponentLookup(Camera);
  const cameraIds: EntityId[] = [];

  function collectCameraIds(): readonly EntityId[] {
    cameraIds.length = 0;
    for (const chunk of cameraQuery) {
      for (let row = 0; row < chunk.count; row += 1) cameraIds.push(chunk.entityId(row));
    }
    return cameraIds;
  }

  // per-viewport tracking for semantic hook emission
  const activeEntityPerViewport = new Map<string, EntityId>(); // viewportId → entityId

  // frame counter used as seed for shake noise — scoped per engine instance
  let _frame = 0;

  onAfterUpdate((dt) => {
    _frame++;

    cameras.clearFrame();

    for (const id of collectCameraIds()) {
      const cam = engine.getComponent(id, Camera);
      if (!cam || cam.active !== 1) continue;
      if (cam.projectionType === 2) continue; // XR cameras — managed by XR renderer plugin

      const viewportId = cameraStores.viewports.get(id);
      if (!viewportId) continue;

      let x = cam.x;
      let y = cam.y;
      let z = cam.z;

      // ── Step 1: base position ──────────────────────────────────────────────

      const follow = engine.hasComponent(id, FollowTarget)
        ? engine.getComponent(id, FollowTarget)
        : undefined;
      const pathData = cameraStores.paths.get(id);
      const hasPath = pathData !== undefined && engine.hasComponent(id, CameraPath);

      if (follow !== undefined) {
        // `locate` is `-1` for a destroyed, recycled, dormant or camera-less target, and for the
        // empty reference. Read the columns right away: they are a cursor, valid until the next `locate`.
        const at = cameraLookup.locate(follow.entityId.index, follow.entityId.generation);
        if (at >= 0) {
          const tx = (cameraLookup.columns.x[at] ?? 0) + follow.offsetX;
          const ty = (cameraLookup.columns.y[at] ?? 0) + follow.offsetY;
          const tz = (cameraLookup.columns.z[at] ?? 0) + follow.offsetZ;
          x = x + (tx - x) * follow.lerp;
          y = y + (ty - y) * follow.lerp;
          z = z + (tz - z) * follow.lerp;
          engine.addComponent(id, Camera, { ...cam, x, y, z });
        }
      } else if (hasPath) {
        const pathComp = engine.getComponent(id, CameraPath);
        if (!pathComp) continue;
        const wp = pathData.waypoints[pathComp.index];
        if (wp) {
          pathData.elapsed += dt;
          const progress = Math.min(pathData.elapsed / wp.duration, 1);
          engine.addComponent(id, CameraPath, { ...pathComp, progress });
          if (progress >= 1) {
            x = wp.position.x;
            y = wp.position.y;
            z = wp.position.z;
            engine.addComponent(id, Camera, { ...cam, x, y, z });
            const nextIndex = pathComp.index + 1;
            if (nextIndex < pathData.waypoints.length) {
              engine.addComponent(id, CameraPath, { ...pathComp, index: nextIndex, progress: 0 });
              pathData.elapsed = 0;
            } else if (pathData.opts.loop) {
              engine.addComponent(id, CameraPath, { ...pathComp, index: 0, progress: 0 });
              pathData.elapsed = 0;
              pathData.opts.onWaypoint?.(nextIndex - 1);
            } else {
              pathData.opts.onComplete?.();
              cameraStores.paths.delete(id);
              engine.removeComponent(id, CameraPath);
            }
          } else {
            const prevWp = pathData.waypoints[pathComp.index - 1];
            const startX = prevWp ? prevWp.position.x : cam.x;
            const startY = prevWp ? prevWp.position.y : cam.y;
            const startZ = prevWp ? prevWp.position.z : cam.z;
            x = startX + (wp.position.x - startX) * progress;
            y = startY + (wp.position.y - startY) * progress;
            z = startZ + (wp.position.z - startZ) * progress;
            engine.addComponent(id, Camera, { ...cam, x, y, z });
          }
        }
      }

      // ── Step 2: bounds clamp ───────────────────────────────────────────────

      const bounds = engine.hasComponent(id, CameraBounds)
        ? engine.getComponent(id, CameraBounds)
        : undefined;
      if (bounds !== undefined) {
        x = Math.max(bounds.minX, Math.min(bounds.maxX, x));
        y = Math.max(bounds.minY, Math.min(bounds.maxY, y));
        z = Math.max(bounds.minZ, Math.min(bounds.maxZ, z));
        engine.addComponent(id, Camera, { ...cam, x, y, z });
      }

      // ── Step 3: shake offset ───────────────────────────────────────────────

      let shakeX = 0;
      let shakeY = 0;
      const shake = engine.getComponent(id, CameraShake);

      if (shake && shake.trauma > 0) {
        shakeX = shakeOffset(shake.trauma, _frame) * shake.maxX;
        shakeY = shakeOffset(shake.trauma, _frame + 100) * shake.maxY;
        const newTrauma = Math.max(0, shake.trauma - shake.decay * dt);
        engine.addComponent(id, CameraShake, { ...shake, trauma: newTrauma });
      }

      // ── Step 4: push to CameraManager ─────────────────────────────────────

      const freshCam = engine.getComponent(id, Camera) ?? cam;
      const projection: CameraState["projection"] =
        freshCam.projectionType === 0
          ? {
              type: "orthographic",
              zoom: freshCam.zoom,
              near: freshCam.near,
              far: freshCam.far,
            }
          : {
              type: "perspective",
              fov: freshCam.fov,
              near: freshCam.near,
              far: freshCam.far,
            };

      cameras.set(viewportId, {
        worldTransform: {
          position: {
            x: x + shakeX,
            y: y + shakeY,
            z,
          },
          rotation: {
            x: freshCam.rotX,
            y: freshCam.rotY,
            z: freshCam.rotZ,
          },
        },
        projection,
        viewportId,
        active: true,
        priority: freshCam.priority,
      });
    }

    // ── Step 5: semantic hook emission ────────────────────────────────────────

    const currentActivePerViewport = new Map<string, EntityId>();

    for (const id of collectCameraIds()) {
      const cam = engine.getComponent(id, Camera);
      if (!cam || cam.active !== 1) continue;
      if (cam.projectionType === 2) continue; // XR cameras — managed by XR renderer plugin
      const viewportId = cameraStores.viewports.get(id);
      if (!viewportId) continue;
      if (!cameras.get(viewportId)) continue;
      const existing = currentActivePerViewport.get(viewportId);
      const existingPriority =
        existing !== undefined
          ? (engine.getComponent(existing, Camera)?.priority ?? -Infinity)
          : -Infinity;
      if (cam.priority >= existingPriority) {
        currentActivePerViewport.set(viewportId, id);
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
