/**
 * @file useOverlap() — registers an overlap query slot for the scene.
 */
import { usePhysics3D } from "../composables";
import { disposeWithContext } from "./dispose-with-context";
import type { OverlapOpts, OverlapHandle } from "../types/joints";

/**
 * Extended handle returned by {@link useOverlap}.
 *
 * Extends {@link OverlapHandle} with a `dispose()` method that unregisters
 * the slot and frees its backing resources.
 */
export interface UseOverlapHandle extends OverlapHandle {
  /** Unregisters this overlap slot and frees its resources. */
  dispose(): void;
}

/**
 * Registers an overlap (intersection) query slot.
 *
 * After each physics step the plugin runs the query, as `overlapShape()` does, and writes
 * the answer into the handle: `count` and `entities`. The `entities` array is the same object
 * every step, cleared and refilled: copy it to keep a value past the frame. A destroyed entity
 * leaves the next result, and `dispose()` and the engine teardown reset the handle
 * (`count` is `0`). In local-simulation mode the handle stays reset.
 * Inside an actor, system or plugin scope the slot is released when that scope ends;
 * call `handle.dispose()` to release it earlier, or when you called this inside `engine.run()`.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * @param opts - Query shape, layer masks, max results, and per-frame origin
 *   callback (required). An optional rotation callback may also be supplied.
 *   `groups` is read here, once; `ignore` at each step.
 * @returns A {@link UseOverlapHandle} with the entity list and a
 *   `dispose()` method.
 * @throws {GwenPluginNotFoundError} If `physics3dPlugin()` is not registered.
 * @throws {GwenError} `PHYSICS3D:UNKNOWN_LAYER` for an unknown `groups` name.
 *
 * @example
 * ```typescript
 * const TriggerZone = defineSystem(() => {
 *   const zone = useOverlap({
 *     shape: { type: 'box', hx: 2, hy: 1, hz: 2 },
 *     origin: () => ({ x: door.x, y: door.y, z: door.z }),
 *     maxResults: 8,
 *   })
 *   onUpdate(() => {
 *     if (zone.count > 0) openDoor()
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useOverlap(opts: OverlapOpts): UseOverlapHandle {
  const physics = usePhysics3D();
  const handle = physics.registerOverlapSlot(opts);
  disposeWithContext(() => physics.unregisterOverlapSlot(handle));

  return {
    get count() {
      return handle.count;
    },
    get entities() {
      return handle.entities;
    },
    get _id() {
      return handle._id;
    },
    dispose() {
      physics.unregisterOverlapSlot(handle);
    },
  };
}
