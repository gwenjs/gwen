/**
 * @file usePolylineCollider() — open polyline collider composable, for the ground.
 */
import { useEntityId } from "#gwen/actor";
import type { PolylineColliderHandle, PolylineColliderOptions } from "../types/index";
import { usePhysics2D } from "../composables";
import { useActorBody2D } from "../plugin/actor-body";
import { polylineCollider } from "../plugin/points";

/**
 * Adds a polyline collider, the segments between its points, to the one body of the current actor.
 * With no body composable the body is static, at the pose of the actor's transform, and several
 * colliders share it. It is built when the factory returns, or at a physics call on the entity in
 * the factory.
 *
 * @param options - The points and collider options. The points are in world units, relative to the
 * actor, and `offsetX` and `offsetY` move them. A polyline needs 2 different points. It is open
 * and two-sided. It has no mass: it is for the ground of a static or kinematic body. Solid unless
 * `sensor` is true.
 * @returns A {@link PolylineColliderHandle}. Its `colliderId` is the id events report.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS2D:INVALID_BODY_RECORD` when the body is built, with the broken
 * rule in the message.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * usePolylineCollider({ points: [{ x: -100, y: 0 }, { x: 0, y: 30 }, { x: 100, y: 0 }] })
 * ```
 *
 * @since 1.0.0
 */
export function usePolylineCollider(options: PolylineColliderOptions): PolylineColliderHandle {
  const physics = usePhysics2D();
  // Outside an actor, the error names this composable.
  useEntityId("usePolylineCollider");

  const { sensor: isSensor = false, ...line } = options;
  return useActorBody2D(physics, "usePolylineCollider").add(
    polylineCollider({ ...line, isSensor }),
  );
}
