/**
 * @file Composables for @gwenjs/physics3d.
 *
 * Must be called inside an active engine context:
 * inside `defineSystem()`, `engine.run(fn)`, or a plugin lifecycle hook.
 */

import { useEngine } from "#gwen/core";
import { GwenPluginNotFoundError } from "@gwenjs/schema";
import type { Physics3DAPI } from "./types/api";
import type {} from "./augment";

/**
 * Returns the Physics 3D API service registered by `physics3dPlugin()`.
 *
 * @returns The {@link Physics3DAPI} service instance.
 * @throws {GwenPluginNotFoundError} If `physics3dPlugin()` is not registered.
 *
 * @example
 * ```typescript
 * export const gravitySystem = defineSystem(() => {
 *   const physics = usePhysics3D()
 *   onUpdate((dt) => {
 *     physics.applyImpulse(entityId, { x: 0, y: -9.81 * dt, z: 0 })
 *   })
 * })
 * ```
 */
export function usePhysics3D(): Physics3DAPI {
  const engine = useEngine("usePhysics3D");
  const service = engine.tryInject("physics3d");
  if (service) return service;
  throw new GwenPluginNotFoundError({
    pluginName: "@gwenjs/physics3d",
    composable: "usePhysics3D",
    hint: __GWEN_DEV__
      ? "Call engine.use(Physics3DPlugin()) before starting the engine."
      : undefined,
  });
}
