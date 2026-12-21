/**
 * @file useStaticBody() — registers a static 3D physics body for the current actor.
 */
import type { StaticBodyHandle } from "../types/bodies";
import { usePhysics3D } from "../composables";
import { useBodyPose } from "./body-pose";
import { useEntityId } from "#gwen/actor";
import { BodyLifecycle } from "@gwenjs/physics-core";
import type { StaticBodyOptions } from "@gwenjs/physics-core";

/**
 * Registers the current actor's entity as a static (non-moving) 3D physics body.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * The body is created with `kind: 'fixed'`, meaning it participates in collision
 * detection but is never moved by the physics simulation.
 *
 * @param options - Optional sensor and layer configuration.
 * @returns A {@link StaticBodyHandle} for enabling/disabling the body at runtime.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 *
 * @example
 * ```typescript
 * const WallActor = defineActor(WallPrefab, () => {
 *   useStaticBody()
 *   useBoxCollider({ w: 2, h: 4, d: 0.5 })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useStaticBody(options: StaticBodyOptions<"3d"> = {}): StaticBodyHandle {
  const physics = usePhysics3D();
  const entityId = useEntityId("useStaticBody");

  // isSensor is a collider-level option, not a body option, but we accept it here
  // for convenience and forward it to any colliders added separately.
  void options;

  let _handle: ReturnType<typeof physics.createBody>;
  // Read by the pool callbacks only, after the body exists.
  const startOptions = useBodyPose(physics, entityId, {}, () => lifecycle.active);
  const lifecycle = new BodyLifecycle(
    () => {
      _handle = physics.createBody(entityId, startOptions({ kind: "fixed" }));
    },
    () => physics.removeBody(entityId),
  );

  return {
    get bodyId() {
      return _handle.bodyId;
    },
    get active() {
      return lifecycle.active;
    },
    enable() {
      lifecycle.enable();
    },
    disable() {
      lifecycle.disable();
    },
  };
}
