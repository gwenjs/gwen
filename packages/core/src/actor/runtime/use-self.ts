/** @file `useSelf()`: the actor of a factory releases or ends itself. */

import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import type { EntityId } from "../../engine/engine-api";
import { _actorCtx, _poolOf, actorTablesFor } from "./actor-context";
import { hasEnded } from "./end-actor";

/** The actor of the factory that called `useSelf()`. */
export interface ActorSelf {
  /** The entity id of the actor. */
  readonly id: EntityId;
  /**
   * Give the actor back. From a pool it goes back at the end of the frame. With no pool, or once
   * that pool is removed, it ends now, its children with it; in its factory, when the factory
   * returns. A second call in the same life changes nothing. A call once the life is over (asleep
   * in its pool, or ended) does nothing, and a dev build warns. After `engine.stop()` it does
   * nothing. Needs no `this`.
   */
  release(): void;
}

/** The frame in which an actor with no pool ended itself: a repeat in that frame says nothing. */
const endedAt = new WeakMap<object, number>();

/**
 * The handle of the actor whose factory is running.
 *
 * The factory runs once per slot, so the handle is the same in every life of a pooled actor. A
 * call that a raw `setTimeout` makes once the slot is awake again releases the new life: use
 * `useTimer`, which the release cancels.
 *
 * @returns Its id and its `release()`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor factory is running.
 */
export function useSelf(): ActorSelf {
  const ctx = _actorCtx.get();
  if (ctx === null) {
    throw new GwenContextError(GwenContextErrorCodes.OUTSIDE_ACTOR_CONTEXT, "useSelf");
  }
  const { entityId: id, instance, engine } = ctx;
  const tables = actorTablesFor(engine);
  const actorName = tables.actors.get(id)?.name ?? "";

  function release(): void {
    // A stopped engine has nothing left to end.
    if ("closed" in engine.disposables && engine.disposables.closed) return;
    const pool = _poolOf.get(instance);
    // A pool keeps the instance of a sleeping slot, its scope paused.
    if (hasEnded(instance) || (pool !== undefined && instance._scope.pausedOnItsOwn)) {
      if (__GWEN_DEV__) {
        if (endedAt.get(instance) === engine.frameCount) return;
        engine.logger
          .child(`actor:${actorName}`)
          .warn(
            `[useSelf] release() of "${actorName}" ${id} does nothing: that life is already over.`,
            { actorName, entityId: String(id) },
          );
      }
      return;
    }
    if (pool?.(id)) return;
    endedAt.set(instance, engine.frameCount);
    // The owner of the entity runs the `despawn` of the actor, with this engine current.
    engine.destroyEntity(id);
  }

  return { id, release };
}
