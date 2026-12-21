/**
 * @file useKinematicBody() — registers a kinematic 2D physics body for the current actor.
 *
 * A kinematic body participates in collision detection and pushes dynamic bodies
 * out of its path, but is **never displaced by forces or gravity**. Its position
 * is driven entirely by {@link KinematicBodyHandle.setVelocity} +
 * `onBeforeUpdate` integration, by explicit {@link KinematicBodyHandle.moveTo} calls, or at once
 * by {@link KinematicBodyHandle.teleport}.
 */
import { onBeforeUpdate } from "#gwen/system";
import { onDisable, useEntityId } from "#gwen/actor";
import { BodyLifecycle } from "@gwenjs/physics-core";
import type { KinematicBodyOptions, KinematicBodyHandle, Physics2DPose } from "../types/index";
import { usePhysics2D } from "../composables";
import { followPoolLife } from "./body-slot";

/**
 * Registers the current actor's entity as a kinematic 2D physics body.
 *
 * Must be called inside a `defineActor()` factory function or any active
 * engine context (`defineSystem()`, `engine.run()`).
 *
 * Without `initialPosition` the body starts at the pose of the actor's transform. With it, that
 * position wins. `initialRotation` without `initialPosition` is aimed once, in the first frame
 * after the body is created or enabled, from the position the body has then, and the physics
 * step that follows takes it.
 *
 * @param options - Initial position, angle, and rotation lock configuration.
 * @returns A {@link KinematicBodyHandle} for controlling position and velocity.
 * @throws {GwenPluginNotFoundError} If `@gwenjs/physics2d` is not registered.
 *
 * @example
 * ```typescript
 * const KartActor = defineActor(KartPrefab, () => {
 *   const body = useKinematicBody({ fixedRotation: false })
 *   useBoxCollider({ w: 60, h: 30 })
 *
 *   onUpdate(() => {
 *     body.setVelocity(input.x * SPEED, input.y * SPEED)
 *   })
 * })
 * ```
 *
 * @since 1.0.0
 */
export function useKinematicBody(options: KinematicBodyOptions<"2d"> = {}): KinematicBodyHandle {
  const physics = usePhysics2D();
  const entityId = useEntityId("useKinematicBody");
  const _fixedRotation = options.fixedRotation ?? false;
  const _initPos = options.initialPosition;
  // `initialRotation` with no `initialPosition`: the angle waits here for the first frame.
  let _aimAngle: number | undefined;
  // Target of the per-frame pose read: one object per actor, so a frame allocates no pose. Each
  // read is consumed before the next one fills it, and `getPosition` leaves it alone with no body.
  const _pose: Physics2DPose = { x: 0, y: 0, rotation: 0 };

  let _bodyHandle: number;

  function _createBody(): void {
    if (_initPos === undefined) {
      // No pose and no aim now: an aim here would send the body to the origin.
      _aimAngle = options.initialRotation;
      _bodyHandle = physics.addRigidBody(entityId, "kinematic");
      return;
    }
    _bodyHandle = physics.addRigidBody(entityId, "kinematic", _initPos.x, _initPos.y);
    physics.setKinematicPositionWithAngle(
      entityId,
      _initPos.x,
      _initPos.y,
      options.initialRotation ?? 0,
    );
  }

  const lifecycle = new BodyLifecycle(_createBody, () => physics.removeBody(entityId));
  followPoolLife(lifecycle);
  let _vx = 0;
  let _vy = 0;
  let _omega = 0;
  // A pool release ends the life: the next acquire starts still. `onReset` may set a velocity again.
  onDisable(() => {
    _vx = 0;
    _vy = 0;
    _omega = 0;
  });

  onBeforeUpdate((dt: number) => {
    if (!lifecycle.active) return;
    // The aim runs before the dt guard: it places the body, it does not integrate, so any frame
    // with an active body may do it. It runs once, and `enable()` arms it again.
    const aimed = _aimAngle;
    if (aimed !== undefined) {
      const at = physics.getPosition(entityId, _pose);
      if (at) physics.setKinematicPositionWithAngle(entityId, at.x, at.y, aimed);
      _aimAngle = undefined;
    }
    if (!Number.isFinite(dt) || dt <= 0) return;
    const pos = physics.getPosition(entityId, _pose);
    if (!pos) return;
    // In the aim frame the integration starts from the aimed angle, so it does not undo the aim.
    const angle = aimed ?? pos.rotation;
    const newAngle = _fixedRotation ? angle : angle + _omega * dt;
    physics.setKinematicPositionWithAngle(entityId, pos.x + _vx * dt, pos.y + _vy * dt, newAngle);
  });

  return {
    get bodyId() {
      return _bodyHandle;
    },
    get active() {
      return lifecycle.active;
    },
    get velocity() {
      return { x: _vx, y: _vy };
    },
    get angularVelocity() {
      return _omega;
    },

    moveTo(x, y, angle = 0) {
      if (!lifecycle.active) return;
      physics.setKinematicPositionWithAngle(entityId, x, y, _fixedRotation ? 0 : angle);
    },

    setVelocity(vx, vy) {
      _vx = vx;
      _vy = vy;
    },

    setAngularVelocity(omega) {
      if (_fixedRotation) return;
      _omega = omega;
    },

    enable() {
      lifecycle.enable();
    },

    disable() {
      lifecycle.disable();
    },

    teleport(x, y) {
      // Not through setKinematicPositionWithAngle: that is an aim for the next step and sets the angle.
      if (!lifecycle.active) return;
      physics.teleportBody(entityId, x, y);
    },
  };
}
