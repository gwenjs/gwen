/**
 * @file useSphereCollider() — circle collider for 2D (sphere for structural 3D compat).
 */
import { useEntityId } from "#gwen/actor";
import type { SphereColliderOptions } from "@gwenjs/physics-core";
import type { SphereColliderHandle } from "../types/index";
import { usePhysics2D } from "../composables";
import { useActorBody2D } from "../plugin/actor-body";

/**
 * Adds a circle (sphere) collider to the one body of the current actor.
 * The name `useSphereCollider` is kept for 2D/3D structural compatibility.
 * With no body composable the body is static, at the pose of the actor's transform, and several
 * colliders share it. It is built when the factory returns, or at a physics call on the entity in
 * the factory. `offsetX` and `offsetY` move the collider from the body, in world units; they do
 * not move the body.
 *
 * @param options - Radius and collider options. Solid unless `sensor` is true.
 * @returns A {@link SphereColliderHandle}. Its `colliderId` is the id events report.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS2D:BODY_ALREADY_EXISTS` if the actor also has `useBoxCollider()` or
 * `useDynamicBody()`.
 *
 * @example
 * ```typescript
 * const zone = useSphereCollider({ radius: 64, sensor: true })
 * onSensorEnter(zone.colliderId, (playerId) => { ... })
 * ```
 *
 * @since 1.0.0
 */
export function useSphereCollider(options: SphereColliderOptions<"2d">): SphereColliderHandle {
  const physics = usePhysics2D();
  // Outside an actor, the error names this composable.
  useEntityId("useSphereCollider");

  const { sensor: isSensor = false, ...circle } = options;
  return useActorBody2D(physics).add({ ...circle, shape: "ball", isSensor });
}
