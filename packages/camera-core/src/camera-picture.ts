/**
 * @file For a picture with no pass: the states that stand, the camera each viewport shows, and
 * whether one is left to push. It walks no query: with nothing to push it allocates nothing.
 */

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

/** Call in the setup of the system: it makes component lookups. */
export function useCameraPicture(
  cameras: CameraManager,
  viewports: ReadonlyMap<EntityId, string>,
  targets: CameraTargetReader,
  pose2D: TransformSample2D,
  pose3D: TransformSample3D,
) {
  const history = cameraHistoryOf(cameras);
  const cameraLookup = useComponentLookup(Camera);
  const followLookup = useComponentLookup(FollowTarget);
  // The first `standing` entries stand: a pass starts over and allocates nothing.
  const pushed: EntityId[] = [];
  let standing = 0;
  // Per viewport, the state the system pushed last and its camera.
  const owners = new Map<string, { id: EntityId; state: CameraState }>();
  // The viewports a pass shows a camera on that just took its first place: no blend there.
  const cuts = new Set<string>();
  // The lanes of each camera looked up: `entityIndex` allocates.
  const refs = new Map<EntityId, { index: number; generation: number }>();
  let canPush = false;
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
    const ref = refOf(id);
    const at = cameraLookup.locate(ref.index, ref.generation);
    if (at < 0 || !viewports.has(id)) return -1;
    const cam = cameraLookup.columns;
    const live = uncheckedAt(cam.active, at) === 1 && uncheckedAt(cam.projectionType, at) !== 2;
    return live ? at : -1;
  }

  /**
   * Before a picture pushes to `viewportId`: the state of a camera that is destroyed, asleep or
   * inactive gives way, whatever its priority. It no longer stands: awake again, it is pushed again.
   */
  function giveWay(viewportId: string): void {
    const owner = owners.get(viewportId);
    if (owner === undefined || cameras.get(viewportId) !== owner.state) return;
    if (liveRow(owner.id) >= 0) return;
    owner.state.priority = -Infinity;
    if (!stands(owner.id)) return;
    standing -= 1;
    pushed[pushed.indexOf(owner.id)] = uncheckedAt(pushed, standing);
  }

  /** Sets `canPush` when a picture would push `id`, by the rules of the system. */
  const notePushable = (_viewportId: string, id: EntityId): void => {
    if (canPush || stands(id)) return;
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
    canPush = true;
  };

  return {
    stands,

    /** A pass starts over: nothing stands. */
    startPass(): void {
      passed = true;
      standing = 0;
    },

    /**
     * Pushes the state of `id`. A picture cuts the history of a viewport that now shows it; a pass
     * notes the cut of a camera that `jumped`, for `endPass`.
     */
    push(id: EntityId, state: CameraState, atPicture: boolean, jumped: boolean): void {
      const { viewportId } = state;
      if (atPicture) giveWay(viewportId);
      cameras.set(viewportId, state);
      pushed[standing] = id;
      standing += 1;
      if (cameras.get(viewportId) !== state) return; // hidden: it cuts nothing
      const owner = owners.get(viewportId);
      if (owner === undefined) owners.set(viewportId, { id, state });
      else {
        owner.id = id;
        owner.state = state;
      }
      if (atPicture) history.forget(viewportId);
      else if (jumped) cuts.add(viewportId);
      else if (cuts.size > 0) cuts.delete(viewportId);
    },

    /** Cuts the history where the pass showed a jump, before the render host records its step. */
    endPass(): void {
      if (cuts.size === 0) return;
      for (const viewportId of cuts) history.forget(viewportId);
      cuts.clear();
    },

    /** At a picture: `true` when no pass ran since the last one and a camera can be pushed. */
    needsPush(): boolean {
      if (passed) {
        passed = false;
        return false;
      }
      canPush = false;
      viewports.forEach(notePushable);
      return canPush;
    },

    /** A destroyed camera. */
    forget(id: EntityId): void {
      refs.delete(id);
    },
  };
}
