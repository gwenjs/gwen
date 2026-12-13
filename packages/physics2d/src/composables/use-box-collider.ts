/**
 * @file useBoxCollider() — explicit box collider shape composable.
 */
import { useEntityId } from "#gwen/actor";
import { BodyLifecycle, type BoxColliderOptions } from "@gwenjs/physics-core";
import type { BoxColliderHandle, ColliderOptions } from "../types/index";
import { usePhysics2D } from "../composables";
import { bodySlotOf, followPoolLife } from "./body-slot";

/**
 * Attaches a box collider to the current actor entity.
 *
 * Creates a fixed body at the pose of the actor's transform and attaches an axis-aligned
 * box collider with the specified half-extents. With {@link useDynamicBody} on the same
 * actor, in either call order, the body is the dynamic one and this box replaces its default
 * collider. `offsetX` and `offsetY` move the collider
 * from the body, in world units; they do not move the body.
 *
 * @param options - Box dimensions and collider options. `material` is accepted by the shared type and not applied by physics2d yet.
 * @returns A {@link BoxColliderHandle} with the collider ID.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 *
 * @example
 * ```typescript
 * useBoxCollider({ w: 32, h: 32, layer: Layers.player, mask: Layers.wall })
 * ```
 *
 * @since 1.0.0
 */
export function useBoxCollider(options: BoxColliderOptions<"2d">): BoxColliderHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useBoxCollider");

  const slot = bodySlotOf(physics, entityId);
  const hw = options.w / 2;
  const hh = options.h / 2;
  const colliderOpts: ColliderOptions = {
    ...(options.isSensor !== undefined ? { isSensor: options.isSensor } : {}),
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
    ...(options.offsetX !== undefined ? { offsetX: options.offsetX } : {}),
    ...(options.offsetY !== undefined ? { offsetY: options.offsetY } : {}),
  };

  // A dynamic body of this actor exists with its default collider: build it again with this box.
  if (slot.rebuild !== undefined && slot.box === undefined) {
    slot.box = { hw, hh, opts: colliderOpts };
    return { colliderId: slot.rebuild(), isSensor: options.isSensor ?? false };
  }

  let bodyHandle = 0;
  // A release removes the body and an acquire builds it again, until `useDynamicBody()` takes it over.
  const lifecycle = new BodyLifecycle(
    () => {
      bodyHandle = physics.addRigidBody(entityId, "fixed");
      physics.addBoxCollider(entityId, hw, hh, colliderOpts);
    },
    () => physics.removeBody(entityId),
  );
  slot.box = { hw, hh, opts: colliderOpts };
  slot.ownsFixedBody = true;
  followPoolLife(lifecycle, () => slot.ownsFixedBody);

  return {
    colliderId: bodyHandle,
    isSensor: options.isSensor ?? false,
  };
}
