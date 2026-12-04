// packages/camera-core/src/follow.ts
/**
 * @file The follow defaults, the validation of `setCameraFollow` options and the one rule that
 * says which transform a follow reads.
 *
 * `CameraSystem`, `setCameraFollow` and `getCameraFollow` all call `readsTransform3D`, so they
 * cannot disagree. Not exported from the package entry.
 */

import { CameraInvalidFollowOptionsError } from "./errors.js";
import type { CameraTargetSource, FollowOffsetSpace, FollowOpts } from "./types.js";

/**
 * Starting fields of a `FollowTarget`. `lerp` is the share of the distance covered per 1/60 s.
 * `source` 0 reads the transform of the camera projection. `offsetSpace` 0 is the world.
 */
export const FOLLOW_DEFAULTS = {
  lerp: 0.1,
  offsetX: 0,
  offsetY: 0,
  offsetZ: 0,
  source: 0,
  offsetSpace: 0,
} as const;

/**
 * Every `FollowTarget` field a call sets, except the target. `source`: 0 projection, 1 2D, 2 3D.
 * `offsetSpace`: 0 world, 1 heading.
 */
export interface FollowFields {
  lerp: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  source: 0 | 1 | 2;
  offsetSpace: 0 | 1;
}

/** Both lanes of the empty entity reference: a `FollowTarget` added without `entityId`. */
export const EMPTY_REFERENCE = 4294967295;

const FINITE = "a finite number";

function offsetAxis(field: string, value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value)) throw new CameraInvalidFollowOptionsError(field, value, FINITE);
  return value;
}

/**
 * Validate the options of `setCameraFollow` and return every field it writes: an omitted option
 * takes its default. Writes nothing. Order of checks: `lerp`, `offset.x`, `offset.y`, `offset.z`,
 * `source`, `offsetSpace`; the first failure throws `CameraInvalidFollowOptionsError`.
 */
export function parseFollowOptions(opts: FollowOpts | undefined): FollowFields {
  const lerp = opts?.lerp ?? FOLLOW_DEFAULTS.lerp;
  if (!(lerp >= 0 && lerp <= 1)) {
    throw new CameraInvalidFollowOptionsError("lerp", lerp, "a number from 0 to 1");
  }
  const offsetX = offsetAxis("offset.x", opts?.offset?.x, FOLLOW_DEFAULTS.offsetX);
  const offsetY = offsetAxis("offset.y", opts?.offset?.y, FOLLOW_DEFAULTS.offsetY);
  const offsetZ = offsetAxis("offset.z", opts?.offset?.z, FOLLOW_DEFAULTS.offsetZ);
  const source = opts?.source;
  if (source !== undefined && source !== "2d" && source !== "3d") {
    throw new CameraInvalidFollowOptionsError("source", source, '"2d" or "3d"');
  }
  const space = opts?.offsetSpace;
  if (space !== undefined && space !== "world" && space !== "heading") {
    throw new CameraInvalidFollowOptionsError("offsetSpace", space, '"world" or "heading"');
  }
  return {
    lerp,
    offsetX,
    offsetY,
    offsetZ,
    source: source === undefined ? FOLLOW_DEFAULTS.source : source === "2d" ? 1 : 2,
    offsetSpace: space === "heading" ? 1 : FOLLOW_DEFAULTS.offsetSpace,
  };
}

/** The name of a stored `offsetSpace`: 1 is `"heading"`, any other value is `"world"`. */
export function offsetSpaceName(stored: number): FollowOffsetSpace {
  return stored === 1 ? "heading" : "world";
}

/**
 * True when a follow with this stored `source` (0 projection, 1 2D, 2 3D) on a camera with this
 * `projectionType` (0 orthographic, 1 perspective) reads the 3D transform of its target.
 */
export function readsTransform3D(source: number, projectionType: number): boolean {
  return source === 2 || (source !== 1 && projectionType === 1);
}

/** The kind of transform that `readsTransform3D` picks, as a name. */
export function sourceName(source: number, projectionType: number): CameraTargetSource {
  return readsTransform3D(source, projectionType) ? "3d" : "2d";
}
