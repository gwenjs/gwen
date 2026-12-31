/**
 * @file useBoxCollider() — attaches a box-shaped collider to the current entity.
 */
import type { BoxColliderOptions } from "@gwenjs/physics-core";
import { useEntityId } from "#gwen/actor";
import { usePhysics3D } from "../composables";
import { useActorBody3D } from "../plugin/actor-body";
import { checkZoneDensity } from "../plugin/density-warning";
import type { BoxColliderHandle } from "../types/colliders";

/**
 * Attach a box-shaped collider to the current entity.
 *
 * The shape goes on the one body of the actor, in any order with the body composable. With none,
 * that body is static, at the actor's node.
 *
 * @param options - Box dimensions and optional material, friction, restitution, `sensor`, `density`, `oneWay`
 *   and group.
 * @returns A {@link BoxColliderHandle} whose `colliderId` is its index in the actor.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS3D:INVALID_COLLIDER` for a zone with a NaN, infinite or negative
 *   `density`.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const PlatformActor = defineActor(PlatformPrefab, () => {
 *   useStaticBody()
 *   useBoxCollider({ w: 10, h: 1, d: 2 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useBoxCollider(options: BoxColliderOptions<"3d">): BoxColliderHandle {
  const physics = usePhysics3D();
  // Outside an actor, the error names this composable.
  useEntityId("useBoxCollider");

  const { w, h, d = w, sensor: isSensor = false, ...box } = options;
  const shape = { type: "box", halfX: w / 2, halfY: h / 2, halfZ: d / 2 } as const;
  checkZoneDensity(isSensor, box.density);
  return useActorBody3D(physics, "useBoxCollider").add({ ...box, shape, isSensor });
}
