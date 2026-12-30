// packages/camera-core/src/types.ts
/**
 * @file Shared option types and value objects for camera-core and the camera plugins built on it.
 */

import type { EntityId } from "@gwenjs/schema";
import type { Vec3 } from "@gwenjs/math";
import type { CameraClock } from "./clock.js";

/** Easing function names accepted by CameraWaypoint and BlendOpts. */
export type EasingName =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | "easeInQuad"
  | "easeOutQuad"
  | "easeInOutQuad"
  | "easeInCubic"
  | "easeOutCubic"
  | "easeInOutCubic";

/** A single waypoint on a camera travelling path. Shared by the 2D and 3D camera plugins. */
export interface CameraWaypoint {
  /** Target position. 2D cameras use z = 0. */
  position: Vec3;
  /** Target rotation in euler radians, by the short way. 2D cameras use only z. */
  rotation?: Vec3;
  /**
   * If provided, overrides `rotation` — the camera orients toward this point/entity.
   * Only meaningful for 3D cameras.
   */
  lookAt?: Vec3 | EntityId; // Vec3 | EntityId (bigint branded)
  /** Target zoom (orthographic cameras). */
  zoom?: number;
  /** Target fov in radians (perspective cameras). */
  fov?: number;
  /** Transition duration in seconds. 0 or less jumps on the first step with time. */
  duration: number;
  /** The curve of every value above. Default linear. `easeIn`, `easeOut`, `easeInOut` are `Quad`. */
  easing?: EasingName;
}

/** Options passed to `playPath()`. The calls run once every camera of the step is pushed. */
export interface PathOpts {
  loop?: boolean;
  /** Called after the last waypoint with no `loop`: the path is already removed. */
  onComplete?: () => void;
  /** Called once for each waypoint reached, the last one included. */
  onWaypoint?: (index: number) => void;
}

/** Runtime state for a camera path in progress — stored alongside the CameraPath component. */
export interface CameraPathData {
  waypoints: CameraWaypoint[];
  opts: PathOpts;
  /** Elapsed time in the current segment (seconds). */
  elapsed: number;
}

/** Options for blend transitions between cameras. */
export interface BlendOpts {
  duration: number;
  easing?: EasingName;
  onComplete?: () => void;
}

/** The kind of transform a follow reads from its target. */
export type CameraTargetSource = "2d" | "3d";

/** The axes a follow offset is kept in: the world axes, or the heading of the target. */
export type FollowOffsetSpace = "world" | "heading";

/**
 * Options accepted by `setCameraFollow`. An omitted option takes its default: the call replaces
 * the whole follow of the camera.
 */
export interface FollowOpts {
  /** Share of the distance covered per 1/60 s, 0 to 1. Default 0.1. */
  lerp?: number;
  /** Distance kept from the target, in world units. An omitted axis is 0. */
  offset?: Readonly<Partial<Vec3>>;
  /**
   * The transform to read: `"2d"` or `"3d"`. Omitted: 2D for an orthographic camera, 3D for a
   * perspective one.
   */
  source?: CameraTargetSource;
  /**
   * The axes `offset` is kept in. `"world"` (default): fixed. `"heading"`: the offset turns with
   * the yaw of a 3D target (forward is -Z, so `{ z: 6 }` is 6 units behind it) or the `rotation`
   * of a 2D one. The transform `source` picks the formula, not the projection. Pitch, roll and
   * scale never turn it, and a 3D target that faces straight up or down leaves it unturned.
   */
  offsetSpace?: FollowOffsetSpace;
}

/** What `getCameraFollow` returns: the follow a camera reads, with `source` resolved. */
export interface CameraFollowInfo {
  /** The entity the camera follows. */
  targetId: EntityId;
  /** Share of the distance covered per 1/60 s. Stored as a 32-bit float. */
  lerp: number;
  /** Distance kept from the target, in world units. */
  offset: Readonly<Vec3>;
  /**
   * The transform the camera reads: the `source` option, else the one its projection reads. An XR
   * camera reports the rule of its `source` option (2D when omitted) although the frame reads
   * nothing.
   */
  source: CameraTargetSource;
  /** The axes `offset` is kept in. A stored value other than 1 reads as `"world"`. */
  offsetSpace: FollowOffsetSpace;
}

/**
 * Options accepted by `addCameraShake` and `useCamera().shake`. An omitted option keeps the value
 * the camera already stores, or the default of its projection.
 */
export interface ShakeOpts {
  /** Trauma lost per second. Above 0. */
  decay?: number;
  /** Peak offset, 0 or more. Orthographic: screen pixels. Perspective: world units. */
  maxOffset?: number | { x: number; y: number };
  /**
   * Peak turn in radians, 0 to PI. A number sets pitch, yaw and roll. An object sets all three:
   * an omitted axis is 0. An orthographic camera applies only roll.
   */
  maxAngle?: number | { pitch?: number; yaw?: number; roll?: number };
  /**
   * `"real"`: this shake runs on real time on any camera (a UI shake under a pause menu).
   * `"sim"`: it runs on the clock of the camera. Omitted: the stored value (default: the camera's).
   */
  clock?: CameraClock;
}
