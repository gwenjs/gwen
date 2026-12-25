/**
 * @file RFC-009 — GwenProvides and GwenRuntimeHooks
 * augmentations for @gwenjs/physics2d.
 *
 * This file contains only TypeScript declaration merging — no runtime code.
 * Importing any symbol from `@gwenjs/physics2d` automatically augments
 * `@gwenjs/schema` with the physics service key and the runtime hooks.
 */

import type { PhysicsDebug2D } from "@gwenjs/schema";
import type { Physics2DAPI, Physics2DPluginHooks } from "./types/index";

/**
 * Physics 2D service slot in the engine's provide/inject registry.
 * Available after `engine.use(physics2dPlugin())` completes setup.
 *
 * @example
 * ```typescript
 * const api = engine.inject('physics2d') // typed as Physics2DAPI
 * ```
 */
export interface Physics2DProvides {
  physics2d: Physics2DAPI;
}

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DProvides["physics2d"];
    /** The colliders of the world. Dev builds only: `tryInject` gives `undefined` in production. */
    "physics2d:debug": PhysicsDebug2D;
  }

  /**
   * Physics 2D runtime hooks augmenting the engine hook bus.
   * `physics:collision` and `physics:sensor:changed` come from `@gwenjs/physics-core`.
   *
   * @example
   * ```typescript
   * engine.hooks.hook('physics:collision', (contacts) => { … })
   * engine.hooks.hook('physics:sensor:changed', (entityId, sensorId, state) => { … })
   * engine.hooks.hook('physics2d:body-disabled', ({ entity, reason }) => { … })
   * ```
   */
  interface GwenRuntimeHooks extends Physics2DPluginHooks {}
}
