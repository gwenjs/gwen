/**
 * Service key used with `engine.provide()` and `engine.inject()` for the scene registrar.
 * It lives in the actor layer: `useActor` reads it, and the scene layer provides it.
 * @internal
 */
export const SCENE_REGISTRAR_KEY = "scene:registrar" as const;
