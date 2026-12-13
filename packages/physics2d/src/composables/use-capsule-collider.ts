/**
 * @file useCapsuleCollider() — capsule collider composable.
 *
 * Note: `Physics2DAPI` does not have a native capsule primitive.
 * This composable approximates a capsule using a box collider with half-extents
 * derived from `radius` (width) and `height/2` (half-height).
 */
import { useEntityId } from "#gwen/actor";
import type { CapsuleColliderOptions } from "@gwenjs/physics-core";
import type { CapsuleColliderHandle } from "../types/index";
import { usePhysics2D } from "../composables";
import { addPooledFixedBody } from "./body-slot";

/**
 * Attaches a capsule collider to the current actor entity.
 *
 * Since `Physics2DAPI` does not expose a capsule primitive, this composable
 * uses a box collider as an approximation (`hw = radius`, `hh = height / 2`).
 * The body is fixed and starts at the pose of the actor's transform. `offsetX` and `offsetY`
 * move the collider from the body, in world units; they do not move the body.
 *
 * @param options - Capsule dimensions and collider options. `material` is accepted by the shared type and not applied by physics2d yet.
 * @returns A {@link CapsuleColliderHandle} with the collider ID.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 *
 * @example
 * ```typescript
 * useCapsuleCollider({ radius: 10, height: 40, layer: Layers.player })
 * ```
 *
 * @since 1.0.0
 */
export function useCapsuleCollider(options: CapsuleColliderOptions<"2d">): CapsuleColliderHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useCapsuleCollider");

  const colliderOpts = {
    ...(options.isSensor !== undefined ? { isSensor: options.isSensor } : {}),
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.offsetX !== undefined ? { offsetX: options.offsetX } : {}),
    ...(options.offsetY !== undefined ? { offsetY: options.offsetY } : {}),
  };
  // Approximate capsule with a box collider (Physics2DAPI has no capsule primitive). A release
  // removes the body and an acquire builds it again.
  const bodyHandle = addPooledFixedBody(physics, entityId, () =>
    physics.addBoxCollider(entityId, options.radius, options.height / 2, colliderOpts),
  );

  return { colliderId: bodyHandle, isSensor: options.isSensor ?? false };
}
