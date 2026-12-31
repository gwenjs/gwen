/**
 * @file useDynamicBody() — registers a dynamic physics body for the current actor.
 */
import { onBeforeUpdate } from "#gwen/system";
import { onDestroy, onDisable, onEnable, useEntityId } from "#gwen/actor";
import { ForceAccumulator } from "@gwenjs/physics-core";
import type { DynamicBodyHandle } from "../types/index";
import type { DynamicBodyOptions } from "@gwenjs/physics-core";
import { usePhysics2D } from "../composables";
import { bodyHandleOf, useActorBody2D } from "../plugin/actor-body";

/**
 * Registers the current actor's entity as a dynamic (physics-simulated) body.
 *
 * Must be called inside a `defineActor()` factory function. The body starts at the pose of
 * the actor's transform (`placeActor({ at })`, `useTransform()`).
 * It has no shape of its own: add `useBoxCollider()`, `useSphereCollider()` or
 * `useCapsuleCollider()`, before or after. With no shape nothing can touch it.
 *
 * @param options - Dynamic body configuration. A `mass` above 0 is the total mass of the body; with
 * none, the densities of its shapes decide.
 * @returns A {@link DynamicBodyHandle} for applying impulses and reading velocity.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 * @throws {GwenError} `PHYSICS2D:BODY_ALREADY_EXISTS` with another body in the actor.
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
 *
 * @example
 * ```typescript
 * const PlayerActor = defineActor(PlayerPrefab, () => {
 *   const body = useDynamicBody({ fixedRotation: true, gravityScale: 2.5 })
 *   useBoxCollider({ w: 32, h: 48 })
 *   onUpdate(() => { if (grounded) body.applyImpulse(0, 400) })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useDynamicBody(options: DynamicBodyOptions<"2d"> = {}): DynamicBodyHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useDynamicBody");
  const record = useActorBody2D(physics, "useDynamicBody");
  record.declare({ ...options, kind: "dynamic" }, "useDynamicBody");

  let handle = 0; // The last one: a disabled body has none.
  const readHandle = () => (handle = bodyHandleOf(physics, entityId) ?? handle);
  // From a pool release to the next `onEnable`: in `onReset` the record counts the new life.
  let released = false;
  let gone = false;
  onDisable(() => void (released = true));
  onEnable(() => void (released = false));
  onDestroy(() => void (gone = true));
  const isActive = () => !released && record.active;
  /** A use builds the body. A destroyed actor reaches the service too, which refuses it. */
  const ready = () => {
    if (released) return false;
    if (!record.active) return gone;
    record.build();
    return true;
  };

  const forces = new ForceAccumulator(
    {
      get active() {
        return isActive();
      },
    },
    (x, y) => physics.applyImpulse(entityId, x, y),
  );
  // A frame with no force reads nothing of the body.
  let pushed = false;
  onBeforeUpdate((dt) => {
    if (!pushed) return;
    pushed = false;
    forces.flush(dt);
  });
  // What no flush has sent does not reach the next life, or the next body.
  const drop = () => forces.flush(0);
  onDisable(drop);

  return {
    get bodyId() {
      ready();
      return readHandle();
    },
    get active() {
      return isActive();
    },
    get velocity() {
      return (ready() && physics.getLinearVelocity(entityId)) || { x: 0, y: 0 };
    },
    /**
     * Apply a continuous force to the body.
     * Forces are accumulated each frame and converted to an impulse (`force * dt`)
     * via `applyImpulse` in the `onBeforeUpdate` hook. The accumulator is reset
     * after each flush, so this must be called every frame to sustain a force.
     * A frame whose `dt` is not finite or not above zero drops the force. Does nothing
     * while the body is disabled. `disable()` and a pool release drop an unsent force.
     */
    applyForce(fx: number, fy: number) {
      if (!ready()) return;
      pushed = true;
      // Three arguments: `gwen:features` reads a two-argument `add` as a place.
      forces.add(fx, fy, 0);
    },
    applyImpulse(ix: number, iy: number) {
      if (ready()) physics.applyImpulse(entityId, ix, iy);
    },
    setVelocity(vx: number, vy: number) {
      if (ready()) physics.setLinearVelocity(entityId, vx, vy);
    },
    enable() {
      if (!released) record.enable();
    },
    disable() {
      drop();
      if (released) return;
      readHandle();
      record.disable();
    },
    teleport(x: number, y: number) {
      if (ready()) physics.teleportBody(entityId, x, y);
    },
  };
}
