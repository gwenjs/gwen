/**
 * @file RFC-009 — Composables for @gwenjs/physics2d.
 *
 * These composables must be called inside an active engine context:
 * - Inside `defineSystem()`
 * - Inside `engine.run(fn)`
 * - During a plugin lifecycle hook (setup, onUpdate, etc.)
 */

import { useEngine } from "#gwen/core";
import { GwenPluginNotFoundError } from "@gwenjs/schema";
import type { Physics2DAPI } from "./types/index";
// Type import: augments GwenProvides with 'physics2d'.
import type {} from "./augment";

// ─── usePhysics2D ─────────────────────────────────────────────────────────────

/**
 * Returns the Physics 2D API service registered by `physics2dPlugin()`.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * @returns The {@link Physics2DAPI} service instance.
 * @throws {GwenPluginNotFoundError} If `physics2dPlugin()` is not registered.
 *
 * @example
 * ```typescript
 * import { defineSystem, onUpdate } from '@gwenjs/core'
 * import { usePhysics2D } from '@gwenjs/physics2d'
 *
 * export const gravitySystem = defineSystem(() => {
 *   const physics = usePhysics2D()
 *
 *   onUpdate((dt) => {
 *     physics.applyImpulse(playerId, 0, -9.81 * dt)
 *   })
 * })
 * ```
 */
export function usePhysics2D(): Physics2DAPI {
  const engine = useEngine("usePhysics2D");

  // Try new RFC-001 provide/inject registry first.
  const newService = engine.tryInject("physics2d");
  if (newService) return newService;

  throw new GwenPluginNotFoundError({
    pluginName: "@gwenjs/physics2d",
    composable: "usePhysics2D",
    hint: __GWEN_DEV__
      ? "Call engine.use(Physics2DPlugin()) before starting the engine."
      : undefined,
  });
}
