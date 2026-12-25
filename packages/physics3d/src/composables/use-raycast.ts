/**
 * @file useRaycast() — registers a raycast slot for the scene.
 */
import { usePhysics3D } from "../composables";
import { disposeWithContext } from "./dispose-with-context";
import type { RaycastOpts, RaycastHandle } from "../types/joints";

/**
 * Extended handle returned by {@link useRaycast}.
 *
 * Extends {@link RaycastHandle} with a `dispose()` method that unregisters
 * the slot and frees its backing resources.
 */
export interface UseRaycastHandle extends RaycastHandle {
  /** Unregisters this raycast slot and frees its resources. */
  dispose(): void;
}

/**
 * Registers a raycast slot.
 *
 * After each physics step the plugin runs the ray, as `castRay()` does, and writes
 * the answer into the handle: `hit`, `entity`, `distance`, `normal` and `point`.
 * A miss, a destroyed hit entity, `dispose()` and the engine teardown reset the handle
 * (`hit` is `false`, `entity` is the zero id). The `normal` and `point` objects are reused:
 * copy a value you keep past the frame. In local-simulation mode the handle stays reset.
 * Inside an actor, system or plugin scope the slot is released when that scope ends;
 * call `handle.dispose()` to release it earlier, or when you called this inside `engine.run()`.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * @param opts - Ray direction, max distance, layer masks, solid flag, and
 *   optional per-frame origin callback. `groups` is read here, once; `ignore` at each step.
 * @returns A {@link UseRaycastHandle} with the hit properties and a
 *   `dispose()` method.
 * @throws {GwenPluginNotFoundError} If `physics3dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
 *
 * @example
 * ```typescript
 * const GroundSensor = defineSystem(() => {
 *   const ray = useRaycast({
 *     origin: () => ({ x: player.x, y: player.y + 0.1, z: player.z }),
 *     direction: { x: 0, y: -1, z: 0 },
 *     maxDist: 0.5,
 *   })
 *   onUpdate(() => {
 *     if (ray.hit) console.log('on ground, distance:', ray.distance)
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useRaycast(opts: RaycastOpts): UseRaycastHandle {
  const physics = usePhysics3D();
  const handle = physics.registerRaycastSlot(opts);
  disposeWithContext(() => physics.unregisterRaycastSlot(handle));

  return {
    get hit() {
      return handle.hit;
    },
    get entity() {
      return handle.entity;
    },
    get distance() {
      return handle.distance;
    },
    get normal() {
      return handle.normal;
    },
    get point() {
      return handle.point;
    },
    get _id() {
      return handle._id;
    },
    dispose() {
      physics.unregisterRaycastSlot(handle);
    },
  };
}
