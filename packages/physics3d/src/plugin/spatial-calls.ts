/**
 * @fileoverview The WASM calls behind the spatial queries, shared by the one-shot queries of
 * `spatial-queries.ts` and by the per-step slots of `slot-queries.ts`.
 *
 * A reader writes into the object it is given. A slot passes its own result, so a step
 * allocates no result object.
 */

import type { Vec3 } from "@gwenjs/math";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import type { RayHit } from "../types";
import { entityIndexToId } from "./plugin-helpers";
import type { PluginContext } from "./plugin-context";
import { mapPhysics3DError } from "./wasm-errors";
import { liveWasmBridge, uncheckedAt } from "../internal/unchecked";

/** The id a handle reads when it holds no hit. */
export const NO_ENTITY: EntityId = createEntityId(0, 0);

/** Values of a `physics3d_cast_ray` hit row. */
const RAY_ROW = 9;

/** Run `physics3d_cast_ray`. A miss is `[0]`. A missing world or a Rapier trap throws. */
export function callCastRay(
  ctx: PluginContext,
  origin: Vec3,
  direction: Vec3,
  maxDist: number,
  layer: number,
  mask: number,
  solid: boolean,
): Float32Array {
  try {
    return liveWasmBridge(ctx.wasmBridge).physics3d_cast_ray(
      origin.x,
      origin.y,
      origin.z,
      direction.x,
      direction.y,
      direction.z,
      maxDist,
      layer,
      mask,
      solid,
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

function copyVec3(raw: Float32Array, at: number, out: Vec3): void {
  out.x = uncheckedAt(raw, at);
  out.y = uncheckedAt(raw, at + 1);
  out.z = uncheckedAt(raw, at + 2);
}
