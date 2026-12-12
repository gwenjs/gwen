import { _currentActor } from "../../system/runtime/use-component";
import { _actorCtx } from "./actor-context";
import type { ActorContext } from "./define-actor";

/**
 * Runs `fn` with `ctx` as the current actor, in the actor slot and in the system-layer slot
 * that `useComponent(def)` reads.
 * @internal
 */
export function runInActor<R>(ctx: ActorContext, fn: () => R): R {
  return _actorCtx.run(ctx, () => _currentActor.run(ctx, fn));
}
