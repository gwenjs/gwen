/**
 * @file The mark of a running scene factory. The scene start sets it around the factory call; the
 * actor layer reads it. It lives here, in the kernel, below both, because the actor layer must not
 * import scene and the kernel must not import `engine/`.
 *
 * @module
 */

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
