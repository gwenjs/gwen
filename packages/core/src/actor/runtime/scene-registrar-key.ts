import type { GwenPlugin } from "../../engine/engine-types";

/**
 * Service key used with `engine.provide()` and `engine.inject()` for the scene registrar.
 * It lives in the actor layer: `useActor` reads it, and the scene layer provides it.
 * @internal
 */
export const SCENE_REGISTRAR_KEY = "scene:registrar" as const;

/**
 * Plugin registration service provided by the scene module.
 *
 * Consumers (`useActor`, `useActorPool`) call `register()` to declare a plugin
 * dependency on the current scene. The registrar is idempotent — registering
 * the same plugin twice is a no-op (identity check via `===`).
 */
export interface SceneRegistrar {
  /**
   * Register a plugin with the current scene context.
   *
   * Idempotent — registering the same plugin object twice changes nothing.
   * Safe to call from inside a `defineScene()` factory or during the
   * `_discover()` pass of a `defineSystem()`.
   *
   * @param plugin - The plugin to register.
   */
  register(plugin: GwenPlugin): void;
}

// Augment GwenProvides so engine.inject('scene:registrar') is fully typed. The key file loads it
// for every consumer of the key.
declare module "@gwenjs/schema" {
  interface GwenProvides {
    "scene:registrar": SceneRegistrar;
  }
}
