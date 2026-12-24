/**
 * Shared physics types. One declaration for both dimensions.
 */

import type { Quat, Vec2, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";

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
 * Layer membership or mask.
 * A name is a bit index. A number is a raw mask. An array is combined with OR.
 */
export type LayerSelector = string | number | readonly (string | number)[];

/** Filter fields shared by collider options. */
export interface ColliderFilterOptions {
  layer?: LayerSelector;
  mask?: LayerSelector;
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
  layer?: LayerSelector;
  mask?: LayerSelector;
}

/** Static body. `shape` exists only in 2D. `material` exists only in 3D. */
export type StaticBodyOptions<D extends Dim> = {
  /** Collision layer. Name, bitmask, or a list of either. */
  layer?: LayerSelector;
  /** Collision mask. Name, bitmask, or a list of either. */
  mask?: LayerSelector;
  /** Generates events but no physical response. @default false */
  isSensor?: boolean;
} & (D extends "2d"
  ? {
      /** Collider shape type. @default 'box' */
      shape?: "box" | "ball";
    }
  : {
      /** Preset name. Not applied yet. */
      material?: string;
    });

/**
 * Dynamic body. `shape` exists only in 2D. `ccdEnabled`, `isSensor`, `material`, the
 * `initial*` fields and `quality` exist only in 3D.
 */
export type DynamicBodyOptions<D extends Dim> = BodyOptions &
  (D extends "2d"
    ? {
        /** Collider shape type. @default 'box' */
        shape?: "box" | "ball";
      }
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

/** Surface fields of a 3D collider. An explicit number, `0` included, overrides the `material` preset. */
interface SurfaceOptions {
  /** Surface friction coefficient (≥ 0). Left out, the `material` preset (or `default`) applies. */
  friction?: number;
  /** Bounciness, `0` for none. Left out, the `material` preset (or `default`) applies. */
  restitution?: number;
}

/** Filter and surface fields of a 2D sphere or capsule collider. */
interface RoundOptions2D {
  layer?: LayerSelector;
  mask?: LayerSelector;
  /** Generates events and holds nothing. @default false */
  sensor?: boolean;
  /** Surface friction coefficient (≥ 0). @default 0.5 */
  friction?: number;
  /** Bounciness, `0` for none. @default 0 */
  restitution?: number;
  /** Holds only what comes from above. @default false */
  oneWay?: boolean;
}

/** Box collider. `d` and `offsetZ` exist only in 3D. */
export type BoxColliderOptions<D extends Dim> = ColliderFilterOptions & {
  w: number;
  h: number;
  /** Collider offset from the body along X, world units. */
  offsetX?: number;
  /** Collider offset from the body along Y, world units. */
  offsetY?: number;
} & (D extends "3d" ? { d?: number; offsetZ?: number } & SurfaceOptions : object);

/** Sphere collider. `offsetZ` exists only in 3D. `sensor` and `oneWay` exist only in 2D. */
export type SphereColliderOptions<D extends Dim> = {
  radius: number;
  /** Collider offset from the body along X, world units. */
  offsetX?: number;
  /** Collider offset from the body along Y, world units. */
  offsetY?: number;
} & (D extends "3d"
  ? ColliderFilterOptions & { offsetZ?: number } & SurfaceOptions
  : RoundOptions2D);

/** Capsule collider. `offsetZ` and `axis` exist only in 3D. `sensor` and `oneWay` only in 2D. */
export type CapsuleColliderOptions<D extends Dim> = {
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
  ? ColliderFilterOptions & { offsetZ?: number; axis?: "x" | "y" | "z" } & SurfaceOptions
  : RoundOptions2D);

/** Resolved contact delivered to `onContact` and `physics:collision`. */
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

/** Sensor overlap after a transition. */
export interface SensorState {
  /** Number of distinct overlapping contacts right now. */
  contactCount: number;
  /** `true` when the sensor is active. `set` can store active at count 0 (`packages/physics-core/src/sensor-tracker.ts:40`). */
  isActive: boolean;
}

/** Plugin options both dimensions share. */
export interface PhysicsConfigBase<D extends Dim> {
  gravity?: Partial<DimVec<D>>;
  maxEntities?: number;
  qualityPreset?: QualityPreset;
  debug?: boolean;
  coalesceEvents?: boolean;
  /** Layer name to bit index. At most 32 entries. Bits are integers in `0..31`. */
  layers?: Record<string, number>;
  maxLinearVelocity?: number;
}
