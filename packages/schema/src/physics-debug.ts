/**
 * @file Physics debug contract, types only. A dev build of `@gwenjs/physics2d` provides
 * {@link PhysicsDebug2D} under `physics2d:debug`, one of `@gwenjs/physics3d` provides
 * {@link PhysicsDebug3D} under `physics3d:debug`. A production build provides nothing there.
 *
 * @module
 */

import type { EntityId } from "./entity.js";

/** One collider of the 2D world, as it is at the read. */
export interface DebugCollider2D {
  /** Outline in the collider frame: a capsule lies along Y, a polygon is closed. */
  readonly shape:
    | { readonly kind: "box"; readonly hw: number; readonly hh: number }
    | { readonly kind: "circle"; readonly radius: number }
    | { readonly kind: "capsule"; readonly radius: number; readonly halfHeight: number }
    | {
        readonly kind: "polygon" | "polyline";
        readonly points: readonly { readonly x: number; readonly y: number }[];
      };
  /** World position of the collider, in world units: the offset is applied and turned. */
  readonly x: number;
  readonly y: number;
  /** World angle, in radians. */
  readonly angle: number;
  /** `asleep`: a dynamic body that the world put to sleep. */
  readonly state: "static" | "dynamic" | "kinematic" | "asleep";
  readonly sensor: boolean;
  /** Absent for a tilemap chunk. */
  readonly entityId?: EntityId;
  /** Absent when the add gave none. */
  readonly colliderId?: number;
}

/** The last cast of one `useRaycast` ray of the 2D world, in world units. */
export interface DebugRay2D {
  /** The origin of that cast. */
  readonly start: { readonly x: number; readonly y: number };
  /** The hit point. On a miss, the point `maxDist` away along the direction. */
  readonly end: { readonly x: number; readonly y: number };
  /** Absent on a miss. */
  readonly hit?: {
    readonly point: { readonly x: number; readonly y: number };
    /** (0, 0) when a solid ray starts inside a shape. */
    readonly normal: { readonly x: number; readonly y: number };
  };
}

/** The colliders and rays of one 2D world. */
export interface PhysicsDebug2D {
  /** The `debug` option of the physics config: an overlay starts shown when it is true. */
  readonly visible: boolean;
  /** The colliders that are in the world now. The read changes nothing and wakes no body. */
  colliders(): readonly DebugCollider2D[];
  /** The live `useRaycast` rays, each as its last cast. The read casts nothing. */
  rays(): readonly DebugRay2D[];
}

/** One collider of the 3D world, as it is at the read. */
export interface DebugCollider3D {
  /**
   * In the collider frame: `hw`, `hh`, `hd` are half sizes and a capsule lies along Y. A tool
   * does not write in the arrays of a mesh or a heightfield.
   */
  readonly shape:
    | { readonly kind: "box"; readonly hw: number; readonly hh: number; readonly hd: number }
    | { readonly kind: "sphere"; readonly radius: number }
    | { readonly kind: "capsule"; readonly radius: number; readonly halfHeight: number }
    | {
        readonly kind: "convex";
        /** The vertices as given, not only those of the hull. */
        readonly points: readonly {
          readonly x: number;
          readonly y: number;
          readonly z: number;
        }[];
      }
    | {
        readonly kind: "mesh";
        /** `[x0, y0, z0, x1, …]`, in metres. Empty for a baked mesh: none is held in JS. */
        readonly vertices: Float32Array;
        /** Three vertex numbers for each triangle. Empty for a baked mesh. */
        readonly indices: Uint32Array;
      }
    | {
        /**
         * A grid of heights, centred on the position of the collider. `heights` is row-major, with
         * rows along Z and cols along X: sample `[r * cols + c]` is at local
         * `((c / (cols - 1) - 0.5) * scaleX, h * scaleY, (r / (rows - 1) - 0.5) * scaleZ)`.
         */
        readonly kind: "heightfield";
        readonly rows: number;
        readonly cols: number;
        readonly heights: Float32Array;
        readonly scaleX: number;
        readonly scaleY: number;
        readonly scaleZ: number;
      };
  /** World position of the collider, in metres: the offset is applied and turned. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** World rotation, a unit quaternion. It holds the axis of a capsule along X or Z. */
  readonly rotation: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
  };
  /** `asleep`: a dynamic body that the world put to sleep. */
  readonly state: DebugCollider2D["state"];
  readonly sensor: boolean;
  readonly entityId?: EntityId;
  /** Absent for a box of `bulkSpawnStaticBoxes`. */
  readonly colliderId?: number;
}

/** The colliders of one 3D world. */
export interface PhysicsDebug3D {
  /** The `debug` option of the physics config. */
  readonly visible: boolean;
  /** The colliders that are in the world now. The read changes nothing and wakes no body. */
  colliders(): readonly DebugCollider3D[];
}

/**
 * The collider overlay of a running game. A dev build of `@gwenjs/renderer-core` provides it under
 * `colliderOverlay`. A production build provides nothing there.
 */
export interface ColliderOverlayService {
  /** True while the overlay is shown. False before `engine:init` and with no `physics2d:debug`. */
  readonly visible: boolean;
  /** Shows or hides the overlay, or flips it with no argument. Before the start, it sets the start. */
  toggle(visible?: boolean): void;
}

/** The keys a dev build of a physics package provides: a tool types them without that package. */
export interface PhysicsDebugServices {
  "physics2d:debug": PhysicsDebug2D;
  "physics3d:debug": PhysicsDebug3D;
}
