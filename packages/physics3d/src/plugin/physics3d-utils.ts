/**
 * @fileoverview Pure utility functions for physics3d plugin.
 * These functions are stateless and can be safely extracted and reused.
 */

import type { Quat, Vec3 } from "@gwenjs/math";
import { resolveMaterial } from "@gwenjs/physics-core";
import { GwenError } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";
import { uncheckedAt } from "@gwenjs/kit";
import type { BodyKind, Physics3DBodyState } from "../types/bodies";
import type { Physics3DColliderOptions } from "../types/colliders";
import { BODY_KIND_CODE } from "../types/bodies";
import { PHYSICS3D_MATERIAL_PRESETS } from "../types/colliders";

/**
 * Construct a fully-initialized Vec3 from a partial override.
 * Defaults to zero vector when no overrides are provided.
 *
 * @param v - Partial vector overrides (optional fields use 0)
 * @returns Fully-initialized Vec3 with x, y, z components
 */
export function vec3(v?: Partial<Vec3>): Vec3 {
  return { x: v?.x ?? 0, y: v?.y ?? 0, z: v?.z ?? 0 };
}

/**
 * Construct a fully-initialized Quat from a partial override.
 * Defaults to identity quaternion (0, 0, 0, 1) when no overrides are provided.
 *
 * @param v - Partial quaternion overrides (optional fields use identity values)
 * @returns Fully-initialized Quat with x, y, z, w components
 */
export function quat(v?: Partial<Quat>): Quat {
  return { x: v?.x ?? 0, y: v?.y ?? 0, z: v?.z ?? 0, w: v?.w ?? 1 };
}

/**
 * Map WASM body kind u8 (0=Fixed, 1=Dynamic, 2=Kinematic) to TypeScript string enum.
 *
 * @param k - WASM body kind byte (0, 1, 2, or invalid)
 * @returns TypeScript body kind string; defaults to 'dynamic' for unknown values
 */
export function kindFromU8(k: number): BodyKind {
  if (k === BODY_KIND_CODE.fixed) return "fixed";
  if (k === BODY_KIND_CODE.kinematic) return "kinematic";
  return "dynamic";
}

/**
 * Map TypeScript body kind string to WASM u8 (0=Fixed, 1=Dynamic, 2=Kinematic).
 *
 * @param k - TypeScript body kind string
 * @returns WASM body kind byte
 */
export function kindToU8(k: BodyKind): number {
  if (k === "fixed") return BODY_KIND_CODE.fixed;
  if (k === "kinematic") return BODY_KIND_CODE.kinematic;
  return BODY_KIND_CODE.dynamic;
}

/**
 * Parse a 13-element Float32Array (physics3d_get_body_state layout) into a Physics3DBodyState.
 * Layout: [px, py, pz, qx, qy, qz, qw, vx, vy, vz, ax, ay, az]
 *
 * @param arr - Float32Array with at least 13 elements
 * @returns Parsed Physics3DBodyState with position, rotation, and velocities
 */
export function parseBodyState(arr: Float32Array): Physics3DBodyState {
  return {
    position: { x: arr[0] ?? 0, y: arr[1] ?? 0, z: arr[2] ?? 0 },
    rotation: { x: arr[3] ?? 0, y: arr[4] ?? 0, z: arr[5] ?? 0, w: arr[6] ?? 1 },
    linearVelocity: { x: arr[7] ?? 0, y: arr[8] ?? 0, z: arr[9] ?? 0 },
    angularVelocity: { x: arr[10] ?? 0, y: arr[11] ?? 0, z: arr[12] ?? 0 },
  };
}

/**
 * Deep-clone a Physics3DBodyState so snapshots are not aliased.
 * Recursively copies all vector and quaternion fields.
 *
 * @param s - Original body state
 * @returns Independent deep copy
 */
export function cloneState(s: Physics3DBodyState): Physics3DBodyState {
  return {
    position: { ...s.position },
    rotation: { ...s.rotation },
    linearVelocity: { ...s.linearVelocity },
    angularVelocity: { ...s.angularVelocity },
  };
}

/**
 * Resolve material preset defaults into explicit collider values.
 * Explicit options always win over the preset. An absent name uses `default`.
 * An unknown or inherited name throws `PHYSICS3D:UNKNOWN_MATERIAL`.
 *
 * @param options - Collider options with optional material name
 * @returns Object with explicit friction, restitution, and density values
 * @throws {GwenError} `PHYSICS3D:UNKNOWN_MATERIAL` when the name is not an own preset key.
 */
export function resolveColliderMaterial(
  options: Pick<Physics3DColliderOptions, "material" | "friction" | "restitution" | "density">,
): {
  friction: number;
  restitution: number;
  density: number;
} {
  const preset = resolveMaterial(options.material, PHYSICS3D_MATERIAL_PRESETS);
  if (preset === undefined) {
    const known = Object.keys(PHYSICS3D_MATERIAL_PRESETS);
    throw new GwenError(
      Physics3DErrorCodes.UNKNOWN_MATERIAL,
      `Unknown material "${options.material ?? ""}". Known materials: [${known.join(", ")}].`,
      {
        composable: "Physics3DPlugin",
        hint: __GWEN_DEV__ ? `Use ${known.join(", ")}.` : undefined,
      },
    );
  }

  return {
    friction: options.friction ?? preset.friction,
    restitution: options.restitution ?? preset.restitution,
    density: options.density ?? preset.density,
  };
}

/**
 * Compute local AABB (min/max) for a single collider given its body's position.
 * Collider offsets are applied before expanding by the shape half-extents.
 *
 * @param pos - Body world-space position
 * @param col - Collider options with shape and offsets
 * @returns LocalAABB with minX, maxX, minY, maxY, minZ, maxZ
 */
export interface LocalAABB {
  /** Minimum X extent */
  minX: number;
  /** Maximum X extent */
  maxX: number;
  /** Minimum Y extent */
  minY: number;
  /** Maximum Y extent */
  maxY: number;
  /** Minimum Z extent */
  minZ: number;
  /** Maximum Z extent */
  maxZ: number;
}

/**
 * Compute a world-space AABB for a single collider given its body's position.
 * Uses shape-specific half-extent calculations.
 *
 * @param pos - Body world position
 * @param col - Collider with shape type and offsets
 * @returns World-space AABB bounds
 */
export function computeColliderAABB(pos: Vec3, col: Physics3DColliderOptions): LocalAABB {
  const cx = pos.x + (col.offsetX ?? 0);
  const cy = pos.y + (col.offsetY ?? 0);
  const cz = pos.z + (col.offsetZ ?? 0);
  const shape = col.shape;

  let hx: number;
  let hy: number;
  let hz: number;

  if (shape.type === "box") {
    hx = shape.halfX;
    hy = shape.halfY;
    hz = shape.halfZ;
  } else if (shape.type === "sphere") {
    hx = shape.radius;
    hy = shape.radius;
    hz = shape.radius;
  } else if (shape.type === "capsule") {
    // capsule: radius in X/Z, radius + halfHeight in Y
    hx = shape.radius;
    hy = shape.radius + shape.halfHeight;
    hz = shape.radius;
  } else if (shape.type === "mesh" || shape.type === "convex") {
    // Compute a tight AABB from the vertex array for accurate local-mode collision.
    // The vertices Float32Array contains interleaved (x, y, z) triples.
    const verts = shape.vertices;
    if (verts.length >= 3) {
      let minX = uncheckedAt(verts, 0);
      let maxX = uncheckedAt(verts, 0);
      let minY = uncheckedAt(verts, 1);
      let maxY = uncheckedAt(verts, 1);
      let minZ = uncheckedAt(verts, 2);
      let maxZ = uncheckedAt(verts, 2);
      for (let i = 3; i < verts.length; i += 3) {
        const vx = uncheckedAt(verts, i);
        const vy = uncheckedAt(verts, i + 1);
        const vz = uncheckedAt(verts, i + 2);
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
        if (vz < minZ) minZ = vz;
        if (vz > maxZ) maxZ = vz;
      }
      // Half-extents from the vertex bounds
      hx = (maxX - minX) / 2;
      hy = (maxY - minY) / 2;
      hz = (maxZ - minZ) / 2;
      // Offset centre by the mesh's own geometric centre
      const meshCx = cx + (minX + maxX) / 2;
      const meshCy = cy + (minY + maxY) / 2;
      const meshCz = cz + (minZ + maxZ) / 2;
      return {
        minX: meshCx - hx,
        maxX: meshCx + hx,
        minY: meshCy - hy,
        maxY: meshCy + hy,
        minZ: meshCz - hz,
        maxZ: meshCz + hz,
      };
    }
    // Fallback if no vertices: unit AABB
    hx = 0.5;
    hy = 0.5;
    hz = 0.5;
  } else {
    // heightfield and other shapes: conservative unit AABB
    hx = 0.5;
    hy = 0.5;
    hz = 0.5;
  }

  return {
    minX: cx - hx,
    maxX: cx + hx,
    minY: cy - hy,
    maxY: cy + hy,
    minZ: cz - hz,
    maxZ: cz + hz,
  };
}

/**
 * Check if two AABBs overlap on all three axes (inclusive comparison).
 * Uses separating axis theorem: AABBs overlap iff they overlap on X, Y, and Z axes.
 *
 * @param a - First AABB
 * @param b - Second AABB
 * @returns true if AABBs overlap in 3D space
 */
export function aabbOverlap(a: LocalAABB, b: LocalAABB): boolean {
  return (
    a.minX <= b.maxX &&
    a.maxX >= b.minX &&
    a.minY <= b.maxY &&
    a.maxY >= b.minY &&
    a.minZ <= b.maxZ &&
    a.maxZ >= b.minZ
  );
}
