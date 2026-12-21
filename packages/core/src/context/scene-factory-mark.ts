/**
 * @file The mark of a running scene factory. The scene start sets it around the factory call; the
 * actor layer reads it. It lives here, in the kernel, below both, because the actor layer must not
 * import scene and the kernel must not import `engine/`.
 *
 * @module
 */

import { CoreErrorCodes } from "../errors.generated.js";
import { GwenActorError } from "../core/error-classes/actor.js";

let running: string | null = null;

/** Run `factory`, the factory of the scene named `sceneName`, with the mark set. Re-entrant. */
export function runSceneFactory<R>(sceneName: string, factory: () => R): R {
  const previous = running;
  running = sceneName;
  try {
    return factory();
  } finally {
    running = previous;
  }
}

/** The name of the scene whose factory runs now, or `null` outside a scene factory. */
export function sceneFactoryRunning(): string | null {
  return running;
}

/**
 * Run `fn` with the mark cleared: a system factory run by the `_discover()` pass of `useSystem` is
 * not a scene factory. Re-entrant: the mark is restored when `fn` returns or throws.
 */
export function outsideSceneFactory<R>(fn: () => R): R {
  const previous = running;
  running = null;
  try {
    return fn();
  } finally {
    running = previous;
  }
}

/**
 * Refuse an actor creation while a scene factory runs: the actors of a scene are installed after
 * its factory ran. A call that only returns a handle does not need this guard.
 *
 * @param composable - The call that creates, for the error details: `Actor.spawn`, `ActorPool.acquire`.
 * @throws {GwenActorError} `CORE:SCENE_SPAWN_IN_FACTORY` when a scene factory runs.
 */
export function assertNotInSceneFactory(composable: string): void {
  if (running === null) return;
  throw new GwenActorError(
    CoreErrorCodes.SCENE_SPAWN_IN_FACTORY,
    `Scene "${running}" created an actor in its factory. Create actors from onEnter().`,
    { composable },
  );
}
