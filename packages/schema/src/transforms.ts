/**
 * @file 2D and 3D transform reader contracts.
 *
 * Types, plus the service keys. The core engine provides both readers.
 * This module has no `@gwenjs/*` dependency.
 *
 * @module
 */

import type { EntityId } from "./entity.js";

/** Service key of the 2D transform reader. Engine-owned: provided by every core engine. */
export const TRANSFORM_2D_SERVICE = "transform:2d" as const;

/**
 * Caller-owned. `read` writes every field and allocates nothing.
 * `x` and `y` are world units: in 2D, one world unit is one CSS pixel at camera zoom 1.
 * `rotation` is in radians.
 */
export interface TransformSample2D {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

declare const transformRef2D: unique symbol;

/** Opaque. Obtained once from `track`, reused every frame. Never a slot index. */
export interface TransformRef2D {
  readonly [transformRef2D]: true;
}

export interface TransformReader2D {
  /**
   * Resolve `entity` once. Call it at spawn or follow time, never per frame.
   * Throws GwenError CORE:TRANSFORM_REF_INVALID (reason "dead-entity" | "engine-stopped").
   * Throws CORE:INVALID_ENTITY_ID for a non-bigint id (existing rule, entity.ts:61-62).
   */
  track(entity: EntityId): TransformRef2D;

  /** Idempotent. A released ref reads false. */
  release(ref: TransformRef2D): void;

  /**
   * Write the render pose of `ref` into `out`. Returns false (out untouched) when the ref is
   * released, its entity is destroyed, the entity has no transform, the history is not committed
   * yet, or the engine has stopped. A new entity reads its own pose or false, never the pose
   * of a destroyed one. Created under a hold, it reads its pose from the next picture, and
   * keeps it until the hold ends.
   * Throws CORE:TRANSFORM_REF_INVALID reason "foreign-engine" for a ref from another engine.
   * 0 allocations, 0 WASM calls.
   */
  read(ref: TransformRef2D, out: TransformSample2D): boolean;

  /**
   * True when `entity` is alive and has a 2D transform node now. It answers at once: it does not
   * wait for the history commit that `read` needs, and it starts no commit. It ignores dormancy,
   * like `read`. False for a destroyed or stale id, an id past the entity capacity, and after the
   * engine stopped. Throws CORE:INVALID_ENTITY_ID for a non-bigint id.
   */
  has(entity: EntityId): boolean;
}

/** Service key of the 3D transform reader. Engine-owned: provided by every core engine. */
export const TRANSFORM_3D_SERVICE = "transform:3d" as const;

/**
 * Caller-owned. `read` writes every field and allocates nothing.
 * `x`, `y` and `z` are world units: in 3D, one world unit is one metre.
 */
export interface TransformSample3D {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

declare const transformRef3D: unique symbol;

/** Opaque. Obtained once from `track`, reused every frame. Never a slot index. */
export interface TransformRef3D {
  readonly [transformRef3D]: true;
}

export interface TransformReader3D {
  /**
   * Resolve `entity` once. Call it at spawn or follow time, never per frame.
   * Throws GwenError CORE:TRANSFORM_REF_INVALID (reason "dead-entity" | "engine-stopped").
   * Throws CORE:INVALID_ENTITY_ID for a non-bigint id (existing rule, entity.ts:65-67).
   */
  track(entity: EntityId): TransformRef3D;

  /** Idempotent. A released ref reads false. */
  release(ref: TransformRef3D): void;

  /**
   * Write the render pose of `ref` into `out`. Returns false (out untouched) when the ref is
   * released, its entity is destroyed, the entity has no 3D node, the history is not committed
   * yet, or the engine has stopped. A new entity reads its own pose or false, never the pose
   * of a destroyed one. Created under a hold, it reads its pose from the next picture, and
   * keeps it until the hold ends.
   * Throws CORE:TRANSFORM_REF_INVALID reason "foreign-engine" for a ref from another engine
   * or from another reader.
   * 0 allocations, 0 WASM calls.
   */
  read(ref: TransformRef3D, out: TransformSample3D): boolean;

  /**
   * True when `entity` is alive and has a 3D transform node now. It answers at once: it does not
   * wait for the 3D history commit that `read` needs, and it starts no commit. It ignores
   * dormancy, like `read`. False for a destroyed or stale id, an id past the entity capacity, and
   * after the engine stopped. Throws CORE:INVALID_ENTITY_ID for a non-bigint id.
   */
  has(entity: EntityId): boolean;
}
