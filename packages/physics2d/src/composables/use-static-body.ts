/**
 * @file useStaticBody() — registers a static (non-moving) physics body for the current actor.
 */
import { onDisable, onEnable, useEntityId } from "#gwen/actor";
import { useEngine } from "#gwen/core";
import type { StaticBodyHandle } from "../types/index";
import type { StaticBodyOptions } from "@gwenjs/physics-core";
import { usePhysics2D } from "../composables";
import { bodyHandleOf, useActorBody2D } from "../plugin/actor-body";

/**
 * Registers the current actor's entity as a static (non-moving) physics body.
 *
 * Must be called inside a `defineActor()` factory function so that the entity ID
 * can be resolved from the active actor spawn context. The body starts at the pose of the
 * actor's transform (`placeActor({ at })`, `useTransform()`).
 * It has no shape of its own: add `useBoxCollider()`, `useSphereCollider()` or
 * `useCapsuleCollider()`, before or after.
 *
 * @param options - No field. A body has no `layer` and no `mask`: put a `group` on each collider.
 * @returns A {@link StaticBodyHandle} for enabling/disabling the body at runtime.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS2D:BODY_ALREADY_EXISTS` with another body in the actor.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const GroundActor = defineActor(GroundPrefab, () => {
 *   const body = useStaticBody()
 *   useSphereCollider({ radius: 32, group: Groups.ground })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useStaticBody(_options?: StaticBodyOptions<"2d">): StaticBodyHandle {
  useEngine("useStaticBody"); // First: outside an engine, the error names this composable.
  const physics = usePhysics2D();
  const entityId = useEntityId("useStaticBody");
  const record = useActorBody2D(physics, "useStaticBody");
  record.declare({ kind: "fixed" }, "useStaticBody");

  let handle = 0; // The last one: a disabled body has none.
  const readHandle = () => (handle = bodyHandleOf(physics, entityId) ?? handle);
  // From a pool release to the next `onEnable`: in `onReset` the record counts the new life.
  let released = false;
  onDisable(() => void (released = true));
  onEnable(() => void (released = false));
  const isActive = () => !released && record.active;
  const ready = () => {
    if (!isActive()) return false;
    record.build();
    return true;
  };

  return {
    get bodyId() {
      ready();
      return readHandle();
    },
    get active() {
      return isActive();
    },
    enable() {
      if (!released) record.enable();
    },
    disable() {
      if (released) return;
      readHandle();
      record.disable();
    },
    teleport(x, y) {
      if (ready()) physics.teleportBody(entityId, x, y);
    },
  };
}
