/**
 * Shared physics types. One declaration for both dimensions.
 */

import type { Quat, Vec2, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import type { PhysicsGroup } from "./collision-groups.js";

/** Physics dimension. */
export type Dim = "2d" | "3d";

/** Position type of a dimension. 2D is `Vec2`, 3D is `Vec3`. */
export type DimVec<D extends Dim> = D extends "2d" ? Vec2 : Vec3;

/** Rotation type of a dimension. 2D is radians, 3D is a quaternion. */
export type DimRot<D extends Dim> = D extends "2d" ? number : Quat;

/** How a body participates in the simulation. */
export type BodyKind = "fixed" | "dynamic" | "kinematic";

/** Numeric body kind sent across the bridge. Matches `BodyType::from_u8`. */
export const BODY_KIND_CODE = {
  fixed: 0,
  dynamic: 1,
  kinematic: 2,
} as const;

/** Solver quality preset. */
export type QualityPreset = "low" | "medium" | "high" | "esport";

/** Numeric quality preset sent across the bridge. */
export const QUALITY_PRESET_CODE = {
  low: 0,
  medium: 1,
  high: 2,
  esport: 3,
} as const;

/**
 * What the `groups` option of a query takes: a group of `defineCollisions`, or a list of them.
 * A group is its own bit: `[Groups.enemy]` sees the colliders whose `group` is `enemy`, whatever
 * they touch. A link is not membership: a collider whose group lists `enemy` is not seen.
 */
export type GroupSelector = PhysicsGroup | readonly PhysicsGroup[];

/** Sensor and material fields shared by collider options. */
export interface ColliderFilterOptions {
  isSensor?: boolean;
  material?: string;
}

/** Fields both body option bags share. */
export interface BodyOptions {
  mass?: number;
  gravityScale?: number;
  linearDamping?: number;
  angularDamping?: number;
  fixedRotation?: boolean;
}

/**
 * Static body. `isSensor` and `material` exist only in 3D: the 2D options have no field.
 * A body has no `layer` and no `mask`: put a `group` on each collider.
 */
export type StaticBodyOptions<D extends Dim> = D extends "2d"
  ? Record<string, never>
  : {
      /** Generates events but no physical response. @default false */
      isSensor?: boolean;
      /** Preset name. Not applied yet. */
      material?: string;
    };

/**
 * Dynamic body. `ccdEnabled`, `isSensor`, `material`, the `initial*` fields and `quality` exist
 * only in 3D.
 */
export type DynamicBodyOptions<D extends Dim> = BodyOptions &
  (D extends "2d"
    ? unknown
    : {
        /**
         * Enable Continuous Collision Detection (CCD). A fast body already stops on static
         * bodies; CCD also stops it on kinematic and dynamic bodies, not on another CCD body.
         * @default false
         */
        ccdEnabled?: boolean;
        /** Generates events but no physical response. @default false */
        isSensor?: boolean;
        /** Preset name. Not applied yet. */
        material?: string;
        /** Initial world-space position in metres. */
        initialPosition?: Partial<Vec3>;
        /** Initial orientation as a unit quaternion. */
        initialRotation?: Partial<Quat>;
        /** Initial linear velocity in m/s. */
        initialLinearVelocity?: Partial<Vec3>;
        /** Initial angular velocity in rad/s. */
        initialAngularVelocity?: Partial<Vec3>;
        /**
         * CCD quality preset for fast-moving bodies.
         * @default 'medium'
         */
        quality?: QualityPreset;
      });

/** Initial pose of a kinematic body. */
export interface KinematicBodyOptions<D extends Dim> {
  initialPosition?: DimVec<D>;
  initialRotation?: DimRot<D>;
  fixedRotation?: boolean;
}

/** Filter and surface fields of a box, sphere or capsule collider, in both dimensions. */
interface RoundOptions {
  /**
   * The group of the collider, from `defineCollisions`.
   *
   * @throws {GwenError} 2D: `PHYSICS:INVALID_COLLISION_GROUPS` for the 33rd group of the world.
   * 3D, dev only: `PHYSICS:SECOND_COLLISION_TABLE` for a group of a second table.
   */
  group?: PhysicsGroup;
  /**
   * Generates events and holds nothing. With no `density`, a sensor also weighs nothing.
   * @default false
   */
  sensor?: boolean;
  /** Surface friction coefficient (≥ 0). 2D: @default 0.5. 3D: left out, the `material` preset. */
  friction?: number;
  /** Bounciness, `0` for none. 2D: @default 0. 3D: left out, the `material` preset. */
  restitution?: number;
  /** Holds only on its upper side, the side against gravity. @default false */
  oneWay?: boolean;
}

/** The fields only the 2D colliders have. */
interface FlatOptions {
  /**
   * Density in kg/m², 0 or more. A body with a `mass` of its own keeps that total. Left out, a
   * solid has density 1, and a sensor weighs nothing: no mass, no centre, no inertia. When no
   * other shape of the body weighs, such sensors count with density 1. A sensor with a density
   * counts. With a `mass`, a density above 0 only says that it counts; at 0 it changes nothing.
   */
  density?: number;
}

/** The `density` of the 3D box, sphere and capsule colliders. */
interface SpaceOptions {
  /**
   * Of a zone (`sensor: true`), in kg/m³, 0 or more. On an actor, a `density` above 0 only says
   * that the zone counts, for the centre and the turn: each shape counts the same per volume. The
   * weight stays the `mass` of the body, 1 kg with none, so `0.1` and `5` give the same. A zone at
   * 0 changes nothing.
   *
   * The number is in kg/m³ only for the colliders of the service. A solid ignores it, with the
   * dev warning `PHYSICS3D:DENSITY_IGNORED`.
   *
   * @throws {GwenError} `PHYSICS3D:INVALID_COLLIDER` for a zone with NaN, infinite or negative.
   */
  density?: number;
}

/** Box collider. `d`, `offsetZ` and `material` exist only in 3D. */
export type BoxColliderOptions<D extends Dim> = RoundOptions & {
  w: number;
  h: number;
  /** Collider offset from the body along X, world units. */
  offsetX?: number;
  /** Collider offset from the body along Y, world units. */
  offsetY?: number;
} & (D extends "3d"
    ? SpaceOptions & { d?: number; offsetZ?: number; material?: string }
    : FlatOptions);

/** Sphere collider. `offsetZ` and `material` exist only in 3D. */
export type SphereColliderOptions<D extends Dim> = RoundOptions & {
  radius: number;
  /** Collider offset from the body along X, world units. */
  offsetX?: number;
  /** Collider offset from the body along Y, world units. */
  offsetY?: number;
} & (D extends "3d" ? SpaceOptions & { offsetZ?: number; material?: string } : FlatOptions);

/** Capsule collider. `offsetZ`, `axis` and `material` exist only in 3D. */
export type CapsuleColliderOptions<D extends Dim> = RoundOptions & {
  radius: number;
  /**
   * 2D: the total height, from end to end. Under `2 * radius` the collider is a ball of radius
   * `radius`. 3D: the length of the cylinder, without the two round ends.
   */
  height: number;
  /** Collider offset from the body along X, world units. */
  offsetX?: number;
  /** Collider offset from the body along Y, world units. */
  offsetY?: number;
} & (D extends "3d"
    ? SpaceOptions & { offsetZ?: number; axis?: "x" | "y" | "z"; material?: string }
    : FlatOptions);

/** Resolved contact delivered to `physics:collision`. */
export interface CollisionContact {
  /** Resolved packed EntityId of the first participant. */
  entityA: EntityId;
  /** Resolved packed EntityId of the second participant. */
  entityB: EntityId;
  /** Collider id on A side when available. */
  aColliderId?: number;
  /** Collider id on B side when available. */
  bColliderId?: number;
  /** `true` = contact started this frame, `false` = contact ended. */
  started: boolean;
}

/**
 * The contact an `onContact` or `onAnyContact` callback of a 2D world reads, during the call only.
 */
export interface Contact2D {
  /** Collider id of the actor of `onContact`, of `a` in `onAnyContact`. */
  readonly self: number | undefined;
  /** Collider id of `other`, of `b` in `onAnyContact`. */
  readonly otherCollider: number | undefined;
  /** With `normalY`: the unit normal toward the side of `self`, in world space. */
  readonly normalX: number;
  readonly normalY: number;
  /** The group `otherCollider` has now, `undefined` with none. Looked up at each read. */
  readonly otherGroup: PhysicsGroup | undefined;
}

/** The contact of a 3D world. */
export interface Contact3D extends Contact2D {
  readonly normalZ: number;
}

/** Sensor overlap after a transition. */
export interface SensorState {
  /** Number of distinct overlapping contacts right now. */
  contactCount: number;
  /** `true` when the sensor is active. `PhysicsSensorTracker.set` can store active at count 0. */
  isActive: boolean;
}

/** Plugin options both dimensions share. */
export interface PhysicsConfigBase<D extends Dim> {
  gravity?: Partial<DimVec<D>>;
  maxEntities?: number;
  qualityPreset?: QualityPreset;
  debug?: boolean;
  /**
   * Merges the contact events of one physics step, per pair of colliders: the first one is kept,
   * and the last one when it is of the other kind. `false` gives each crossing. Default `true`.
   */
  coalesceEvents?: boolean;
  maxLinearVelocity?: number;
}
