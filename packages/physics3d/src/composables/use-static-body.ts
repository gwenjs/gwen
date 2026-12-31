/**
 * @file useStaticBody() — registers a static 3D physics body for the current actor.
 */
import type { StaticBodyHandle } from "../types/bodies";
import { usePhysics3D } from "../composables";
import { useDeclaredBody } from "./body-pose";
import { useEntityId } from "#gwen/actor";
import type { StaticBodyOptions } from "@gwenjs/physics-core";

/**
 * Registers the current actor's entity as a static (non-moving) 3D physics body.
 *
 * Must be called inside an active engine context (inside `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * The body is created with `kind: 'fixed'`, meaning it participates in collision
 * detection but is never moved by the physics simulation.
 * One body per actor, built when the factory ends or at a first use. A pool reuse keeps it.
 *
 * @param options - `isSensor` and `material`, not applied yet. A body has no `layer` and no `mask`:
 *   put a `group` on each collider.
 * @returns A {@link StaticBodyHandle} for enabling/disabling the body at runtime.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics3d` is not registered.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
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
export function useStaticBody(_options?: StaticBodyOptions<"3d">): StaticBodyHandle {
  const physics = usePhysics3D();
  const entityId = useEntityId("useStaticBody");
  const body = useDeclaredBody(physics, entityId, "useStaticBody", { kind: "fixed" });

  return {
    get bodyId() {
      return body.bodyId();
    },
    get active() {
      return body.record.active;
    },
    enable() {
      body.record.enable();
    },
    disable() {
      body.disable();
    },
  };
}
