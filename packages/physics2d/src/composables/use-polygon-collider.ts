/**
 * @file usePolygonCollider() — convex polygon collider composable.
 */
import { useEntityId } from "#gwen/actor";
import type { PolygonColliderHandle, PolygonColliderOptions } from "../types/index";
import { usePhysics2D } from "../composables";
import { useActorBody2D } from "../plugin/actor-body";
import { polygonCollider } from "../plugin/points";

/**
 * Adds a convex polygon collider to the one body of the current actor.
 * With no body composable the body is static, at the pose of the actor's transform, and several
 * colliders share it. It is built when the factory returns, or at a physics call on the entity in
 * the factory.
 *
 * @param options - The points and collider options. The points are in world units, relative to the
 * actor, and `offsetX` and `offsetY` move them. A polygon has 3 points or more, in either
 * direction, and closes by itself. It is convex: a concave one is refused, not repaired. Split it
 * in several polygons. Solid unless `sensor` is true.
 * @returns A {@link PolygonColliderHandle}. Its `colliderId` is the id events report.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS2D:INVALID_BODY_RECORD` when the body is built, with the broken
 * rule in the message.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * usePolygonCollider({ points: [{ x: -50, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 40 }] })
 * ```
 *
 * @since 1.0.0
 */
export function usePolygonCollider(options: PolygonColliderOptions): PolygonColliderHandle {
  const physics = usePhysics2D();
  // Outside an actor, the error names this composable.
  useEntityId("usePolygonCollider");

  const { sensor: isSensor = false, ...polygon } = options;
  return useActorBody2D(physics, "usePolygonCollider").add(
    polygonCollider({ ...polygon, isSensor }),
  );
}
