/** @file What stands, what each viewport shows, what is left to push, what a read is given. */

import { useEngine } from "#gwen/core";
import { useComponentLookup } from "#gwen/system";
import {
  entityGeneration,
  entityIndex,
  type EntityId,
  type TransformSample2D,
  type TransformSample3D,
} from "@gwenjs/schema";
import type { CameraManager, CameraState, ViewportManager } from "@gwenjs/renderer-core";
import { CameraManagerImpl, cameraHistoryOf } from "@gwenjs/renderer-core/internal";
import { uncheckedAt } from "@gwenjs/kit";
import { Camera, FollowTarget } from "./components.js";
import { EMPTY_REFERENCE, readsTransform3D } from "./follow.js";
import { CameraTargetStatus, type CameraTargetReader } from "./target-reader.js";
import type { CameraStores, KeptCamera } from "./camera-stores.js";

/** Not on `CameraErrorCodes`, like the other warnings: see `errors.table.json`. */
const CameraPictureErrorCodes = { NO_ACTIVE_CAMERA: "CAMERA:NO_ACTIVE_CAMERA" } as const;

/** One pass of `CameraSystem`. */
type CameraPass = (
  atPicture: boolean,
  dt: number,
  realDt: number,
  simSeed: number,
  realSeed: number,
) => void;

/** The cameras of the moment at each use: a game may keep it, and loop on it while it asks again. */
function liveMap(cameras: CameraManagerImpl): ReadonlyMap<string, CameraState> {
  const now = () => (cameras.inStep ? cameras.give() : cameras.getAll());
  const map: ReadonlyMap<string, CameraState> = {
    get size() {
      return now().size;
    },
    get: (viewportId) => now().get(viewportId),
    has: (viewportId) => now().has(viewportId),
    forEach: (each, self) => now().forEach((state, id) => each.call(self, state, id, map)),
    entries: () => now().entries(),
    keys: () => now().keys(),
    values: () => now().values(),
    [Symbol.iterator]: () => now()[Symbol.iterator](),
  };
  return map;
}

/** Call in the setup of the system: it makes component lookups. */
export function useCameraPicture(
  cameras: CameraManager,
  stores: CameraStores,
  targets: CameraTargetReader,
  pose2D: TransformSample2D,
  pose3D: TransformSample3D,
) {
  const engine = useEngine("CameraSystem");
  const { viewports } = stores;
  const history = cameraHistoryOf(cameras);
  const cameraLookup = useComponentLookup(Camera);
  const followLookup = useComponentLookup(FollowTarget);
  // The first `standing` entries stand: a pass starts over and allocates nothing.
  const pushed: EntityId[] = [];
  const states: CameraState[] = [];
  let standing = 0;
  // With an adjuster: what a picture needs to write the camera of each entry again.
  const kept: (KeptCamera | undefined)[] = [];
  // The viewports a picture pushes to: the state the system showed there, null when it did not.
  const taking = new Map<string, CameraState | null>();
  // The states that cut the history of their viewport, if it shows them when the push ends.
  const cuts = new Set<CameraState>();
  // The lanes of each camera looked up: `entityIndex` allocates.
  const refs = new Map<EntityId, { index: number; generation: number }>();
  let passed = false;
  // Set with `ask`: the system of the last pass answers, its states are those of the store.
  let lead = (): void => {};
  // The cameras a read is given. `readInStep` is set while its pass fills them: true in a step,
  // false between two frames.
  let asked = new CameraManagerImpl();
  let readInStep: boolean | undefined;
  // A pass is open: a read in it opens none, and is given the store as it is.
  let open = false;
  let stale = false;
  // The viewports that already warned of a lost camera (dev only): once per viewport and engine.
  const warnedNoCamera = new Set<string>();

  function stands(id: EntityId): boolean {
    const at = pushed.indexOf(id);
    return at >= 0 && at < standing;
  }

  function refOf(id: EntityId) {
    let ref = refs.get(id);
    if (ref === undefined) {
      ref = { index: entityIndex(id), generation: entityGeneration(id) };
      refs.set(id, ref);
    }
    return ref;
  }

  /** The row of `id` in `cameraLookup`, -1 unless it is awake, active and not an XR camera. */
  function liveRow(id: EntityId): number {
    if (!viewports.has(id)) return -1; // destroyed: `refOf` would keep it again
    const ref = refOf(id);
    const at = cameraLookup.locate(ref.index, ref.generation);
    if (at < 0) return -1;
    const cam = cameraLookup.columns;
    const live = uncheckedAt(cam.active, at) === 1 && uncheckedAt(cam.projectionType, at) !== 2;
    return live ? at : -1;
  }

  // A destroyed, sleeping or inactive camera's state gives way; awake again, it is pushed again.
  function giveWay(at: number): void {
    if (liveRow(uncheckedAt(pushed, at)) >= 0) return;
    uncheckedAt(states, at).priority = -Infinity;
    standing -= 1;
    pushed[at] = uncheckedAt(pushed, standing);
    states[at] = uncheckedAt(states, standing);
    const freed = kept[at]; // swapped: two entries never share one
    kept[at] = kept[standing];
    kept[standing] = freed;
  }

  const notePushable = (viewportId: string, id: EntityId): void => {
    if (taking.has(viewportId) || stands(id)) return;
    const at = liveRow(id);
    if (at < 0) return;
    const cam = cameraLookup.columns;
    const projectionType = uncheckedAt(cam.projectionType, at);
    const { index, generation } = refOf(id);
    const noPlace = uncheckedAt(cam.noPlace, at) === 1;
    const followAt = noPlace ? followLookup.locate(index, generation) : -1;
    if (followAt >= 0) {
      const follow = followLookup.columns;
      const target = uncheckedAt(follow.entityId.index, followAt);
      const targetGeneration = uncheckedAt(follow.entityId.generation, followAt);
      if (target !== EMPTY_REFERENCE || targetGeneration !== EMPTY_REFERENCE) {
        const status = readsTransform3D(uncheckedAt(follow.source, followAt), projectionType)
          ? targets.read3D(target, targetGeneration, pose3D)
          : targets.read2D(target, targetGeneration, pose2D);
        if (status !== CameraTargetStatus.Ok) return; // no place and no pose to take one
      }
    }
    const state = cameras.get(viewportId);
    const shown = state === undefined ? -1 : states.indexOf(state);
    const ours = shown >= 0 && shown < standing;
    taking.set(viewportId, ours ? uncheckedAt(states, shown) : null);
    if (ours) giveWay(shown);
  };

  const noteNew = (_viewportId: string, id: EntityId): void => {
    if (!stands(id) && liveRow(id) >= 0) stale = true;
  };

  // A removed system leaves its states in the store with no priority: they answer no more.
  const noteLeft = (state: CameraState): void => {
    if (state.priority === -Infinity) stale = true;
  };

  /**
   * False when the store answers a read as it is: every live camera was pushed, and none it shows
   * is gone. Else it readies the store of the read, which the next pass fills.
   */
  function startRead(store: CameraManagerImpl): boolean {
    stale = false;
    for (let at = 0; at < standing; at += 1) {
      if (liveRow(uncheckedAt(pushed, at)) < 0) stale = true;
    }
    if (!stale) viewports.forEach(noteNew);
    store.give().forEach(noteLeft); // a pass is open: the store itself, and nothing is allocated
    if (!stale) return false;
    asked = new CameraManagerImpl(); // a new map: a loop on the last one ends
    // The camera of another provider stays. The pass gives those of the system again.
    for (const [viewportId, state] of cameras.getAll()) {
      const at = states.indexOf(state);
      if ((at < 0 || at >= standing) && state.priority !== -Infinity) asked.set(viewportId, state);
    }
    return true;
  }

  return {
    /** Answers the reads of `cameras` with `pass`, until the returned call. */
    answerReads(pass: CameraPass): () => void {
      if (!(cameras instanceof CameraManagerImpl)) return () => {};
      cameras.live = liveMap(cameras);
      const ask = (inStep: boolean) => {
        // During a render, the picture gave them.
        if (open || engine.frame.rendering) return undefined;
        open = true;
        try {
          if (!startRead(cameras)) return undefined;
          readInStep = inStep;
          const { time } = engine;
          // Whether the next step has time: a follow with no delay moves only then.
          const ticks = inStep ? time.deltaTime > 0 : !time.simulationPaused && time.timeScale > 0;
          pass(true, ticks ? 1 : 0, 1, 0, 0);
          return asked.getAll();
        } finally {
          readInStep = undefined;
          open = false;
        }
      };
      cameras.asks.unshift(ask); // before its first pass, it answers only when alone
      lead = () => {
        const { asks } = cameras;
        if (asks.at(-1) !== ask) asks.push(...asks.splice(asks.indexOf(ask), 1));
      };
      return () => {
        cameras.asks.splice(cameras.asks.indexOf(ask), 1); // its own: a newer one may answer
        for (let at = 0; at < standing; at += 1) uncheckedAt(states, at).priority = -Infinity;
      };
    },

    /** In the pass of a read: whether it is in a step. Else undefined. */
    readStep(): boolean | undefined {
      return readInStep;
    },

    startPass(): void {
      lead();
      open = true;
      passed = true;
      standing = 0;
    },

    /** Also when the pass threw: the next one runs. */
    endPass(): void {
      open = false;
    },

    push(
      id: EntityId,
      state: CameraState,
      atPicture: boolean,
      jumped: boolean,
      shake: Float64Array,
    ): void {
      if (readInStep !== undefined) return asked.set(state.viewportId, state);
      cameras.set(state.viewportId, state);
      kept[standing] = stores.pictureAdjust?.keep(kept[standing], state, shake);
      if (atPicture || jumped) cuts.add(state);
      pushed[standing] = id;
      states[standing] = state;
      standing += 1;
    },

    // `true` when `id` stands. It competes again, as at a step, where a picture takes a viewport.
    replay(id: EntityId): boolean {
      const at = pushed.indexOf(id);
      if (at < 0 || at >= standing) return false;
      const state = uncheckedAt(states, at);
      if (readInStep !== undefined) {
        asked.set(state.viewportId, state);
        return true;
      }
      const before = taking.get(state.viewportId);
      if (before) {
        cameras.set(state.viewportId, state);
        if (state !== before) {
          cuts.add(state);
          stores.pictureAdjust?.repeat(kept[at], id, state, cameraLookup, refOf(id));
        }
      }
      return true;
    },

    end(): void {
      if (cuts.size === 0) return;
      for (const state of cuts) {
        if (cameras.get(state.viewportId) === state) history.forget(state.viewportId);
      }
      cuts.clear();
    },

    needsPush(): boolean {
      if (passed) {
        passed = false;
        return false;
      }
      if (taking.size > 0) taking.clear();
      viewports.forEach(notePushable);
      return taking.size > 0;
    },

    forget(id: EntityId): void {
      refs.delete(id);
    },

    /** Dev only: once per viewport, and only while the viewport still exists. */
    warnLost(viewportId: string, registered: ViewportManager): void {
      if (__GWEN_DEV__) {
        if (registered.get(viewportId) !== undefined && !warnedNoCamera.has(viewportId)) {
          warnedNoCamera.add(viewportId);
          engine.logger.warn(
            `Viewport "${viewportId}" has no active camera any more: the scene that is shown made none. 2D layers fall back to world (0, 0) at the centre with zoom 1; a 3D surface draws nothing.`,
            {
              code: CameraPictureErrorCodes.NO_ACTIVE_CAMERA,
              hint: "Call use2DCamera() or use3DCamera() in the scene, or ignore this for a scene with no world (a menu). Listen to camera:deactivate to react.",
            },
          );
        }
      }
    },
  };
}
