/**
 * Rigid body and collider configuration types.
 */

import type { LayerSelector } from "@gwenjs/physics-core";

export type { BodyKind } from "@gwenjs/physics-core";
export { BODY_KIND_CODE } from "@gwenjs/physics-core";

export interface ColliderOptions {
  /** Bounciness in [0, 1]. 0 = no bounce, 1 = perfectly elastic. @default 0 */
  restitution?: number;
  /** Friction coefficient ≥ 0. 0 = frictionless. @default 0.5 */
  friction?: number;
  /** If true, generates collision events but no physical response. @default false */
  isSensor?: boolean;
  /** Collider density in kg/m². Used when mass is 0. @default 1.0 */
  density?: number;
  /**
   * Named layer this collider belongs to. Resolved to a bitmask via the
   * layer registry initialized from `Physics2DConfig.layers`.
   * Accepts either a layer name or a raw bitmask `number`.
   * @default 0xFFFFFFFF (all layers)
   */
  layer?: LayerSelector;
  /**
   * Named layers this collider can collide with. Resolved to a bitmask.
   * Accepts a name, a raw bitmask, or a list of either.
   * @default 0xFFFFFFFF (all layers)
   */
  mask?: LayerSelector;
  /**
   * Stable collider id propagated to collision events.
   * `undefined` means absent (legacy mono-collider fallback).
   */
  colliderId?: number;
  /** Local collider offset X in world units. */
  offsetX?: number;
  /** Local collider offset Y in world units. */
  offsetY?: number;
  /** If true, only blocks collision from above (one-way platform). @default false */
  oneWay?: boolean;
}

export type ColliderShape = "box" | "ball";

export interface StaticBodyOptions {
  /** Collider shape type. @default 'box' */
  shape?: ColliderShape;
  /** Collision layer. Name, bitmask, or a list of either. @default undefined */
  layer?: LayerSelector;
  /** Collision mask. Name, bitmask, or a list of either. @default undefined */
  mask?: LayerSelector;
  /** Whether this body is a sensor. @default false */
  isSensor?: boolean;
}

export interface StaticBodyHandle {
  /** Unique body ID assigned by the physics engine. */
  readonly bodyId: number;
  /** Whether the body is currently active. */
  readonly active: boolean;
  /** Enable the body in the simulation. */
  enable(): void;
  /** Disable the body in the simulation. */
  disable(): void;
  /**
   * Move the body to a world-space position at once, through `Physics2DAPI.teleportBody`.
   * The body and its transform are there when the call returns. The collider and the scene
   * queries follow at the next step. Rotation and velocity are kept.
   * A no-op while the body is disabled.
   *
   * @param x - Target X position in world units, finite and within ±1e7.
   * @param y - Target Y position in world units, finite and within ±1e7.
   * @throws {GwenWasmError} `PHYSICS2D:INVALID_POSITION` when `x` or `y` is not finite or is
   * outside ±1e7. The body stays where it is.
   * @throws {Physics2DStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the actor is despawned.
   */
  teleport(x: number, y: number): void;
}

export interface DynamicBodyOptions {
  /** Collider shape type. @default 'box' */
  shape?: ColliderShape;
  /** Collision layer. Name, bitmask, or a list of either. @default undefined */
  layer?: LayerSelector;
  /** Collision mask. Name, bitmask, or a list of either. @default undefined */
  mask?: LayerSelector;
  /** Mass of the body. @default 1 */
  mass?: number;
  /** Linear damping factor. @default 0 */
  linearDamping?: number;
  /** Angular damping factor. @default 0 */
  angularDamping?: number;
  /**
   * Lock the body's rotation.
   * Passed through to `Physics2DAPI.addRigidBody`, including when `enable()` rebuilds the body.
   * @default false
   */
  fixedRotation?: boolean;
  /** Gravity scale. @default 1 */
  gravityScale?: number;
}

export interface DynamicBodyHandle {
  /** Unique body ID assigned by the physics engine. */
  readonly bodyId: number;
  /** Whether the body is currently active in the simulation. */
  readonly active: boolean;
  /**
   * Apply a continuous force to the body.
   *
   * Forces are accumulated within the current frame and flushed as an impulse
   * (`force * dt`) during `onBeforeUpdate`. Call this every frame to sustain a
   * constant force; the accumulator resets to zero after each flush.
   */
  applyForce(fx: number, fy: number): void;
  /** Apply an impulse to the body. A no-op while the body is disabled. */
  applyImpulse(ix: number, iy: number): void;
  /** Apply a torque to the body (optional). */
  applyTorque?(t: number): void;
  /** Set the linear velocity of the body. A no-op while the body is disabled. */
  setVelocity(vx: number, vy: number): void;
  /** Current velocity of the body. */
  readonly velocity: { x: number; y: number };
  /** Enable the body in the simulation. */
  enable(): void;
  /** Disable the body in the simulation. */
  disable(): void;
  /**
   * Move the body to a world-space position at once, through `Physics2DAPI.teleportBody`.
   * The body and its transform are there when the call returns. The collider and the scene
   * queries follow at the next step. Rotation and velocity are kept.
   * A no-op while the body is disabled.
   *
   * @param x - Target X position in world units, finite and within ±1e7.
   * @param y - Target Y position in world units, finite and within ±1e7.
   * @throws {GwenWasmError} `PHYSICS2D:INVALID_POSITION` when `x` or `y` is not finite or is
   * outside ±1e7. The body stays where it is.
   * @throws {Physics2DStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the actor is despawned.
   */
  teleport(x: number, y: number): void;
}

export type { KinematicBodyOptions } from "@gwenjs/physics-core";

/**
 * Runtime handle returned by {@link useKinematicBody} for a 2D kinematic body.
 *
 * Use {@link setVelocity} each frame to move the body. The engine integrates
 * `pos += vel * dt` in `onBeforeUpdate`. {@link moveTo} aims the body for the next step.
 * Use {@link teleport} for an instant move.
 */
export interface KinematicBodyHandle {
  /** Opaque numeric body id assigned by the physics engine. */
  readonly bodyId: number;
  /** Whether the body is currently active in the simulation. */
  readonly active: boolean;
  /**
   * Aim the body at an exact world-space position and angle. The body reaches them at the next
   * step. Use {@link teleport} for an instant move.
   *
   * @param x - Target X position in world units.
   * @param y - Target Y position in world units.
   * @param angle - Target orientation in radians. Defaults to 0 when omitted.
   */
  moveTo(x: number, y: number, angle?: number): void;
  /**
   * Set the desired linear velocity in world units per second.
   *
   * The engine integrates `pos += vel * dt` each `onBeforeUpdate` tick.
   *
   * @param vx - Velocity X component in world units per second.
   * @param vy - Velocity Y component in world units per second.
   */
  setVelocity(vx: number, vy: number): void;
  /**
   * Set the desired angular velocity in rad/s.
   *
   * No-op when the body was created with `fixedRotation: true`.
   *
   * @param omega - Angular velocity in rad/s (counter-clockwise positive).
   */
  setAngularVelocity(omega: number): void;
  /** Current linear velocity as last set by {@link setVelocity}, in world units per second. */
  readonly velocity: { x: number; y: number };
  /** Current angular velocity as last set by {@link setAngularVelocity}, in rad/s. */
  readonly angularVelocity: number;
  /** Re-create the body in the simulation (no-op when already active). */
  enable(): void;
  /** Remove the body from the simulation (no-op when already inactive). */
  disable(): void;
  /**
   * Move the body to a world-space position at once, through `Physics2DAPI.teleportBody`.
   * The body and its transform are there when the call returns. The collider and the scene
   * queries follow at the next step. Rotation and velocity are kept.
   * Unlike {@link moveTo}, it does not wait for the next step and does not set the angle. The
   * velocity set by {@link setVelocity} goes on from the new place.
   * A {@link moveTo} or the velocity step set earlier in the same frame is dropped: the body
   * stays at the new place, and the velocity moves it again one frame later.
   * A no-op while the body is disabled.
   *
   * @param x - Target X position in world units, finite and within ±1e7.
   * @param y - Target Y position in world units, finite and within ±1e7.
   * @throws {GwenWasmError} `PHYSICS2D:INVALID_POSITION` when `x` or `y` is not finite or is
   * outside ±1e7. The body stays where it is.
   * @throws {Physics2DStaleEntityError} `PHYSICS2D:STALE_ENTITY` when the actor is despawned.
   */
  teleport(x: number, y: number): void;
}

export interface BoxColliderHandle {
  /** Unique collider ID assigned by the physics engine. */
  readonly colliderId: number;
  /** Whether this collider is a sensor. */
  readonly isSensor: boolean;
}

export interface CircleColliderHandle {
  /** Unique collider ID assigned by the physics engine. */
  readonly colliderId: number;
  /** Whether this collider is a sensor. */
  readonly isSensor: boolean;
}

export interface CapsuleColliderHandle {
  /** Unique collider ID assigned by the physics engine. */
  readonly colliderId: number;
  /** Whether this collider is a sensor. */
  readonly isSensor: boolean;
}

export interface Physics2DLayerDefinition {
  [key: string]: number;
}

export type PhysicsGroundedRole = "none" | "head" | "body" | "foot";
