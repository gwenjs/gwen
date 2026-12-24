/** @file `useSelf()`: the actor of a factory ends itself. */

import { GwenContextError, GwenContextErrorCodes } from "../../engine/context.js";
import type { EntityId } from "../../engine/engine-api";
import { _actorCtx, actorTablesFor } from "./actor-context";
import { hasEnded } from "./end-actor";

/** The actor of the factory that called `useSelf()`. @internal */
export interface ActorSelf {
  /** The entity id of the actor. */
  readonly id: EntityId;
  /**
   * End the actor, its children with it. In its factory, the end runs when the factory returns.
   * A second call in the same frame does nothing. A call once the life is over does nothing
   * either, and a dev build warns. After `engine.stop()` it does nothing. Needs no `this`.
   */
  release(): void;
}

/** The frame in which each instance released itself, shared by all its handles. */
const releasedAt = new WeakMap<object, number>();

/**
 * The handle of the actor whose factory is running.
 *
 * @returns Its id and its `release()`.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` when no actor factory is running.
 * @internal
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
    if (releasedAt.get(instance) === engine.frameCount) return;
    // A pool keeps the instance of a sleeping slot, its scope paused.
    if (hasEnded(instance) || (tables.poolRelease.has(id) && instance._scope.pausedOnItsOwn)) {
      if (__GWEN_DEV__) {
        engine.logger
          .child(`actor:${actorName}`)
          .warn(
            `[useSelf] release() of "${actorName}" ${id} does nothing: that life is already over.`,
            { actorName, entityId: String(id) },
          );
      }
      return;
    }
    releasedAt.set(instance, engine.frameCount);
    // The owner of the entity runs the `despawn` of the actor, with this engine current.
    engine.destroyEntity(id);
  }

  return { id, release };
}
