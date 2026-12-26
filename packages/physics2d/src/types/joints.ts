/** Options and handle of the 2D `useJoint()`. Type only. */
import type { Vec2 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";

/** The id of a joint in the world. `0` is no joint. */
export type JointHandle2D = number;

/** Shared options of every joint type. Lengths are in world units. */
export interface JointOptsBase {
  bodyA: EntityId;
  bodyB: EntityId;
  /** Local to `bodyA`. A missing component is 0. */
  anchorA?: Partial<Vec2>;
  /** Local to `bodyB`. A missing component is 0. */
  anchorB?: Partial<Vec2>;
}

/** A weld: `bodyB` takes the angle of `bodyA`, the anchors stay together. */
export interface FixedJointOpts extends JointOptsBase {}

/** A hinge: the anchors stay together, the bodies turn around them. */
export interface RevoluteJointOpts extends JointOptsBase {
  /** `[min, max]` in radians of the angle of `bodyB` minus that of `bodyA`. */
  limits?: [number, number];
}

/** A slider: `bodyB` slides along the axis and takes the angle of `bodyA`. */
export interface PrismaticJointOpts extends JointOptsBase {
  /** Local to `bodyA`, only its direction counts. A missing component is 0. Default `{x:0,y:1}`. */
  axis?: Partial<Vec2>;
  /** `[min, max]` along the axis. */
  limits?: [number, number];
}

/** A rope: the anchors are never further apart than `maxLength`. */
export interface DistanceJointOpts extends JointOptsBase {
  maxLength: number;
}

/** Pulls the anchors toward `restLength`. A `stiffness` and a `damping` of 0 push nothing. */
export interface SpringJointOpts extends JointOptsBase {
  restLength: number;
  stiffness: number;
  damping: number;
}

/** Options of `useJoint()`, by `type`. */
export type UseJointOpts =
  | ({ type: "fixed" } & FixedJointOpts)
  | ({ type: "revolute" } & RevoluteJointOpts)
  | ({ type: "prismatic" } & PrismaticJointOpts)
  | ({ type: "distance" } & DistanceJointOpts)
  | ({ type: "spring" } & SpringJointOpts);

/**
 * Handle returned by `useJoint()`. After `dispose()`, the end of the declaring actor or the plugin
 * teardown, a call does nothing and never throws. A handle made in an actor factory keeps each
 * motor and `setEnabled` call for the next life of that actor, with or without a joint.
 */
export interface UseJointHandle {
  /** `0` before it is made, and after a release, a destroy or `dispose()`. A new one has a new id. */
  readonly id: JointHandle2D;
  /**
   * Speed motor of a revolute (rad/s) or a prismatic (units/s); other kinds do not move.
   * A speed of 0 under load only brakes: hold the load with `setMotorPosition` or `limits`.
   * @throws {GwenError} `PHYSICS2D:INVALID_QUERY` for a refused number. The motor stays.
   */
  setMotorVelocity(velocity: number, maxForce: number): void;
  /**
   * Position motor of a revolute (radians, modulo a turn) or a prismatic; other kinds do not move.
   * @throws {GwenError} `PHYSICS2D:INVALID_QUERY` for a refused number. The motor stays.
   */
  setMotorPosition(target: number, stiffness: number, damping: number): void;
  /** Turns the constraint on or off. The bodies stay in the world. */
  setEnabled(enabled: boolean): void;
  /** Removes the joint for good. A second call does nothing. */
  dispose(): void;
}
