/**
 * @file useSphereCollider() — circle collider for 2D (sphere for structural 3D compat).
 */
import { useEntityId } from "#gwen/actor";
import type { SphereColliderOptions } from "@gwenjs/physics-core";
import type { SphereColliderHandle } from "../types/index";
import { usePhysics2D } from "../composables";
import { addPooledFixedBody } from "./body-slot";

/**
 * Attaches a circle (sphere) collider to the current actor entity.
 * The name `useSphereCollider` is kept for 2D/3D structural compatibility.
 * The body is fixed and starts at the pose of the actor's transform. `offsetX` and `offsetY`
 * move the collider from the body, in world units; they do not move the body.
 *
 * @param options - Radius and collider options. `material` is accepted by the shared type and not applied by physics2d yet.
 * @returns A {@link SphereColliderHandle} with the collider ID.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 *
 * @example
 * ```typescript
 * const zone = useSphereCollider({ radius: 64, isSensor: true })
 * onSensorEnter(zone.colliderId, (playerId) => { ... })
 * ```
 *
 * @since 1.0.0
 */
export function useSphereCollider(options: SphereColliderOptions<"2d">): SphereColliderHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useSphereCollider");

  const colliderOpts = {
    ...(options.isSensor !== undefined ? { isSensor: options.isSensor } : {}),
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.offsetX !== undefined ? { offsetX: options.offsetX } : {}),
    ...(options.offsetY !== undefined ? { offsetY: options.offsetY } : {}),
  };
  // A release removes the body and an acquire builds it again.
  const bodyHandle = addPooledFixedBody(physics, entityId, () =>
    physics.addBallCollider(entityId, options.radius, colliderOpts),
  );

  return { colliderId: bodyHandle, isSensor: options.isSensor ?? false };
}
