import { _currentActor } from "../../context/current-actor";
import { uncheckedAt } from "@gwenjs/kit";
import { _actorCtx } from "./actor-context";
import { hasEnded } from "./end-actor";
import type { ActorContext } from "./define-actor";
import type { ActorInstance } from "./types";

// The layers under this one read the actor slot here: `useComponent(def)`, timers, sequences.
_currentActor.slot = _actorCtx;

/** The contexts an `enter` or an `exit` of `useStates()` runs in: no factory runs there. @internal */
export const _inState = /* @__PURE__ */ new WeakSet<ActorContext>();

/**
 * Runs `fn` with `ctx` as the current actor.
 * @internal
 */
export function runInActor<R>(ctx: ActorContext, fn: () => R): R {
  return _actorCtx.run(ctx, fn);
}

/**
 * Runs the `onFactoryEnd` callbacks of `instance` in order, once, with no current actor: an actor
 * spawned by another factory does not see that actor. The first throw stops the next
 * ones, and so does the end of the actor.
 * @internal
 */
export function runFactoryEnd(instance: Pick<ActorInstance<unknown>, "_factoryEnd">): void {
  const callbacks = instance._factoryEnd;
  if (callbacks === undefined) return;
  instance._factoryEnd = undefined;
  _actorCtx.run(null, () => {
    for (let i = 0; i < callbacks.length && !hasEnded(instance); i++) {
      uncheckedAt(callbacks, i)();
    }
  });
}
