/**
 * @file GwenProvides and GwenRuntimeHooks augmentations for @gwenjs/physics3d.
 *
 * This file contains only TypeScript declaration merging — no runtime code.
 * Importing any symbol from `@gwenjs/physics3d` automatically augments
 * `@gwenjs/schema` with typed physics service keys and hooks.
 */

import type { Physics3DConfig } from "./types/config";
import type { Physics3DPluginHooks } from "./types/events";
import type { Physics3DAPI } from "./types/api";

/**
 * Physics 3D service slot in the engine's provide/inject registry.
 * Available after `engine.use(physics3dPlugin())` completes setup.
 *
 * @example
 * ```typescript
 * const api = engine.inject('physics3d') // typed as Physics3DAPI
 * ```
 */
export interface Physics3DProvides {
  physics3d: Physics3DAPI;
}

declare module "@gwenjs/schema" {
  /** The root entry does not load module.ts; this keeps the config key typed for a root-only import. */
  interface GwenModuleOptions {
    /** Options for `@gwenjs/physics3d`. Configure gravity and physics quality. */
    physics3d?: Physics3DConfig;
  }

  interface GwenProvides {
    physics3d: Physics3DProvides["physics3d"];
  }

  /**
   * Physics 3D runtime hooks augmenting the engine hook bus.
   * `physics:collision` and `physics:sensor:changed` come from `@gwenjs/physics-core`.
   *
   * @example
   * ```typescript
   * engine.hooks.hook('physics:collision', (contacts) => { … })
   * engine.hooks.hook('physics:sensor:changed', (entityId, sensorId, state) => { … })
   * engine.hooks.hook('physics3d:body-disabled', ({ entity, reason }) => { … })
   * ```
   */
  interface GwenRuntimeHooks extends Physics3DPluginHooks {}
}
