/**
 * @file CameraHistory — the last two fixed-step states of each camera, kept per engine.
 *
 * The render host copies the state of every camera once per fixed step, after the camera
 * plugin pushed it. `writeCameraViews` blends the two copies at `frame.alpha`. Nothing
 * rotates per render. A camera that is new, or that came back after a step without it, has
 * the same state as previous and current: its first render snaps.
 *
 * One history per `cameraManager`, so one per engine. It is looked up by that service
 * object in a `WeakMap`: the entry goes away with the engine and is never shared.
 */

import type { CameraState, CameraStateStore, EngineFrame } from "@gwenjs/schema";

const TAU = Math.PI * 2;

/** A pose: x y z, then the euler angles x y z. */
export type Pose = [number, number, number, number, number, number];

/** Write the pose of `state` at `at` in `to`. */
function setPose(to: { [index: number]: number }, at: number, state: CameraState): void {
  const { position, rotation } = state.worldTransform;
  to[at] = position.x;
  to[at + 1] = position.y;
  to[at + 2] = position.z;
  to[at + 3] = rotation.x;
  to[at + 4] = rotation.y;
  to[at + 5] = rotation.z;
}

/** The last two fixed-step states of every camera of one engine. */
export interface CameraHistory {
  /** Copy the state of every camera of this step. A camera missing from `states` is forgotten. */
  record(states: ReadonlyMap<string, CameraState>): void;
  /** Forget every camera: the next render of each one snaps. */
  clear(): void;
  /**
   * The pose to draw `state` with: the blend at `frame.alpha` of its last two steps, along the
   * shorter arc for rotation, or `state` itself. NaN reads 1. The array is reused by the next call.
   */
  read(id: string, frame: EngineFrame, state: CameraState): Pose;
}

function createCameraHistory(): CameraHistory {
  // Per viewport: the previous pose (x y z, euler x y z), then the current one.
  const entries = new Map<string, Float64Array>();
  const pose: Pose = [0, 0, 0, 0, 0, 0];
  return {
    record(states) {
      for (const id of entries.keys()) {
        if (!states.has(id)) entries.delete(id);
      }
      for (const [id, state] of states) {
        let entry = entries.get(id);
        if (entry === undefined) {
          entry = new Float64Array(12);
          entries.set(id, entry);
          setPose(entry, 6, state);
        }
        entry.copyWithin(0, 6);
        setPose(entry, 6, state);
      }
    },
    clear() {
      entries.clear();
    },
    read(id, frame, state) {
      const entry = entries.get(id);
      // Only a fixed-step engine records, so a camera without an entry reads its raw state.
      if (entry !== undefined && frame.rendering) {
        const alpha = frame.alpha;
        const factor = alpha < 0 ? 0 : alpha < 1 ? alpha : 1;
        for (let i = 0; i < 6; i += 1) {
          const from = entry[i] ?? 0;
          let delta = (entry[i + 6] ?? 0) - from;
          if (i > 2) delta -= TAU * Math.round(delta / TAU);
          pose[i] = from + delta * factor;
        }
      } else {
        setPose(pose, 0, state);
      }
      return pose;
    },
  };
}

const histories = new WeakMap<CameraStateStore, CameraHistory>();

/** The history of `cameras`, created on the first call. */
export function cameraHistoryOf(cameras: CameraStateStore): CameraHistory {
  const history = histories.get(cameras) ?? createCameraHistory();
  histories.set(cameras, history);
  return history;
}
