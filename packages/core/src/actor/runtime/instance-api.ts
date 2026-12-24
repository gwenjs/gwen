import { ActorErrorCodes } from "../../errors.generated";
import { GwenActorError } from "../../core/error-classes/actor";
import { isChunkLoopFlushing } from "../../engine/engine-internals";
import type { ActorInstance } from "./types";

import type { GwenEngineHooksFacet, GwenEngineStatsFacet } from "../../engine/types/engine";

type EngineParts1 = GwenEngineHooksFacet & GwenEngineStatsFacet;

/**
 * Reads the public API of an actor instance.
 *
 * `ActorInstance.api` is `undefined` until the factory has returned, and stays `undefined` for
 * a factory that returns nothing. The public handle types call that case `void`. This is the
 * one place that narrows it, so callers keep the same value they read before.
 *
 * @param instance - Instance to read, or `undefined` when the entity has no instance here.
 * @returns The stored API, or `undefined` typed as `API`.
 * @internal
 */
export function instanceApi<API>(instance: ActorInstance<API> | undefined): API {
  return instance?.api as API; // boundary: the result is undefined when the entity has no instance here, before the factory returns, and when it returns nothing, while the handle types promise API in each case
}

/**
 * Reads the public API of an actor instance whose factory may still wait for an open chunk loop.
 *
 * A reader whose type promises the API calls this instead of {@link instanceApi}.
 *
 * @param instance - Instance to read, or `undefined` when the entity has no instance here.
 * @param actorName - Name of the actor, shown in the error.
 * @param composable - Composable named in the error.
 * @returns The stored API, or `undefined` typed as `API` (see {@link instanceApi}).
 * @throws {GwenActorError} `CORE:ACTOR_SPAWN_PENDING` while the factory waits for the outermost
 *   chunk loop to close.
 * @internal
 */
export function pendingSafeApi<API>(
  instance: ActorInstance<API> | undefined,
  actorName: string,
  composable: string,
): API {
  if (instance?._pending === true) {
    throw new GwenActorError(
      ActorErrorCodes.SPAWN_PENDING,
      `"${actorName}" is pending: read its api after the chunk loop.`,
      {
        composable,
        hint: __GWEN_DEV__
          ? "The factory runs when the outermost chunk loop closes. Read the api after the loop; moveTo() and despawn() work before."
          : undefined,
      },
    );
  }
  return instanceApi(instance);
}

/**
 * True while an actor sleeps: its pool released it, or its own scope was paused, and nothing
 * resumed it since. A scene that is covered or asleep does not make it true. No WASM call.
 *
 * @param instance - Instance to test.
 * @internal
 */
export function isAsleep<API>(instance: ActorInstance<API>): boolean {
  return instance._scope.pausedOnItsOwn;
}

/**
 * True when a walk over the instances of `engine` skips this one: its factory has not returned
 * while the outermost chunk loop runs the deferred factories. The sync path registers an instance
 * after its factory, so a factory or an `onStart` never lists itself or a later sibling.
 * While a loop is open in user code, the walk does not skip and {@link pendingSafeApi} throws.
 *
 * @param instance - Instance met by the walk.
 * @param engine - Engine whose instances are walked.
 * @internal
 */
export function isPendingSkipped<API>(instance: ActorInstance<API>, engine: EngineParts1): boolean {
  return instance._pending && isChunkLoopFlushing(engine);
}
