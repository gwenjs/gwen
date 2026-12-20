/**
 * @file The mark of a running scene factory. The scene start sets it around the factory call; the
 * actor layer reads it. It lives here, below both, because the actor layer must not import scene.
 *
 * @module
 */

import { ContextSlot } from "../engine/context-slot.js";

const running = new ContextSlot<string>();

/** Run `factory`, the factory of the scene named `sceneName`, with the mark set. Re-entrant. */
export function runSceneFactory<R>(sceneName: string, factory: () => R): R {
  return running.run(sceneName, factory);
}

/** The name of the scene whose factory runs now, or `null` outside a scene factory. */
export function sceneFactoryRunning(): string | null {
  return running.get();
}
