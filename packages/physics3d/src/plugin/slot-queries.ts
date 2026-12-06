/**
 * @fileoverview Per-step evaluation of the raycast slots.
 *
 * `useRaycast` registers a slot. After each physics step the plugin runs the same WASM query as
 * `castRay` and writes the answer into the slot's own result object, so the handle that reads
 * it allocates nothing.
 */

import type { Vec3 } from "@gwenjs/math";
import type { RaycastSlotResult } from "../types";
import type { PluginContext } from "./plugin-context";
import { callCastRay, NO_ENTITY, writeRayHit } from "./spatial-calls";

const ALL_BITS = 0xffffffff;
const DEFAULT_MAX_DIST = 100;

function zero(v: Vec3): void {
  v.x = 0;
  v.y = 0;
  v.z = 0;
}

/** The state a handle reads before a hit and after its slot is gone. */
export function clearRaycastResult(result: RaycastSlotResult): void {
  result.hit = false;
  result.entity = NO_ENTITY;
  result.distance = 0;
  zero(result.normal);
  zero(result.point);
}

/**
 * Run every registered slot and write its result. Called after each physics step.
 *
 * A local-simulation engine has no spatial query: its slots keep their reset state. A rejected
 * export throws out of the step, as a rejected `physics3d_step` does.
 */
export function evaluateQuerySlots(ctx: PluginContext): void {
  if (ctx.backendMode !== "wasm") return;
  for (const { opts, result } of ctx.raycastSlots.values()) {
    const raw = callCastRay(
      ctx,
      opts.origin?.() ?? ctx.ZERO_VEC3,
      opts.direction,
      opts.maxDist ?? DEFAULT_MAX_DIST,
      opts.layer ?? ALL_BITS,
      opts.mask ?? ALL_BITS,
      opts.solid ?? true,
    );
    if (writeRayHit(ctx, raw, result)) result.hit = true;
    else clearRaycastResult(result);
  }
}

/** Reset every handle and forget every slot. Called at teardown. */
export function resetQuerySlots(ctx: PluginContext): void {
  for (const { result } of ctx.raycastSlots.values()) clearRaycastResult(result);
  ctx.raycastSlots.clear();
}
