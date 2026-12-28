import type { Quat, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { GroupSelector } from "@gwenjs/physics-core";

import type { Physics3DColliderShape } from "./colliders";

// ─── Joint handle & id ────────────────────────────────────────────────────────

/**
 * Opaque numeric joint identifier returned by all `addXxxJoint` factory
 * methods. Pass it to `removeJoint`, `setJointMotorVelocity`, etc.
 */
export type JointHandle3D = number;

/**
 * Alias of {@link JointHandle3D} used as the parameter type in joint-control
 * methods such as `removeJoint` and `setJointMotorVelocity`.
 */
export type JointId = JointHandle3D;

// ─── Joint options ────────────────────────────────────────────────────────────

/** Shared options present on every joint type. */
export interface JointOptsBase {
  /** First body participating in the joint. */
  bodyA: EntityId;
  /** Second body participating in the joint. */
  bodyB: EntityId;
  /**
   * Anchor point on `bodyA` in local body-A space (metres).
   * @default { x: 0, y: 0, z: 0 }
   */
  anchorA?: Partial<Vec3>;
  /**
   * Anchor point on `bodyB` in local body-B space (metres).
   * @default { x: 0, y: 0, z: 0 }
   */
  anchorB?: Partial<Vec3>;
}

/**
 * Options for a **fixed (weld)** joint.
 *
 * Locks both bodies together with no relative movement.
 */
export interface FixedJointOpts extends JointOptsBase {}

/**
 * Options for a **revolute (hinge)** joint.
 *
 * Allows rotation around a single axis; optionally limited by angular bounds.
 */
export interface RevoluteJointOpts extends JointOptsBase {
  /**
   * Rotation axis in body-A local space (should be normalized).
   * When given, a missing field is 0. No axis and `{}` are the y axis.
   * An axis of zeros is sent as it is: it is y for a hinge.
   * @default { x: 0, y: 1, z: 0 }
   */
  axis?: Partial<Vec3>;
  /**
   * Optional angular limits `[min, max]` in radians.
   * Omit to allow unrestricted rotation.
   */
  limits?: [number, number];
}

/**
 * Options for a **prismatic (slider)** joint.
 *
 * Allows linear translation along a single axis; optionally limited.
 */
export interface PrismaticJointOpts extends JointOptsBase {
  /**
   * Slide axis in body-A local space (should be normalized).
   * When given, a missing field is 0. No axis and `{}` are the y axis.
   * An axis of zeros is sent as it is: it is x for a slider.
   * @default { x: 0, y: 1, z: 0 }
   */
  axis?: Partial<Vec3>;
  /**
   * Optional linear limits `[min, max]` in metres.
   * Omit to allow unrestricted translation.
   */
  limits?: [number, number];
}

/**
 * Options for a **ball (spherical)** joint.
 *
 * Allows unrestricted rotation around the anchor point.
 */
export interface BallJointOpts extends JointOptsBase {}

/**
 * Options for a **spring** joint.
 *
 * Pulls the two anchor points toward a target rest length with configurable
 * stiffness and damping.
 */
export interface SpringJointOpts extends JointOptsBase {
  /** Natural rest length of the spring in metres. */
  restLength: number;
  /** Spring stiffness coefficient in N/m. */
  stiffness: number;
  /** Spring damping coefficient in N·s/m. */
  damping: number;
}

// ─── Query results ────────────────────────────────────────────────────────────

/**
 * Result returned by a successful `castRay()` call.
 */
export interface RayHit {
  /** The entity whose collider was struck. */
  entity: EntityId;
  /** Distance from the ray origin to the hit point in metres. */
  distance: number;
  /** Surface normal at the hit point (unit vector). */
  normal: Vec3;
  /** World-space hit point in metres. */
  point: Vec3;
}

/**
 * Result returned by a successful `castShape()` call.
 */
export interface ShapeHit {
  /** The entity whose collider was struck. */
  entity: EntityId;
  /** Time of impact (distance along the cast direction) in metres. */
  distance: number;
  /** Surface normal at the contact point (unit vector). */
  normal: Vec3;
  /** World-space contact point in metres. */
  point: Vec3;
  /** Witness point on the hit collider, in world space: the same as `point`. */
  witnessA: Vec3;
  /** Witness point on the moving shape, in its local space (before its rotation and position). */
  witnessB: Vec3;
}

/**
 * Result returned by a successful `projectPoint()` call.
 */
export interface PointProjection {
  /** The entity whose collider is nearest to the query point. */
  entity: EntityId;
  /** Projected point on the collider surface in world space. */
  point: Vec3;
  /** `true` when the input point is inside the collider geometry. */
  isInside: boolean;
}

// ─── Pathfinding ──────────────────────────────────────────────────────────────

/**
 * Options supplied to `initNavGrid3D` to upload a voxel navigation grid.
 */
export interface Pathfinding3DOptions {
  /**
   * Raw voxel grid data (`1` byte per cell).
   * `0` = open/walkable, `1` = solid/blocked.
   */
  grid: Uint8Array;
  /** Number of cells along the X axis. */
  width: number;
  /** Number of cells along the Y axis. */
  height: number;
  /** Number of cells along the Z axis. */
  depth: number;
  /** World-space size of each cubic cell in metres. */
  cellSize: number;
  /**
   * World-space origin of the voxel grid.
   * @default { x: 0, y: 0, z: 0 }
   */
  origin?: Partial<Vec3>;
}

/**
 * A single waypoint in a path returned by `findPath3D`.
 */
export interface PathWaypoint3D {
  /** X coordinate in metres. */
  x: number;
  /** Y coordinate in metres. */
  y: number;
  /** Z coordinate in metres. */
  z: number;
}

// ─── Character Controller ─────────────────────────────────────────────────────

/**
 * Options of `useCharacterController` and of `addCharacterController`.
 */
export interface CharacterControllerOpts {
  /**
   * Maximum step height the controller can automatically climb (metres).
   * @default 0.35
   */
  stepHeight?: number;
  /**
   * Maximum walkable slope angle in degrees.
   * Steeper surfaces are treated as walls.
   * @default 45
   */
  slopeLimit?: number;
  /**
   * Extra skin width used for depenetration (metres).
   * @default 0.02
   */
  skinWidth?: number;
  /**
   * Distance at which the controller snaps to the ground (metres).
   * A platform that goes down leaves a gap of one frame of its fall: the snap closes it only when
   * the gap is at most this. It does not close it near a step or a block, nor when the hero pushes
   * a small crate. A hero that keeps the gap is still carried; near a step or a block it may lose
   * the ground for a moment, or climb a block higher than `stepHeight`.
   * `0` turns the snap off: the hero keeps that gap.
   * @default 0.2
   */
  snapToGround?: number;
  /**
   * Whether the controller slides along steep slopes rather than stopping.
   * @default true
   */
  slideOnSteepSlopes?: boolean;
  /**
   * Whether to apply impulses to dynamic bodies on collision.
   * @default true
   */
  applyImpulsesToDynamic?: boolean;
}

/**
 * Handle returned by `addCharacterController`.
 *
 * Use `move()` each frame to drive the controller; read `isGrounded` and
 * `groundNormal` to implement jump, landing, and slope responses.
 */
export interface CharacterControllerHandle {
  /**
   * `true` when the controller was grounded during the last `move()` call. A `dt` of 0 does not
   * count.
   */
  readonly isGrounded: boolean;
  /**
   * Surface normal of the ground contact in world space, or `null` when the
   * controller is airborne.
   */
  readonly groundNormal: Vec3 | null;
  /**
   * Entity the controller is standing on, or `null` when airborne or when ground
   * entity tracking is unavailable.
   *
   * Populated from the 5-float return value of `physics3d_character_controller_move`
   * when the WASM layer supports it.
   */
  readonly groundEntity: EntityId | null;
  /**
   * The move asked by the last `move()` call (metres): `desiredVelocity × dt`, not the move made.
   * A wall, a step or a slope can make the body go less far. A `dt` of 0 does not count.
   */
  readonly lastTranslation: Vec3;
  /**
   * Drive the character controller.
   *
   * In WASM mode delegates to Rapier's character controller which handles
   * step-up, slope sliding, and skin-width depenetration.
   * In local mode approximates movement via direct position integration.
   * A `dt` of 0 does not count: nothing moves, and the handle keeps what it said.
   *
   * @param desiredVelocity - Desired velocity in m/s.
   * @param dt - Frame delta time in seconds.
   * @throws {GwenError} `PHYSICS3D:NOT_INITIALIZED` when the physics3d plugin was torn down.
   *   The handle keeps its last `lastTranslation`. A handle returned for an entity the plugin does not own stays a no-op.
   */
  move(desiredVelocity: Vec3, dt: number): void;
}

// ─── Composable slot types ────────────────────────────────────────────────────

/**
 * Options for registering a persistent per-frame raycast slot via
 * `registerRaycastSlot`.
 */
export interface RaycastOpts {
  /** Ray direction. Takes any length but zero, only its direction counts. */
  direction: Vec3;
  /**
   * Maximum ray travel distance in metres.
   * @default 100
   */
  maxDist?: number;
  /**
   * The groups the query sees: a group of `defineCollisions` or a list of them; `[]` is every
   * collider. A collider with no `group` is in every group: a query that names a
   * group sees it. A composable reads it once, at its call.
   * @default every collider
   */
  groups?: GroupSelector | undefined;
  /**
   * An entity whose body is skipped. A dead one, or one with no body, skips nothing. A
   * composable reads it at each step.
   */
  ignore?: EntityId | undefined;
  /**
   * Whether a ray starting inside a solid collider registers a hit.
   * @default true
   */
  solid?: boolean;
  /**
   * Callback returning the ray origin each frame.
   * @default () => \{ x: 0, y: 0, z: 0 \}
   */
  origin?: () => Vec3;
}

/**
 * Mutable result record stored inside a raycast slot and updated each frame.
 * @internal
 */
export interface RaycastSlotResult {
  /** Whether the ray hit anything during the last step. */
  hit: boolean;
  /** Hit entity, or the zero entity when no hit occurred. */
  entity: EntityId;
  /** Distance to the hit point in metres. */
  distance: number;
  /** Surface normal at the hit point. */
  normal: Vec3;
  /** World-space hit point. */
  point: Vec3;
}

/**
 * Handle returned by `registerRaycastSlot`.
 *
 * The physics step writes these properties after each step, with the answer of
 * `castRay`. A miss or an unregistered slot leaves the reset state.
 */
export interface RaycastHandle {
  /** `true` when the last step produced a hit. */
  readonly hit: boolean;
  /** The hit entity from the last step. */
  readonly entity: EntityId;
  /** Distance to the last hit in metres. */
  readonly distance: number;
  /** Surface normal at the last hit. */
  readonly normal: Vec3;
  /** World-space last hit point. */
  readonly point: Vec3;
  /** @internal Slot id used by `unregisterRaycastSlot`. */
  readonly _id: number;
}

/**
 * Options for registering a persistent per-frame shape-cast slot via
 * `registerShapeCastSlot`.
 */
export interface ShapeCastOpts {
  /** Shape to sweep through the scene. */
  shape: Physics3DColliderShape;
  /** Sweep direction. Takes any length but zero, only its direction counts. */
  direction: Vec3;
  /**
   * Maximum sweep distance in metres.
   * @default 100
   */
  maxDist?: number;
  /**
   * The groups the query sees: a group of `defineCollisions` or a list of them; `[]` is every
   * collider. A collider with no `group` is in every group: a query that names a
   * group sees it. A composable reads it once, at its call.
   * @default every collider
   */
  groups?: GroupSelector | undefined;
  /**
   * An entity whose body is skipped. A dead one, or one with no body, skips nothing. A
   * composable reads it at each step.
   */
  ignore?: EntityId | undefined;
  /**
   * Callback returning the cast origin each frame.
   * @default () => \{ x: 0, y: 0, z: 0 \}
   */
  origin?: () => Vec3;
  /**
   * Callback returning the cast rotation each frame.
   * @default () => identity quaternion
   */
  rotation?: () => Quat;
}

/**
 * Mutable result record stored inside a shape-cast slot and updated each frame.
 * @internal
 */
export interface ShapeCastSlotResult {
  /** Whether the sweep hit anything during the last step. */
  hit: boolean;
  /** Hit entity, or the zero entity when no hit. */
  entity: EntityId;
  /** Time of impact (distance) of the last hit. */
  distance: number;
  /** Surface normal at the hit. */
  normal: Vec3;
  /** World-space contact point. */
  point: Vec3;
  /** Witness point on the hit collider, in world space: the same as `point`. */
  witnessA: Vec3;
  /** Witness point on the moving shape, in its local space (before its rotation and position). */
  witnessB: Vec3;
}

/**
 * Handle returned by `registerShapeCastSlot`.
 *
 * The physics step writes these properties after each step, with the answer of
 * `castShape`. A miss or an unregistered slot leaves the reset state.
 */
export interface ShapeCastHandle {
  /** `true` when the last step produced a hit. */
  readonly hit: boolean;
  /** The hit entity from the last step. */
  readonly entity: EntityId;
  /** Time of impact / distance of the last hit. */
  readonly distance: number;
  /** Surface normal at the last hit. */
  readonly normal: Vec3;
  /** World-space contact point from the last hit. */
  readonly point: Vec3;
  /** Witness point on the hit collider, in world space: the same as `point`. */
  readonly witnessA: Vec3;
  /** Witness point on the moving shape, in its local space (before its rotation and position). */
  readonly witnessB: Vec3;
  /** @internal Slot id used by `unregisterShapeCastSlot`. */
  readonly _id: number;
}

/**
 * Options for registering a persistent per-frame overlap slot via
 * `registerOverlapSlot`.
 */
export interface OverlapOpts {
  /** Shape to test for overlap against all colliders. */
  shape: Physics3DColliderShape;
  /**
   * The groups the query sees: a group of `defineCollisions` or a list of them; `[]` is every
   * collider. A collider with no `group` is in every group: a query that names a
   * group sees it. A composable reads it once, at its call.
   * @default every collider
   */
  groups?: GroupSelector | undefined;
  /**
   * An entity whose body is skipped. A dead one, or one with no body, skips nothing. A
   * composable reads it at each step.
   */
  ignore?: EntityId | undefined;
  /**
   * Maximum number of overlapping entities returned per step. Values above 16 are capped at 16.
   * @default 16
   */
  maxResults?: number;
  /** Callback returning the query origin each frame. */
  origin: () => Vec3;
  /**
   * Callback returning the query rotation each frame.
   * @default () => identity quaternion
   */
  rotation?: () => Quat;
}

/**
 * Mutable result record stored inside an overlap slot and updated each frame.
 * @internal
 */
export interface OverlapSlotResult {
  /** Number of overlapping entities found during the last step. */
  count: number;
  /** Overlapping entity IDs from the last step. */
  entities: EntityId[];
}

/**
 * Handle returned by `registerOverlapSlot`.
 *
 * The physics step writes these properties after each step, with the answer of
 * `overlapShape`. `entities` is one array, cleared and refilled each step.
 * An unregistered slot leaves the reset state.
 */
export interface OverlapHandle {
  /** Number of overlapping entities from the last step. */
  readonly count: number;
  /** Overlapping entity IDs from the last step. */
  readonly entities: EntityId[];
  /** @internal Slot id used by `unregisterOverlapSlot`. */
  readonly _id: number;
}
