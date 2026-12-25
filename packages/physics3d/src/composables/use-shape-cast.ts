/**
 * @file useShapeCast() — registers a shape-cast slot for the scene.
 */
import { usePhysics3D } from "../composables";
import { disposeWithContext } from "./dispose-with-context";
import type { ShapeCastOpts, ShapeCastHandle } from "../types/joints";

/**
 * Extended handle returned by {@link useShapeCast}.
 *
 * Extends {@link ShapeCastHandle} with a `dispose()` method that unregisters
 * the slot and frees its backing resources.
 */
export interface UseShapeCastHandle extends ShapeCastHandle {
  /** Unregisters this shape-cast slot and frees its resources. */
  dispose(): void;
}

/**
 * Registers a shape-cast (swept-shape) slot.
 *
 * After each physics step the plugin runs the sweep, as `castShape()` does, and writes
 * the answer into the handle: `hit`, `entity`, `distance`, `normal`, `point`, `witnessA`
 * and `witnessB`. A miss, a destroyed hit entity, `dispose()` and the engine teardown reset
 * the handle (`hit` is `false`, `entity` is the zero id). The vectors are reused: copy a value
 * you keep past the frame. In local-simulation mode the handle stays reset.
 * Inside an actor, system or plugin scope the slot is released when that scope ends;
 * call `handle.dispose()` to release it earlier, or when you called this inside `engine.run()`.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * @param opts - Cast shape, direction, max distance, layer masks, and optional
 *   per-frame origin/rotation callbacks. `groups` is read here, once; `ignore` at each step.
 * @returns A {@link UseShapeCastHandle} with the hit properties and a
 *   `dispose()` method.
 * @throws {GwenPluginNotFoundError} If `physics3dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
 *
 * @example
 * ```typescript
 * const WallProbe = defineSystem(() => {
 *   const cast = useShapeCast({
 *     shape: { type: 'sphere', radius: 0.3 },
 *     origin: () => ({ x: actor.x, y: actor.y, z: actor.z }),
 *     direction: { x: 0, y: 0, z: 1 },
 *     maxDist: 1.0,
 *   })
 *   onUpdate(() => {
 *     if (cast.hit) console.log('wall ahead at distance:', cast.distance)
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useShapeCast(opts: ShapeCastOpts): UseShapeCastHandle {
  const physics = usePhysics3D();
  const handle = physics.registerShapeCastSlot(opts);
  disposeWithContext(() => physics.unregisterShapeCastSlot(handle));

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
    get witnessA() {
      return handle.witnessA;
    },
    get witnessB() {
      return handle.witnessB;
    },
    get _id() {
      return handle._id;
    },
    dispose() {
      physics.unregisterShapeCastSlot(handle);
    },
  };
}
