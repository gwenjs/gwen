/**
 * Per-engine camera side stores.
 *
 * Strings and object graphs cannot live in SoA columns. Each engine owns its
 * own maps, so two engines can use the same entity id without sharing state.
 */

import { createEngineLocal } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import type { EntityId } from "@gwenjs/schema";
import type { PathRun } from "./camera-path.js";
import type { CameraPathData } from "./types.js";
import type { XRViewData } from "./xr-camera-handle";

export interface CameraStores {
  viewports: Map<EntityId, string>;
  paths: Map<EntityId, CameraPathData>;
  /** What each camera keeps of the path it plays. Dropped when its path is set again or removed. */
  runs: Map<EntityId, PathRun>;
  matrices: Map<EntityId, XRViewData[]>;
  /** The cameras on real time (`clock: "real"`). Filled only while the feature `cameraRealClock` is on. */
  realCameras: Set<EntityId>;
  /** The cameras whose shake asked for real time. Filled only while `cameraRealClock` is on. */
  realShakes: Set<EntityId>;
  /** Set by `addCameraAdjuster`. `pose`: `x, y, z, rotX, rotY, rotZ`, read and written. */
  adjust?: (cameraId: EntityId, viewportId: string, pose: Float64Array) => void;
}

const stores = createEngineLocal<CameraStores>(() => ({
  viewports: new Map(),
  paths: new Map(),
  runs: new Map(),
  matrices: new Map(),
  realCameras: new Set(),
  realShakes: new Set(),
}));

/** The camera side stores owned by `engine`. Created on first access. */
export function getCameraStores(engine: GwenPluginEngine): CameraStores {
  return stores.get(engine);
}
