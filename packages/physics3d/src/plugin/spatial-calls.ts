/**
 * @fileoverview The WASM calls behind the spatial queries, shared by the one-shot queries of
 * `spatial-queries.ts` and by the per-step slots of `slot-queries.ts`.
 *
 * A reader writes into the object it is given. A slot passes its own result, so a step
 * allocates no result object.
 */

import type { Quat, Vec3 } from "@gwenjs/math";
import { createEntityId, entityIndex, type EntityId } from "@gwenjs/schema";
import { LAYER_ALL, ownsBody } from "@gwenjs/physics-core";
import type { GroupSelector } from "@gwenjs/physics-core";
import { resolveLayerBits } from "../config";
import type { RayHit, ShapeHit } from "../types/joints";
import { entityIndexToId } from "./plugin-helpers";
import type { PluginContext } from "./plugin-context";
import { openOverlapScratch } from "./overlap-scratch";
import { mapPhysics3DError } from "./wasm-errors";
import { uncheckedAt } from "@gwenjs/kit";
import { liveWasmBridge } from "../internal/unchecked";

/** The id a handle reads when it holds no hit. */
export const NO_ENTITY: EntityId = createEntityId(0, 0);

/** `[shapeType, p0, p1, p2]`, the output of `encodeShape`. */
export type EncodedShape = readonly [number, number, number, number];

/** Values of a `physics3d_cast_ray` hit row, and of a `physics3d_cast_shape` hit row. */
const RAY_ROW = 9;
const SHAPE_ROW = 15;

/** The `ignore` slot that skips no body. */
const IGNORE_NONE = 0xffffffff;

/** The body slot of `ignore`. A dead entity, or one with no body, skips nothing. */
function ignoredSlot(ctx: PluginContext, ignore: EntityId | undefined): number {
  return ignore !== undefined && ownsBody(ctx, ignore) ? entityIndex(ignore) : IGNORE_NONE;
}

/** The mask bits of `groups`, `undefined` without it. An unknown name throws. */
export function groupBits(
  ctx: PluginContext,
  groups: GroupSelector | undefined,
): number | undefined {
  return groups === undefined ? undefined : resolveLayerBits(groups, ctx.layerRegistry, "groups");
}

/** Run `physics3d_cast_ray`. A miss is `[0]`. A missing world or a Rapier trap throws. */
export function callCastRay(
  ctx: PluginContext,
  origin: Vec3,
  direction: Vec3,
  maxDist: number,
  groups: number | undefined,
  solid: boolean,
  ignore: EntityId | undefined,
): Float32Array {
  const skipped = ignoredSlot(ctx, ignore);
  try {
    return liveWasmBridge(ctx.wasmBridge).physics3d_cast_ray(
      origin.x,
      origin.y,
      origin.z,
      direction.x,
      direction.y,
      direction.z,
      maxDist,
      LAYER_ALL,
      groups ?? LAYER_ALL,
      solid,
      skipped,
    );
  } catch (err: unknown) {
    throw mapPhysics3DError(ctx, err, "physics3d_cast_ray");
  }
}

/** True when a `physics3d_cast_ray` answer is a hit. A miss is `[0]`. Lets `castRay` skip the result object. */
export function isRayHit(raw: Float32Array): boolean {
  return raw.length >= RAY_ROW && raw[0] !== 0;
}

/**
 * Copy a ray row into `out`.
 *
 * @returns `false`, with `out` untouched, when the row is a miss or its entity is not owned.
 */
export function writeRayHit(ctx: PluginContext, raw: Float32Array, out: RayHit): boolean {
  if (!isRayHit(raw)) return false;
  const entity = entityIndexToId(ctx, uncheckedAt(raw, 1));
  if (entity === undefined) return false;
  out.entity = entity;
  out.distance = uncheckedAt(raw, 2);
  copyVec3(raw, 3, out.normal);
  copyVec3(raw, 6, out.point);
  return true;
}

/** Run `physics3d_cast_shape`. A miss is `[0]`. A missing world or a Rapier trap throws. */
export function callCastShape(
  ctx: PluginContext,
  pos: Vec3,
  rot: Quat,
  direction: Vec3,
  shape: EncodedShape,
  maxDist: number,
  groups: number | undefined,
  ignore: EntityId | undefined,
): Float32Array {
  const skipped = ignoredSlot(ctx, ignore);
  try {
    return liveWasmBridge(ctx.wasmBridge).physics3d_cast_shape(
      pos.x,
      pos.y,
      pos.z,
      rot.x,
      rot.y,
      rot.z,
      rot.w,
      direction.x,
      direction.y,
      direction.z,
      shape[0],
      shape[1],
      shape[2],
      shape[3],
      maxDist,
      LAYER_ALL,
      groups ?? LAYER_ALL,
      skipped,
    );
  } catch (err: unknown) {
    throw mapPhysics3DError(ctx, err, "physics3d_cast_shape");
  }
}

/** True when a `physics3d_cast_shape` answer is a hit. A miss is `[0]`. */
export function isShapeHit(raw: Float32Array): boolean {
  return raw.length >= SHAPE_ROW && raw[0] !== 0;
}

/**
 * Copy a shape-cast row into `out`.
 *
 * @returns `false`, with `out` untouched, when the row is a miss or its entity is not owned.
 */
export function writeShapeHit(ctx: PluginContext, raw: Float32Array, out: ShapeHit): boolean {
  if (!isShapeHit(raw)) return false;
  const entity = entityIndexToId(ctx, uncheckedAt(raw, 1));
  if (entity === undefined) return false;
  out.entity = entity;
  out.distance = uncheckedAt(raw, 2);
  copyVec3(raw, 3, out.normal);
  copyVec3(raw, 6, out.point);
  copyVec3(raw, 9, out.witnessA);
  copyVec3(raw, 12, out.witnessB);
  return true;
}

/**
 * Run `physics3d_overlap_shape` and replace the content of `out` with the owned entities found.
 * The export writes into the plugin's overlap scratch; `out` is reused, never reallocated.
 */
export function overlapInto(
  ctx: PluginContext,
  pos: Vec3,
  rot: Quat,
  shape: EncodedShape,
  groups: number | undefined,
  maxResults: number,
  ignore: EntityId | undefined,
  out: EntityId[],
): void {
  const skipped = ignoredSlot(ctx, ignore);
  const scratch = openOverlapScratch(ctx);
  let count: number;
  try {
    count = liveWasmBridge(ctx.wasmBridge).physics3d_overlap_shape(
      pos.x,
      pos.y,
      pos.z,
      rot.x,
      rot.y,
      rot.z,
      rot.w,
      shape[0],
      shape[1],
      shape[2],
      shape[3],
      LAYER_ALL,
      groups ?? LAYER_ALL,
      ctx.overlapScratchPtr,
      maxResults,
      skipped,
    );
  } catch (err: unknown) {
    throw mapPhysics3DError(ctx, err, "physics3d_overlap_shape");
  }
  const view = scratch.array;
  let n = 0;
  for (let i = 0; i < count; i++) {
    const id = entityIndexToId(ctx, uncheckedAt(view, i));
    if (id !== undefined) out[n++] = id;
  }
  out.length = n;
}

function copyVec3(raw: Float32Array, at: number, out: Vec3): void {
  out.x = uncheckedAt(raw, at);
  out.y = uncheckedAt(raw, at + 1);
  out.z = uncheckedAt(raw, at + 2);
}
