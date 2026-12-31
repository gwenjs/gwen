/**
 * @file useCompoundCollider() — attaches multiple primitive shapes to the
 * one body of the current actor.
 *
 * ## Why use a compound collider instead of a trimesh on a dynamic body?
 *
 * Rapier3D runs narrowphase tests on every (body, collider) pair per frame.
 * A trimesh with 1 000 triangles costs O(1 000) tests per contact pair.
 * A compound body with 8 primitive shapes costs O(8) — roughly **125× faster**
 * at equivalent visual fidelity for most game objects.
 *
 * > **Warning:** Do _not_ use trimesh colliders on dynamic rigid bodies.
 * > Trimesh shapes are only stable on static/fixed bodies. For dynamic objects
 * > (cars, robots, characters) always compose primitive shapes with
 * > `useCompoundCollider`.
 */
import { useEntityId } from "#gwen/actor";
import type { BodyCollider } from "@gwenjs/physics-core";
import { usePhysics3D } from "../composables";
import { useActorBody3D } from "../plugin/actor-body";
import { checkZoneDensity } from "../plugin/density-warning";
import { removedOptions } from "../helpers/removed-options";
import type { CompoundColliderHandle3D, UseCompoundColliderOptions3D } from "../types/colliders";

export type { CompoundColliderOptions3D } from "../types/colliders";

/**
 * Attach several primitive shapes to the current entity: a short form of one shape call each,
 * in the order of the list.
 *
 * The shapes go on the one body of the actor, in any order with the body composable. With none,
 * that body is static, at the actor's node. An empty list adds nothing.
 *
 * @param options - Ordered list of primitive shapes and optional shared group.
 * @returns A {@link CompoundColliderHandle3D} with the index in the actor of each shape, in
 *   `options.shapes` order, and a `remove()` method that detaches them all. `colliders` holds
 *   the handle of each shape, in the same order.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS3D:INVALID_COLLIDER` for a zone with a NaN, infinite or negative
 *   `density`.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * // Car chassis (box) + 4 sphere wheels — one body
 * const CarActor = defineActor(CarPrefab, () => {
 *   useCompoundCollider({
 *     shapes: [
 *       { type: 'box', halfX: 1.0, halfY: 0.3, halfZ: 2.0, offsetY: 0.3 },       // chassis
 *       { type: 'sphere', radius: 0.35, offsetX: -0.9, offsetZ:  1.6 },           // wheel FL
 *       { type: 'sphere', radius: 0.35, offsetX:  0.9, offsetZ:  1.6 },           // wheel FR
 *       { type: 'sphere', radius: 0.35, offsetX: -0.9, offsetZ: -1.6 },           // wheel RL
 *       { type: 'sphere', radius: 0.35, offsetX:  0.9, offsetZ: -1.6 },           // wheel RR
 *     ],
 *   })
 *   useDynamicBody({ mass: 1200 })
 * })
 * ```
 *
 * @example
 * ```typescript
 * // Robot with a capsule torso and two box arms
 * const RobotActor = defineActor(RobotPrefab, () => {
 *   useDynamicBody({ mass: 80 })
 *   const compound = useCompoundCollider({
 *     shapes: [
 *       { type: 'capsule', radius: 0.2, halfHeight: 0.5 },                        // torso
 *       { type: 'box', halfX: 0.1, halfY: 0.4, halfZ: 0.1, offsetX: -0.35 },    // left arm
 *       { type: 'box', halfX: 0.1, halfY: 0.4, halfZ: 0.1, offsetX:  0.35 },    // right arm
 *     ],
 *   })
 *   // compound.colliderIds → [0, 1, 2]
 *   // compound.remove()   → detaches all 3 shapes
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useCompoundCollider(
  options: UseCompoundColliderOptions3D,
): CompoundColliderHandle3D & { readonly colliders: readonly BodyCollider[] } {
  const physics = usePhysics3D();
  // Outside an actor, the error names this composable.
  useEntityId("useCompoundCollider");

  const { shapes, group } = options;
  const shared = { group, ...removedOptions(options) };
  // All before the first add: a refused list adds nothing.
  for (const { sensor = false, density } of shapes) checkZoneDensity(sensor, density);
  // With no shape, no record: an empty list alone makes no body.
  const added = shapes.map((spec) => {
    const { offsetX, offsetY, offsetZ, sensor = false, friction, restitution, ...rest } = spec;
    const { density, ...shape } = rest;
    return useActorBody3D(physics, "useCompoundCollider").add({
      ...{ ...shared, shape, offsetX, offsetY, offsetZ, isSensor: sensor },
      ...(friction === undefined ? {} : { friction }),
      ...(restitution === undefined ? {} : { restitution }),
      ...(density === undefined ? {} : { density }),
    });
  });

  return {
    colliderIds: added.map((collider) => collider.colliderId),
    colliders: added,
    remove() {
      for (const collider of added) collider.remove();
    },
  };
}
