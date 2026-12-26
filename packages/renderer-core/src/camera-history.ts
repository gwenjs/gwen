/**
 * @file CameraHistory — the last two fixed-step states of each camera, kept per engine.
 *
 * The render host copies the state of every camera once per fixed step, after the camera
 * plugin pushed it. `writeCameraViews` and `readCameraPose` blend the two copies at
 * `frame.alpha`. Nothing rotates per render. A camera that is new, or that came back after a
 * step without it or after a `camera:switch`, has the same state as previous and current: its
 * first render snaps. An orthographic camera that moved more than a quarter of the view in
 * the last step is not blended either. Its zoom is blended with the pose, by the size of the view.
 *
 * One history per `cameraManager`, so one per engine. It is looked up by that service
 * object in a `WeakMap`: the entry goes away with the engine and is never shared.
 */

import type { CameraState, EngineFrame, GwenPluginEngine } from "@gwenjs/schema";

const TAU = Math.PI * 2;

/**
 * The pose a camera is drawn with: x y z, the euler angles x y z in radians, then the zoom, 1 for
 * a perspective camera.
 */
export type CameraPose = readonly [number, number, number, number, number, number, number];

type Pose = [number, number, number, number, number, number, number];

/**
 * Write the pose of `state` at `at` in `to`. A perspective camera has zoom 1 in the drawn pose, at
 * 0, and zoom 0 in the history, at 7: no zoom to blend with.
 */
function setPose(to: { [index: number]: number }, at: number, state: CameraState): void {
  const { position, rotation } = state.worldTransform;
  to[at] = position.x;
  to[at + 1] = position.y;
  to[at + 2] = position.z;
  to[at + 3] = rotation.x;
  to[at + 4] = rotation.y;
  to[at + 5] = rotation.z;
  to[at + 6] = state.projection.type === "perspective" ? +!at : state.projection.zoom;
}

/** The last two fixed-step states of every camera of one engine. */
export interface CameraHistory {
  /** Copy the state of every camera of this step. A camera missing from `states` is forgotten. */
  record(states: ReadonlyMap<string, CameraState>): void;
  /** Forget the camera of `id`: its next render snaps. */
  forget(id: string): void;
  /** Forget every camera: the next render of each one snaps. */
  clear(): void;
  /**
   * The pose to draw `state` with: the blend at `frame.alpha` of its last two steps, along the
   * shorter arc for rotation, or `state` itself. NaN reads 1. With `pixelPerfect`, x and y are
   * rounded. The array is reused by the next call.
   *
   * The zoom blends as the size of the view does, so linear in `1 / zoom`: a world point held at
   * one place on screen stays there. A zoom of 0 or less on either step is not blended.
   *
   * `width` and `height` are the CSS pixels of the viewport. An orthographic step of more than
   * a quarter of `width / zoom` on x, or of `height / zoom` on y, is a cut: `state` itself.
   * A size of 0 never cuts.
   */
  read(
    id: string,
    frame: EngineFrame,
    state: CameraState,
    width: number,
    height: number,
  ): CameraPose;
}

function createCameraHistory(): CameraHistory {
  // Per viewport: the previous pose (x y z, euler x y z, zoom), then the current one.
  const entries = new Map<string, Float64Array>();
  const pose: Pose = [0, 0, 0, 0, 0, 0, 0];
  return {
    record(states) {
      for (const id of entries.keys()) {
        if (!states.has(id)) entries.delete(id);
      }
      for (const [id, state] of states) {
        let entry = entries.get(id);
        if (entry === undefined) {
          entry = new Float64Array(14);
          entries.set(id, entry);
          setPose(entry, 7, state);
        }
        entry.copyWithin(0, 7);
        setPose(entry, 7, state);
      }
    },
    forget(id) {
      entries.delete(id);
    },
    clear() {
      entries.clear();
    },
    read(id, frame, state, width, height) {
      const entry = entries.get(id);
      let blends = false;
      // The state itself first: its zoom stays when the two steps give none to blend.
      setPose(pose, 0, state);
      // Only a fixed-step engine records, so a camera without an entry reads its raw state.
      if (entry !== undefined && frame.rendering) {
        blends = true;
        const alpha = frame.alpha;
        const factor = alpha < 0 ? 0 : alpha < 1 ? alpha : 1;
        // A move of `n` per step crosses a quarter of the view when `n * quarters` passes its size.
        // 0, so never, for a perspective camera and for a view of size 0.
        const quarters = width && height ? 4 * (entry[13] ?? 0) : 0;
        for (let i = 0; i < 7; i += 1) {
          const from = entry[i] ?? 0;
          const to = entry[i + 7] ?? 0;
          let delta = to - from;
          if (i > 2) delta -= TAU * Math.round(delta / TAU);
          else if (i < 2 && Math.abs(delta) * quarters > (i ? height : width)) blends = false;
          if (i < 6) pose[i] = from + delta * factor;
          else if (from > 0 && to > 0) pose[i] = from / (1 + (from / to - 1) * factor);
        }
      }
      if (!blends) setPose(pose, 0, state);
      if (state.pixelPerfect) {
        pose[0] = Math.round(pose[0]);
        pose[1] = Math.round(pose[1]);
      }
      return pose;
    },
  };
}

const histories = new WeakMap<object, CameraHistory>();

/** The history kept for `owner` (the `cameraManager` of an engine), created on the first call. */
export function cameraHistoryOf(owner: object): CameraHistory {
  const history = histories.get(owner) ?? createCameraHistory();
  histories.set(owner, history);
  return history;
}

/**
 * The pose `camera` is drawn with in this render: the one the view matrix of `writeCameraViews`
 * holds, blend, cut and whole pixels included. It is looked up by `camera.viewportId`. Outside a
 * render, with no fixed step or with no camera store, it is the state itself. It never throws.
 *
 * The tuple is reused: the next call overwrites it. Copy what you keep.
 *
 * @example
 * ```ts
 * engine.hooks.hook('engine:render', () => {
 *   const camera = engine.inject('cameraManager').get('main')
 *   if (!camera) return
 *   const [x, y] = readCameraPose(engine, camera)
 * })
 * ```
 */
export function readCameraPose(
  engine: Pick<GwenPluginEngine, "tryInject" | "frame">,
  camera: CameraState,
): CameraPose {
  const id = camera.viewportId;
  const screen = engine.tryInject("screenService");
  // `getOrCreateInfo` logs for a viewport that is not registered: ask for none.
  const pixels =
    screen && engine.tryInject("viewportManager")?.get(id)
      ? screen.getOrCreateInfo(id).pixels
      : undefined;
  // With no camera store nothing was recorded: the engine only keeps its own tuple.
  const history = cameraHistoryOf(engine.tryInject("cameraManager") ?? engine);
  return history.read(id, engine.frame, camera, pixels?.width ?? 0, pixels?.height ?? 0);
}
