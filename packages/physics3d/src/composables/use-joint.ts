/**
 * @file useJoint() — creates a physics joint between two bodies and returns a control handle.
 */
import { onFactoryEnd, tryUseEntityId } from "#gwen/actor";
import type { Vec3 } from "@gwenjs/math";
import { usePhysics3D } from "../composables";
import { noteJoint } from "../plugin/actor-body";
import { axisOf } from "../plugin/joint-management";
import { makeDummyJoint } from "../plugin/plugin-helpers";
import type { Physics3DAPI } from "../types/api";
import type {
  JointHandle3D,
  FixedJointOpts,
  RevoluteJointOpts,
  PrismaticJointOpts,
  BallJointOpts,
  SpringJointOpts,
} from "../types/joints";

/**
 * Discriminated union of all joint option types.
 *
 * The `type` field selects which joint factory is used:
 * - `'fixed'`     — rigid weld, no relative movement ({@link FixedJointOpts})
 * - `'revolute'`  — hinge rotation around one axis ({@link RevoluteJointOpts})
 * - `'prismatic'` — linear slide along one axis ({@link PrismaticJointOpts})
 * - `'ball'`      — spherical, unrestricted rotation ({@link BallJointOpts})
 * - `'spring'`    — elastic connection with rest length ({@link SpringJointOpts})
 */
export type UseJointOpts =
  | ({ type: "fixed" } & FixedJointOpts)
  | ({ type: "revolute" } & RevoluteJointOpts)
  | ({ type: "prismatic" } & PrismaticJointOpts)
  | ({ type: "ball" } & BallJointOpts)
  | ({ type: "spring" } & SpringJointOpts);

/**
 * Handle returned by {@link useJoint}.
 *
 * Provides motor control, enable/disable toggling, and cleanup via `dispose()`.
 */
export interface UseJointHandle {
  /**
   * The numeric joint identifier. Pass to raw `Physics3DAPI` methods if needed.
   * It is `0xffffffff` while there is no joint: in a factory, and when none could be made.
   */
  readonly id: JointHandle3D;
  /**
   * Sets a motor target velocity. A motor is for `revolute` and `prismatic` joints.
   *
   * A speed of 0 holds only a slider whose axis goes through the centre of its load.
   * A motor that pushes keeps its bodies awake.
   *
   * @param velocity - Target speed: rad/s (revolute) or m/s (prismatic).
   * @param maxForce - Maximum torque or force, in N·m (revolute) or N (prismatic). It is
   *   a real maximum: it must beat the weight of the load. A negative value counts as 0.
   */
  setMotorVelocity(velocity: number, maxForce: number): void;
  /**
   * Sets a motor target position. A motor is for `revolute` and `prismatic` joints.
   *
   * A stiffness and a damping of 0 and 0 brake a hinge and do not push a slider.
   * A motor that pushes keeps its bodies awake.
   *
   * @param target    - Target in radians (revolute) or metres (prismatic). A hinge takes
   *   a target from -PI to PI.
   * @param stiffness - Pull toward the target (1/s²). It does not depend on the mass.
   * @param damping   - Brake on the speed (1/s). It does not depend on the mass.
   */
  setMotorPosition(target: number, stiffness: number, damping: number): void;
  /**
   * Enables or disables the joint constraint.
   *
   * Disabling a joint keeps the bodies in the simulation but removes the
   * constraint forces between them.
   *
   * @param enabled - `true` to enable the joint, `false` to disable it.
   */
  setEnabled(enabled: boolean): void;
  /**
   * Removes the joint from the simulation and frees its resources.
   *
   * The joint handle becomes invalid after this call.
   */
  dispose(): void;
}

/** A kept motor call: a velocity and its force, or a target, a stiffness and a damping. */
type Motor = readonly [number, number] | readonly [number, number, number];

/** A vector with its numbers read now, a missing one 0. A getter of a vector class counts. */
const read = (v: Partial<Vec3> = {}): Vec3 => ({ x: v.x ?? 0, y: v.y ?? 0, z: v.z ?? 0 });

/** The options as they are at the call: the joint of a factory is made later. */
function copyOf(o: UseJointOpts): UseJointOpts {
  const anchors = { anchorA: read(o.anchorA), anchorB: read(o.anchorB) };
  const ends = { bodyA: o.bodyA, bodyB: o.bodyB, ...anchors };
  switch (o.type) {
    case "fixed":
    case "ball":
      return { type: o.type, ...ends };
    case "spring": {
      const { type, restLength, stiffness, damping } = o;
      return { type, ...ends, restLength, stiffness, damping };
    }
    case "revolute":
    case "prismatic": {
      const { type, axis, limits } = o;
      // Not `read`: `{}` is the y axis, written zeros are not.
      const [x, y, z] = axisOf(axis);
      return {
        type,
        ...ends,
        axis: { x, y, z },
        ...(limits && { limits: [limits[0], limits[1]] satisfies [number, number] }),
      };
    }
  }
}

/** One joint of the service, by the `type` of the options. */
function makeJoint(physics: Physics3DAPI, opts: UseJointOpts): JointHandle3D {
  switch (opts.type) {
    case "fixed":
      return physics.addFixedJoint(opts);
    case "revolute":
      return physics.addRevoluteJoint(opts);
    case "prismatic":
      return physics.addPrismaticJoint(opts);
    case "ball":
      return physics.addBallJoint(opts);
    case "spring":
      return physics.addSpringJoint(opts);
  }
}

/**
 * Creates a physics joint between two simulation bodies and returns a
 * control handle.
 *
 * In a `defineActor()` factory, the joint is made when the factory ends, so the
 * bodies can be declared below the call. The options are read at the call. The
 * motor and `setEnabled` calls of the factory apply to the joint, and `dispose()`
 * there makes none. A refused joint makes the spawn throw. Elsewhere (a system,
 * `engine.run()`, `onStart`, `onUpdate`, the `enter` and `exit` of a state) it is
 * made at once.
 *
 * One made in the `enter` of a state: `dispose()` it in `exit`, else each entry
 * adds one more joint, and it stays after a release of the actor.
 *
 * When `axis` is given, a missing field of `axis` is 0. No `axis` and `{}` are the
 * y axis. An axis of zeros is sent as it is: x for a slider, y for a hinge. The
 * joint persists until `handle.dispose()`, and is lost after `disable()` then
 * `enable()` of one of its bodies: make it again.
 *
 * Must be called inside an active engine context (a factory, `defineSystem()`,
 * `engine.run()`, or a plugin lifecycle hook).
 *
 * @param opts - Joint type (discriminated by `type`) plus joint-specific
 *   options such as anchors, axis, limits, and spring parameters.
 * @returns A {@link UseJointHandle} for motor control, toggling, and removal.
 * @throws {GwenPluginNotFoundError} If `physics3dPlugin()` is not registered.
 *
 * @example
 * ```typescript
 * // Revolute joint acting as a door hinge
 * const hinge = useJoint({
 *   type: 'revolute',
 *   bodyA: doorFrameId,
 *   bodyB: doorPanelId,
 *   axis: { x: 0, y: 1, z: 0 },
 *   limits: [-Math.PI / 2, 0],
 * })
 *
 * // Open the door by setting motor velocity
 * hinge.setMotorVelocity(1.5, 50)
 *
 * // Clean up on scene unload
 * onDestroy(() => hinge.dispose())
 * ```
 *
 * @since 1.0.0
 */
export function useJoint(opts: UseJointOpts): UseJointHandle {
  const physics = usePhysics3D();
  const owner = tryUseEntityId();
  const none = makeDummyJoint();
  let jointId = none;
  let waiting = false;
  let motor: Motor | undefined;
  let off = false;
  let disposed = false;

  const handle: UseJointHandle = {
    get id() {
      return jointId;
    },
    setMotorVelocity(velocity: number, maxForce: number) {
      if (waiting) motor = [velocity, maxForce];
      else physics.setJointMotorVelocity(jointId, velocity, maxForce);
    },
    setMotorPosition(target: number, stiffness: number, damping: number) {
      if (waiting) motor = [target, stiffness, damping];
      else physics.setJointMotorPosition(jointId, target, stiffness, damping);
    },
    setEnabled(enabled: boolean) {
      if (waiting) off = !enabled;
      else physics.setJointEnabled(jointId, enabled);
    },
    dispose() {
      if (waiting) disposed = true;
      else physics.removeJoint(jointId);
    },
  };

  if (owner !== undefined) {
    const kept = copyOf(opts);
    waiting = onFactoryEnd(() => {
      waiting = false;
      if (disposed) return;
      jointId = makeJoint(physics, kept);
      // No body, or local mode: the service warned, and there is nothing to tell.
      if (jointId === none) return;
      if (motor?.length === 2) handle.setMotorVelocity(...motor);
      else if (motor) handle.setMotorPosition(...motor);
      if (off) handle.setEnabled(false);
    });
    if (waiting) {
      noteJoint(owner);
      return handle;
    }
  }
  jointId = makeJoint(physics, opts);
  return handle;
}
