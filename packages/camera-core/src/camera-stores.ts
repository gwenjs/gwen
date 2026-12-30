/**
 * Per-engine camera side stores.
 *
 * Strings and object graphs cannot live in SoA columns. Each engine owns its
 * own maps, so two engines can use the same entity id without sharing state.
 */

import { createEngineLocal } from "#gwen/core";
import type { GwenPluginEngine } from "@gwenjs/schema";
import type { EntityId } from "@gwenjs/schema";
import type { CameraState } from "@gwenjs/renderer-core";
import type { ComponentLookup } from "#gwen/system";
import type { Camera } from "./components.js";
import type { PathRun } from "./camera-path.js";
import type { CameraPathData, CameraWaypoint } from "./types.js";
import type { XRViewData } from "./xr-camera-handle";

/** What a pass keeps of a camera it pushed, so that a picture can adjust it again. */
export interface KeptCamera {
  /** The state these values made. `undefined`: no adjuster was there. */
  adjustedState: CameraState | undefined;
  /** `x, y, z` before the adjusters, then the shake: `x, y, pitch, yaw, roll`. */
  readonly values: Float64Array;
}

/** What a picture needs to adjust a camera that it shows again. */
export interface PictureAdjust {
  /** Keeps the camera of the last `adjust`, in `kept` when it is given. */
  keep(kept: KeptCamera | undefined, state: CameraState, shake: Float64Array): KeptCamera;
  /**
   * `state` is shown in place of another one: adjusts its camera again, in place. Does nothing
   * when nothing was kept for this state, or no adjuster is left.
   */
  repeat(
    kept: KeptCamera | undefined,
    cameraId: EntityId,
    state: CameraState,
    cameras: ComponentLookup<typeof Camera>,
    ref: { readonly index: number; readonly generation: number },
  ): void;
}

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
  adjust?: (
    cameraId: EntityId,
    viewportId: string,
    pose: Float64Array,
    waypoint: CameraWaypoint | undefined,
  ) => void;
  /** Set with `adjust`. */
  pictureAdjust?: PictureAdjust;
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
