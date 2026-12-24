import { _currentActor } from "../../system/runtime/use-component";
import { uncheckedAt } from "@gwenjs/kit";
import { _actorCtx } from "./actor-context";
import { hasEnded } from "./end-actor";
import type { ActorContext } from "./define-actor";
import type { ActorInstance } from "./types";

/**
 * Runs `fn` with `ctx` as the current actor, in the actor slot and in the system-layer slot
 * that `useComponent(def)` reads.
 * @internal
 */
export function runInActor<R>(ctx: ActorContext, fn: () => R): R {
  return _actorCtx.run(ctx, () => _currentActor.run(ctx, fn));
}

/**
 * Runs the `onFactoryEnd` callbacks of `instance` in order, once, with no current actor in either
 * slot: an actor spawned by another factory does not see that actor. The first throw stops the next
 * ones, and so does the end of the actor.
 * @internal
 */
export function runFactoryEnd(instance: Pick<ActorInstance<unknown>, "_factoryEnd">): void {
  const callbacks = instance._factoryEnd;
  if (callbacks === undefined) return;
  instance._factoryEnd = undefined;
  _actorCtx.run(null, () =>
    _currentActor.run(null, () => {
      for (let i = 0; i < callbacks.length && !hasEnded(instance); i++) {
        uncheckedAt(callbacks, i)();
      }
    }),
  );
}
