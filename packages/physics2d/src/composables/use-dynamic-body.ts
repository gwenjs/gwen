/**
 * @file useDynamicBody() — registers a dynamic physics body for the current actor.
 */
import { onBeforeUpdate } from "@gwenjs/core/system";
import { _getActorEntityId } from "@gwenjs/core/internal";
import type { DynamicBodyHandle, DynamicBodyOptions, ColliderOptions } from "../types";
import { usePhysics2D } from "../composables";

/**
 * Registers the current actor's entity as a dynamic (physics-simulated) body.
 *
 * Must be called inside a `defineActor()` factory function. The body starts at the pose of
 * the actor's transform (`placeActor({ at })`, `useTransform()`).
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
export function useDynamicBody(options: DynamicBodyOptions = {}): DynamicBodyHandle {
  const physics = usePhysics2D();
  const entityId = _getActorEntityId("useDynamicBody");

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

  let _bodyHandle: number;

  /** Register the rigid body and collider with the physics system. */
  function _createBody(): void {
    // No pose: the body starts at the pose of the entity's transform.
    _bodyHandle = physics.addRigidBody(entityId, "dynamic", undefined, undefined, rigidBodyOpts);
    // No shape: a one-metre box or a ball of one-metre diameter, in world units.
    const half = physics.pixelsPerMeter / 2;
    if (options.shape === "ball") {
      physics.addBallCollider(entityId, half, colliderOpts);
    } else {
      physics.addBoxCollider(entityId, half, half, colliderOpts);
    }
  }

  _createBody();
  let _active = true;
  let _accFx = 0;
  let _accFy = 0;

  onBeforeUpdate((dt) => {
    if (_active && (_accFx !== 0 || _accFy !== 0)) {
      physics.applyImpulse(entityId, _accFx * dt, _accFy * dt);
      _accFx = 0;
      _accFy = 0;
    }
  });

  return {
    get bodyId() {
      return _bodyHandle;
    },
    get active() {
      return _active;
    },
    get velocity() {
      return physics.getLinearVelocity(entityId) ?? { x: 0, y: 0 };
    },
    /**
     * Apply a continuous force to the body.
     * Forces are accumulated each frame and converted to an impulse (`force * dt`)
     * via `applyImpulse` in the `onBeforeUpdate` hook. The accumulator is reset
     * after each flush, so this must be called every frame to sustain a force.
     */
    applyForce(fx: number, fy: number) {
      _accFx += fx;
      _accFy += fy;
    },
    applyImpulse(ix: number, iy: number) {
      if (!_active) return;
      physics.applyImpulse(entityId, ix, iy);
    },
    setVelocity(vx: number, vy: number) {
      if (!_active) return;
      physics.setLinearVelocity(entityId, vx, vy);
    },
    enable() {
      if (!_active) {
        // Re-register the body so physics calls operate on a valid body handle.
        _createBody();
        _active = true;
      }
    },
    disable() {
      if (_active) {
        physics.removeBody(entityId);
        _active = false;
      }
    },
    teleport(x: number, y: number) {
      if (!_active) return;
      physics.teleportBody(entityId, x, y);
    },
  };
}
