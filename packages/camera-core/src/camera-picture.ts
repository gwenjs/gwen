/** @file For a picture with no pass: what stands, what each viewport shows, what is left to push. */

import { useComponentLookup } from "#gwen/system";
import {
  entityGeneration,
  entityIndex,
  type EntityId,
  type TransformSample2D,
  type TransformSample3D,
} from "@gwenjs/schema";
import type { CameraManager, CameraState } from "@gwenjs/renderer-core";
import { cameraHistoryOf } from "@gwenjs/renderer-core/internal";
import { uncheckedAt } from "@gwenjs/kit";
import { Camera, FollowTarget } from "./components.js";
import { EMPTY_REFERENCE, readsTransform3D } from "./follow.js";
import { CameraTargetStatus, type CameraTargetReader } from "./target-reader.js";
import type { CameraStores, KeptCamera } from "./camera-stores.js";

/** Call in the setup of the system: it makes component lookups. */
export function useCameraPicture(
  cameras: CameraManager,
  stores: CameraStores,
  targets: CameraTargetReader,
  pose2D: TransformSample2D,
  pose3D: TransformSample3D,
) {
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

  return {
    startPass(): void {
      passed = true;
      standing = 0;
    },

    push(
      id: EntityId,
      state: CameraState,
      atPicture: boolean,
      jumped: boolean,
      shake: Float64Array,
    ): void {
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
  };
}
