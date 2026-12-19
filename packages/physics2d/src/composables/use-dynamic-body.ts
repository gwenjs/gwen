/**
 * @file useDynamicBody() — registers a dynamic physics body for the current actor.
 */
import { onBeforeUpdate } from "#gwen/system";
import { useEntityId } from "#gwen/actor";
import { BodyLifecycle, ForceAccumulator } from "@gwenjs/physics-core";
import type { DynamicBodyHandle, ColliderOptions } from "../types/index";
import type { DynamicBodyOptions } from "@gwenjs/physics-core";
import { usePhysics2D } from "../composables";
import { bodySlotOf, followPoolLife } from "./body-slot";

/**
 * Registers the current actor's entity as a dynamic (physics-simulated) body.
 *
 * Must be called inside a `defineActor()` factory function. The body starts at the pose of
 * the actor's transform (`placeActor({ at })`, `useTransform()`).
 *
 * With {@link useBoxCollider} on the same actor, in either call order, the box replaces the
 * default collider of this body.
 *
 * @param options - Dynamic body configuration.
 * @returns A {@link DynamicBodyHandle} for applying impulses and reading velocity.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 * @throws {GwenContextError} `CORE:OUTSIDE_ACTOR_CONTEXT` if called outside a `defineActor()` factory.
 *
 * @example
 * ```typescript
 * const PlayerActor = defineActor(PlayerPrefab, () => {
 *   const body = useDynamicBody({ fixedRotation: true, gravityScale: 2.5 })
 *   onUpdate(() => { if (grounded) body.applyImpulse(0, 400) })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useDynamicBody(options: DynamicBodyOptions<"2d"> = {}): DynamicBodyHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useDynamicBody");

  // Stored creation options so enable() can re-register the body after disable().
  const rigidBodyOpts = {
    ...(options.mass !== undefined ? { mass: options.mass } : {}),
    ...(options.linearDamping !== undefined ? { linearDamping: options.linearDamping } : {}),
    ...(options.angularDamping !== undefined ? { angularDamping: options.angularDamping } : {}),
    ...(options.gravityScale !== undefined ? { gravityScale: options.gravityScale } : {}),
    ...(options.fixedRotation !== undefined ? { fixedRotation: options.fixedRotation } : {}),
  };

  const colliderOpts: ColliderOptions = {
    ...(options.layer !== undefined ? { layer: options.layer } : {}),
    ...(options.mask !== undefined ? { mask: options.mask } : {}),
  };

  const slot = bodySlotOf(physics, entityId);

  let _bodyHandle: number;

  /** Register the rigid body and collider with the physics system. */
  function _createBody(): void {
    // A box collider called before this body made a fixed body: this body takes its place.
    if (slot.box !== undefined && physics.hasBody(entityId)) {
      physics.removeBody(entityId);
      slot.ownsFixedBody = false;
    }
    // No pose: the body starts at the pose of the entity's transform.
    _bodyHandle = physics.addRigidBody(entityId, "dynamic", undefined, undefined, rigidBodyOpts);
    // A box collider of the actor replaces the default collider. The layer and mask of this
    // body apply to it unless the box sets its own.
    if (slot.box !== undefined) {
      physics.addBoxCollider(entityId, slot.box.hw, slot.box.hh, {
        ...colliderOpts,
        ...slot.box.opts,
      });
      return;
    }
    // No shape: a one-metre box or a ball of one-metre diameter, in world units.
    const half = physics.pixelsPerMeter / 2;
    if (options.shape === "ball") {
      physics.addBallCollider(entityId, half, colliderOpts);
    } else {
      physics.addBoxCollider(entityId, half, half, colliderOpts);
    }
  }

  const lifecycle = new BodyLifecycle(_createBody, () => physics.removeBody(entityId));
  followPoolLife(lifecycle);

  // useBoxCollider() called after this body: build the body again with that box.
  slot.rebuild = () => {
    if (lifecycle.active) {
      physics.removeBody(entityId);
      _createBody();
    }
    return _bodyHandle;
  };
  const forces = new ForceAccumulator(lifecycle, (x, y) => physics.applyImpulse(entityId, x, y));

  onBeforeUpdate((dt) => {
    forces.flush(dt);
  });

  return {
    get bodyId() {
      return _bodyHandle;
    },
    get active() {
      return lifecycle.active;
    },
    get velocity() {
      return physics.getLinearVelocity(entityId) ?? { x: 0, y: 0 };
    },
    /**
     * Apply a continuous force to the body.
     * Forces are accumulated each frame and converted to an impulse (`force * dt`)
     * via `applyImpulse` in the `onBeforeUpdate` hook. The accumulator is reset
     * after each flush, so this must be called every frame to sustain a force.
     * A frame whose `dt` is not finite or not above zero drops the force. Does nothing
     * while the body is disabled.
     */
    applyForce(fx: number, fy: number) {
      forces.add(fx, fy);
    },
    applyImpulse(ix: number, iy: number) {
      if (!lifecycle.active) return;
      physics.applyImpulse(entityId, ix, iy);
    },
    setVelocity(vx: number, vy: number) {
      if (!lifecycle.active) return;
      physics.setLinearVelocity(entityId, vx, vy);
    },
    enable() {
      // Re-registers the body so physics calls operate on a valid body handle.
      lifecycle.enable();
    },
    disable() {
      lifecycle.disable();
    },
    teleport(x: number, y: number) {
      if (!lifecycle.active) return;
      physics.teleportBody(entityId, x, y);
    },
  };
}
