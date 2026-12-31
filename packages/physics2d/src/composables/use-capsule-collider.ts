/**
 * @file useCapsuleCollider() — vertical capsule collider composable.
 */
import { useEntityId } from "#gwen/actor";
import type { CapsuleColliderOptions } from "@gwenjs/physics-core";
import type { CapsuleColliderHandle } from "../types/index";
import { usePhysics2D } from "../composables";
import { useActorBody2D } from "../plugin/actor-body";

/**
 * Adds a vertical capsule collider, with round ends, to the one body of the current actor.
 * With no body composable the body is static, at the pose of the actor's transform, and several
 * colliders share it. It is built when the factory returns, or at a physics call on the entity in
 * the factory. `offsetX` and `offsetY` move the collider from the body, in world units; they do
 * not move the body.
 *
 * @param options - Capsule dimensions and collider options. `height` is the TOTAL height, from end
 * to end; under `2 * radius` the collider is a ball of radius `radius`. In 3D, `height` is the
 * length of the cylinder. Solid unless `sensor` is true.
 * @returns A {@link CapsuleColliderHandle}. Its `colliderId` is the id events report.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * useCapsuleCollider({ radius: 10, height: 40, group: Groups.player })
 * ```
 *
 * @since 1.0.0
 */
export function useCapsuleCollider(options: CapsuleColliderOptions<"2d">): CapsuleColliderHandle {
  const physics = usePhysics2D();
  // Outside an actor, the error names this composable.
  useEntityId("useCapsuleCollider");

  const { sensor: isSensor = false, height, ...capsule } = options;
  const halfHeight = Math.max(0, height / 2 - options.radius);
  return useActorBody2D(physics, "useCapsuleCollider").add({
    ...capsule,
    shape: "capsule",
    halfHeight,
    isSensor,
  });
}
