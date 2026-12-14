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

import type { CameraState, CameraStateStore } from "@gwenjs/schema";

/** Position and Euler rotation (radians) of a camera. */
export interface CameraPose {
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
}

interface HistoryEntry {
  readonly previous: CameraPose;
  readonly current: CameraPose;
  /** Consecutive steps this camera was pushed, capped at 2. */
  steps: number;
  /** The `record` call that last saw this camera. */
  seen: number;
}

const TWO_PI = Math.PI * 2;

function makePose(): CameraPose {
  return { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0 };
}

function copyPose(from: CameraPose, to: CameraPose): void {
  to.px = from.px;
  to.py = from.py;
  to.pz = from.pz;
  to.rx = from.rx;
  to.ry = from.ry;
  to.rz = from.rz;
}

/** `from` moved toward `to` by `factor`, along the shorter arc. */
function turn(from: number, to: number, factor: number): number {
  const delta = to - from;
  return from + (delta - TWO_PI * Math.round(delta / TWO_PI)) * factor;
}

/** Alpha as the render sees it: NaN reads 1, anything else is clamped to [0, 1]. */
export function clampBlendFactor(alpha: number): number {
  return Number.isNaN(alpha) ? 1 : Math.min(1, Math.max(0, alpha));
}

export class CameraHistory {
  private readonly _entries = new Map<string, HistoryEntry>();
  private readonly _blended = makePose();
  private _call = 0;

  /**
   * Copy the state of every camera of this step. A camera missing from `states` loses its
   * history. Allocates only for a camera seen for the first time.
   */
  record(states: ReadonlyMap<string, CameraState>): void {
    this._call += 1;
    for (const [viewportId, state] of states) {
      let entry = this._entries.get(viewportId);
      if (entry === undefined) {
        entry = { previous: makePose(), current: makePose(), steps: 0, seen: 0 };
        this._entries.set(viewportId, entry);
      } else if (entry.seen === this._call - 1) {
        copyPose(entry.current, entry.previous);
      } else {
        entry.steps = 0;
      }
      const { position, rotation } = state.worldTransform;
      const current = entry.current;
      current.px = position.x;
      current.py = position.y;
      current.pz = position.z;
      current.rx = rotation.x;
      current.ry = rotation.y;
      current.rz = rotation.z;
      entry.steps = Math.min(entry.steps + 1, 2);
      entry.seen = this._call;
    }
    for (const [viewportId, entry] of this._entries) {
      if (entry.seen !== this._call) this._entries.delete(viewportId);
    }
  }

  /** Forget every camera: the next render of each one snaps. */
  clear(): void {
    this._entries.clear();
  }

  /**
   * The pose of `viewportId` at `factor` (0 previous step, 1 current), or `undefined` when
   * the camera has no two consecutive steps. The returned object is reused by the next call.
   */
  blend(viewportId: string, factor: number): CameraPose | undefined {
    const entry = this._entries.get(viewportId);
    if (entry === undefined || entry.steps < 2) return undefined;
    const { previous, current } = entry;
    const out = this._blended;
    out.px = previous.px + (current.px - previous.px) * factor;
    out.py = previous.py + (current.py - previous.py) * factor;
    out.pz = previous.pz + (current.pz - previous.pz) * factor;
    out.rx = turn(previous.rx, current.rx, factor);
    out.ry = turn(previous.ry, current.ry, factor);
    out.rz = turn(previous.rz, current.rz, factor);
    return out;
  }
}

const histories = new WeakMap<CameraStateStore, CameraHistory>();

/** The history of `cameras`, created on the first call. */
export function installCameraHistory(cameras: CameraStateStore): CameraHistory {
  const existing = histories.get(cameras);
  if (existing !== undefined) return existing;
  const created = new CameraHistory();
  histories.set(cameras, created);
  return created;
}

/** The history installed for `cameras`, or `undefined` when no render host installed one. */
export function cameraHistoryOf(cameras: CameraStateStore): CameraHistory | undefined {
  return histories.get(cameras);
}
