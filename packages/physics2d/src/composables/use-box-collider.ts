/**
 * @file useBoxCollider() — explicit box collider shape composable.
 */
import { useEntityId } from "#gwen/actor";
import type { BoxColliderOptions } from "@gwenjs/physics-core";
import type { BoxColliderHandle } from "../types/index";
import { usePhysics2D } from "../composables";
import { useActorBody2D } from "../plugin/actor-body";

/**
 * Attaches a box collider to the current actor entity.
 *
 * The box goes on the one body of the actor. With no body composable that body is static, at the
 * pose of the actor's transform. `offsetX` and `offsetY` move the collider
 * from the body, in world units; they do not move the body.
 *
 * @param options - Box dimensions and collider options.
 * @returns A {@link BoxColliderHandle} with the collider ID.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * useBoxCollider({ w: 32, h: 32, group: Groups.player })
 * ```
 *
 * @since 1.0.0
 */
export function useBoxCollider(options: BoxColliderOptions<"2d">): BoxColliderHandle {
  const physics = usePhysics2D();
  // Outside an actor, the error names this composable.
  useEntityId("useBoxCollider");

  const { w, h, sensor: isSensor = false, ...box } = options;
  return useActorBody2D(physics, "useBoxCollider").add({
    ...box,
    shape: "box",
    hw: w / 2,
    hh: h / 2,
    isSensor,
  });
}
