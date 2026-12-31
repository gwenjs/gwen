/**
 * @file useSphereCollider() — attaches a sphere-shaped collider to the current entity.
 */
import type { SphereColliderOptions } from "@gwenjs/physics-core";
import { useEntityId } from "#gwen/actor";
import { usePhysics3D } from "../composables";
import { useActorBody3D } from "../plugin/actor-body";
import { checkZoneDensity } from "../plugin/density-warning";
import type { SphereColliderHandle } from "../types/colliders";

/**
 * Attach a sphere-shaped collider to the current entity.
 *
 * The shape goes on the one body of the actor, in any order with the body composable. With none,
 * that body is static, at the actor's node.
 *
 * @param options - Sphere radius and optional material, friction, restitution, `sensor`, `density`, `oneWay`
 *   and group.
 * @returns A {@link SphereColliderHandle} whose `colliderId` is its index in the actor.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS3D:INVALID_COLLIDER` for a zone with a NaN, infinite or negative
 *   `density`.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const BallActor = defineActor(BallPrefab, () => {
 *   useDynamicBody({ mass: 1 })
 *   useSphereCollider({ radius: 0.5 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useSphereCollider(options: SphereColliderOptions<"3d">): SphereColliderHandle {
  const physics = usePhysics3D();
  // Outside an actor, the error names this composable.
  useEntityId("useSphereCollider");

  const { radius, sensor: isSensor = false, ...sphere } = options;
  checkZoneDensity(isSensor, sphere.density);
  return useActorBody3D(physics, "useSphereCollider").add({
    ...sphere,
    shape: { type: "sphere", radius },
    isSensor,
  });
}
