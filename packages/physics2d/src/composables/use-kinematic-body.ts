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
import { onDisable, onEnable, useEntityId } from "#gwen/actor";
import type { KinematicBodyOptions, KinematicBodyHandle, Physics2DPose } from "../types/index";
import { usePhysics2D } from "../composables";
import { bodyHandleOf, useActorBody2D } from "../plugin/actor-body";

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
 * @throws {GwenError} `PHYSICS:MADE_IN_STATE` in the `enter` or `exit` of a `useStates()` state.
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
  // `initialRotation` with no `initialPosition`: each new body is aimed once, in a frame.
  const _turnTo = _initPos === undefined ? options.initialRotation : undefined;
  let _aimAngle = _turnTo;
  // Target of the per-frame pose read: one object per actor, so a frame allocates no pose. Each
  // read is consumed before the next one fills it, and `getPosition` leaves it alone with no body.
  const _pose: Physics2DPose = { x: 0, y: 0, rotation: 0 };

  // The one body of the actor, built with its colliders when the factory ends or at a first use.
  const record = useActorBody2D(physics, "useKinematicBody");
  const pose = _initPos && { x: _initPos.x, y: _initPos.y, angle: options.initialRotation };
  record.declare({ kind: "kinematic", ...(pose && { pose }) }, "useKinematicBody");

  let _bodyHandle = 0;
  /** Keeps the last handle: a disabled body has none. */
  const readHandle = () => (_bodyHandle = bodyHandleOf(physics, entityId) ?? _bodyHandle);
  let _vx = 0;
  let _vy = 0;
  let _omega = 0;
  // From a pool release to the `onEnable` of the next life: `onReset` runs in between, where the
  // record already counts the new life.
  let _released = false;
  // A pool release ends the life: the next acquire starts still. `onReset` may set a velocity again.
  onDisable(() => {
    _released = true;
    _vx = 0;
    _vy = 0;
    _omega = 0;
  });
  onEnable(() => {
    _released = false;
    _aimAngle = _turnTo;
  });
  const isActive = () => !_released && record.active;
  /** A use of the body builds it. False when there is no body to act on. */
  const ready = () => {
    if (!isActive()) return false;
    record.build();
    return true;
  };

  onBeforeUpdate((dt: number) => {
    // Not `record.active`, which reads the entity on each call. A disabled body is removed, so the
    // reads below find none.
    if (_released) return;
    // The aim runs before the dt guard: it places the body, it does not integrate, so any frame
    // may do it. It runs once for each body.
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
      ready();
      return readHandle();
    },
    get active() {
      return isActive();
    },
    get velocity() {
      return { x: _vx, y: _vy };
    },
    get angularVelocity() {
      return _omega;
    },

    moveTo(x, y, angle = 0) {
      if (!ready()) return;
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
      if (_released || record.active) return;
      record.enable();
      if (record.active) _aimAngle = _turnTo;
    },

    disable() {
      if (_released) return;
      readHandle();
      record.disable();
    },

    teleport(x, y) {
      // Not through setKinematicPositionWithAngle: that is an aim for the next step and sets the angle.
      if (!ready()) return;
      physics.teleportBody(entityId, x, y);
    },
  };
}
