/**
 * @file CameraHistory — the last two fixed-step states of each camera, kept per engine.
 *
 * The render host copies the state of every camera once per fixed step, after the camera
 * plugin pushed it. `writeCameraViews` blends the two copies at `frame.alpha`. Nothing
 * rotates per render. A camera has a blend only after two consecutive steps: the first
 * step of a camera, and the step after one without it, snap to the current state.
 *
 * One history per `cameraManager`, so one per engine. It is looked up by that service
 * object in a `WeakMap`: the entry goes away with the engine and is never shared.
 */

import type { CameraState, CameraStateStore, EngineFrame } from "@gwenjs/schema";

const TAU = Math.PI * 2;

/** `p`: previous pose (x y z, euler x y z) then current pose. `n`: steps seen, `s`: last record. */
interface Entry {
  readonly p: Float64Array;
  n: number;
  s: number;
}

/** Write the pose of `state` at `at` in `to`. */
function setPose(to: Float64Array, at: number, state: CameraState): void {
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
  read(id: string, frame: EngineFrame, state: CameraState): Float64Array;
}

function createCameraHistory(): CameraHistory {
  const entries = new Map<string, Entry>();
  const pose = new Float64Array(6);
  let call = 0;
  return {
    record(states) {
      call += 1;
      for (const [id, state] of states) {
        let entry = entries.get(id);
        if (entry === undefined) {
          entry = { p: new Float64Array(12), n: 0, s: call };
          entries.set(id, entry);
        }
        entry.p.copyWithin(0, 6);
        setPose(entry.p, 6, state);
        entry.n += 1;
        entry.s = call;
      }
      for (const [id, entry] of entries) {
        if (entry.s !== call) entries.delete(id);
      }
    },
    clear() {
      entries.clear();
    },
    read(id, frame, state) {
      const entry = entries.get(id);
      if (entry !== undefined && entry.n > 1 && frame.fixedStep && frame.rendering) {
        const alpha = frame.alpha;
        const factor = alpha < 0 ? 0 : alpha < 1 ? alpha : 1;
        for (let i = 0; i < 6; i += 1) {
          const from = entry.p[i] ?? 0;
          let delta = (entry.p[i + 6] ?? 0) - from;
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
  let history = histories.get(cameras);
  if (history === undefined) {
    history = createCameraHistory();
    histories.set(cameras, history);
  }
  return history;
}
