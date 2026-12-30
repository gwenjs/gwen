/** @file The path of a camera: a segment, its eased values, and the calls run after the pass. */

import { wrapAngle } from "@gwenjs/math";
import { CoreErrorCodes, type EntityId, type GwenPluginEngine } from "@gwenjs/schema";
import type { CameraStores } from "./camera-stores.js";
import { CameraPath } from "./components.js";
import type { CameraPathData, CameraWaypoint, EasingName } from "./types.js";

/** A path step: `x, y, z, rotX, rotY, rotZ`, zoom or fov, then the progress of the segment. */
export const STEP_VALUES = 8;
export const PROGRESS = 7;

/** What one camera keeps of its path: the start of its segment, and the waypoint it reached. */
export interface PathRun {
  readonly cameraId: EntityId;
  data: CameraPathData;
  /** The waypoint whose segment `from` starts. -1: the next step with time takes a start. */
  segment: number;
  /** The values of the step at the start of the segment. */
  readonly from: Float64Array;
  reached: number;
  ends: boolean;
}

/** The run of `cameraId`. A new segment starts from `pose`, its place from the waypoint before. */
export function pathRun(
  runs: Map<EntityId, PathRun>,
  cameraId: EntityId,
  data: CameraPathData,
  segment: number,
  pose: Float64Array,
): PathRun {
  let run = runs.get(cameraId);
  if (run === undefined) {
    const from = new Float64Array(STEP_VALUES);
    run = { cameraId, data, segment: -1, from, reached: 0, ends: false };
    runs.set(cameraId, run);
  }
  if (run.segment !== segment || run.data !== data) {
    run.data = data;
    run.segment = segment;
    run.from.set(pose);
    const before = data.waypoints[segment - 1]?.position;
    if (before !== undefined) {
      run.from[0] = before.x;
      run.from[1] = before.y;
      run.from[2] = before.z;
    }
  }
  return run;
}

/**
 * Turns `pose[PROGRESS]` into the share of the way, by the curve of `easing`. An unknown name is
 * linear. In the array: no number is boxed to call it.
 */
function ease(easing: EasingName | undefined, pose: Float64Array): void {
  const t = pose[PROGRESS] ?? 0;
  if (easing === "easeIn" || easing === "easeInQuad") pose[PROGRESS] = t * t;
  else if (easing === "easeOut" || easing === "easeOutQuad") pose[PROGRESS] = t * (2 - t);
  else if (easing === "easeInOut" || easing === "easeInOutQuad")
    pose[PROGRESS] = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
  else if (easing === "easeInCubic") pose[PROGRESS] = t * t * t;
  else if (easing === "easeOutCubic") pose[PROGRESS] = (t - 1) ** 3 + 1;
  else if (easing === "easeInOutCubic")
    pose[PROGRESS] = t < 0.5 ? 4 * t * t * t : 1 - (2 - 2 * t) ** 3 / 2;
}

function between(from: number, to: number, share: number): number {
  return share >= 1 ? to : from + (to - from) * share;
}

function turned(from: number, to: number, share: number): number {
  return share >= 1 ? to : from + wrapAngle(to - from) * share;
}

/** Writes into `pose` what `wp` sets at `pose[PROGRESS]` of its segment: at 1, its exact values. */
export function writeSegment(
  pose: Float64Array,
  from: Float64Array,
  wp: CameraWaypoint,
  orthographic: boolean,
): void {
  if ((pose[PROGRESS] ?? 0) < 1) ease(wp.easing, pose);
  const share = pose[PROGRESS] ?? 0;
  const { position, rotation } = wp;
  pose[0] = between(from[0] ?? 0, position.x, share);
  pose[1] = between(from[1] ?? 0, position.y, share);
  pose[2] = between(from[2] ?? 0, position.z, share);
  if (rotation !== undefined && wp.lookAt === undefined) {
    pose[3] = turned(from[3] ?? 0, rotation.x, share);
    pose[4] = turned(from[4] ?? 0, rotation.y, share);
    pose[5] = turned(from[5] ?? 0, rotation.z, share);
  }
  const lens = orthographic ? wp.zoom : wp.fov;
  if (lens !== undefined) pose[6] = between(from[6] ?? 0, lens, share);
}

/** The calls of one engine: `end` queues them during a pass, `tell` runs them once it is over. */
export function createPathCalls(
  engine: GwenPluginEngine,
  { paths, runs }: CameraStores,
  hasPath: (cameraId: EntityId) => boolean,
) {
  const reached: PathRun[] = [];
  let failed: { error: unknown } | undefined;

  // A call can stop or replace a path, and destroy a camera: asked again before each call.
  const plays = (run: PathRun, data: CameraPathData): boolean =>
    runs.get(run.cameraId) === run && paths.get(run.cameraId) === data && hasPath(run.cameraId);

  /** Keeps the first error for `tell`, and reports the others. */
  const attempt = (call: () => void): void => {
    try {
      call();
    } catch (error) {
      if (failed === undefined) failed = { error };
      else {
        engine.errors.emit({
          level: "error",
          code: CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
          message: String(error),
          source: "CameraSystem",
          error,
        });
      }
    }
  };

  const tellRun = (run: PathRun): void => {
    const { cameraId, data } = run;
    if (!plays(run, data)) return;
    attempt(() => data.opts.onWaypoint?.(run.reached));
    if (!run.ends || !plays(run, data)) return;
    // Out before `onComplete`: a path that it starts is kept.
    paths.delete(cameraId);
    runs.delete(cameraId);
    engine.removeComponent(cameraId, CameraPath);
    attempt(() => data.opts.onComplete?.());
  };

  return {
    /** Closes the segment of `run`. Returns the waypoint it goes to next, -1 for none. */
    end(run: PathRun): number {
      const { data, segment } = run;
      const count = data.waypoints.length;
      const ends = segment + 1 >= count && !data.opts.loop;
      run.segment = -1;
      data.elapsed = 0;
      if (ends || data.opts.onWaypoint) {
        run.reached = segment;
        run.ends = ends;
        reached.push(run);
      }
      return ends ? -1 : (segment + 1) % count;
    },
    tell(): { error: unknown } | undefined {
      if (reached.length === 0) return undefined;
      for (const run of reached) tellRun(run);
      reached.length = 0;
      const first = failed;
      failed = undefined;
      return first;
    },
  };
}
