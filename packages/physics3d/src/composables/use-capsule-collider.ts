/**
 * @file useCapsuleCollider() — attaches a capsule-shaped collider to the current entity.
 */
import type { CapsuleColliderOptions } from "@gwenjs/physics-core";
import { useEntityId } from "#gwen/actor";
import { usePhysics3D } from "../composables";
import { useActorBody3D } from "../plugin/actor-body";
import { checkZoneDensity } from "../plugin/density-warning";
import type { CapsuleColliderHandle } from "../types/colliders";

/**
 * Attach a capsule-shaped collider to the current entity.
 *
 * A capsule is ideal for character controllers because it avoids snagging on
 * flat surfaces that boxes encounter at corners.
 *
 * The shape goes on the one body of the actor, in any order with the body composable. With none,
 * that body is static, at the actor's node.
 *
 * @param options - Capsule dimensions and optional material, friction, restitution, `sensor`, `density`, `oneWay`
 *   and group.
 * @returns A {@link CapsuleColliderHandle} whose `colliderId` is its index in the actor.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS3D:INVALID_COLLIDER` for a zone with a NaN, infinite or negative
 *   `density`.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const CharacterActor = defineActor(CharacterPrefab, () => {
 *   useDynamicBody({ mass: 80, linearDamping: 0.5 })
 *   useCapsuleCollider({ radius: 0.4, height: 1.8 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useCapsuleCollider(options: CapsuleColliderOptions<"3d">): CapsuleColliderHandle {
  const physics = usePhysics3D();
  // Outside an actor, the error names this composable.
  useEntityId("useCapsuleCollider");

  const { radius, height, sensor: isSensor = false, ...capsule } = options;
  const shape = { type: "capsule", radius, halfHeight: height / 2 } as const;
  checkZoneDensity(isSensor, capsule.density);
  return useActorBody3D(physics, "useCapsuleCollider").add({ ...capsule, shape, isSensor });
}
