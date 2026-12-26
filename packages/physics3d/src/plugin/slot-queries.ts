/**
 * @fileoverview Per-step evaluation of the raycast, shape-cast and overlap slots.
 *
 * `useRaycast`, `useShapeCast` and `useOverlap` register a slot. After each physics step the
 * plugin runs the same WASM query as `castRay`, `castShape` and `overlapShape` and writes the
 * answer into the slot's own result object, so the handle that reads it never allocates.
 */

import { CoreErrorCodes } from "#gwen/core";
import type { Quat, Vec3 } from "@gwenjs/math";
import { GwenError } from "@gwenjs/schema";
import type { OverlapSlotResult, RaycastSlotResult, ShapeCastSlotResult } from "../types/joints";
import type { PluginContext } from "./plugin-context";
import {
  callCastRay,
  callCastShape,
  NO_ENTITY,
  overlapInto,
  writeRayHit,
  writeShapeHit,
} from "./spatial-calls";

const ALL_BITS = 0xffffffff;
const DEFAULT_MAX_DIST = 100;
const IDENTITY: Quat = { x: 0, y: 0, z: 0, w: 1 };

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

/** Same for a shape-cast slot. */
export function clearShapeCastResult(result: ShapeCastSlotResult): void {
  result.hit = false;
  result.entity = NO_ENTITY;
  result.distance = 0;
  zero(result.normal);
  zero(result.point);
  zero(result.witnessA);
  zero(result.witnessB);
}

/** Same for an overlap slot. The `entities` array keeps its identity. */
export function clearOverlapResult(result: OverlapSlotResult): void {
  result.count = 0;
  result.entities.length = 0;
}

/** The slots run in a frame hook: an error goes to the engine, and the other slots run. */
function report(ctx: PluginContext, error: unknown): void {
  ctx.serviceEngine.errors.emit({
    level: "error",
    code: error instanceof GwenError ? error.code : CoreErrorCodes.PLUGIN_RUNTIME_ERROR,
    message: error instanceof Error ? error.message : String(error),
    source: "@gwenjs/physics3d",
    error,
  });
}

/**
 * Run every registered slot and write its result. Called after each physics step.
 *
 * A local-simulation engine has no spatial query: its slots keep their reset state. A slot whose
 * query or callback throws is a miss for this step, and its error goes to `engine.errors`.
 */
export function evaluateQuerySlots(ctx: PluginContext): void {
  if (ctx.backendMode !== "wasm") return;
  for (const { opts, result, groups } of ctx.raycastSlots.values()) {
    try {
      const raw = callCastRay(
        ctx,
        opts.origin?.() ?? ctx.ZERO_VEC3,
        opts.direction,
        opts.maxDist ?? DEFAULT_MAX_DIST,
        opts.layer ?? ALL_BITS,
        groups ?? opts.mask ?? ALL_BITS,
        opts.solid ?? true,
        opts.ignore,
      );
      if (writeRayHit(ctx, raw, result)) result.hit = true;
      else clearRaycastResult(result);
    } catch (error) {
      clearRaycastResult(result);
      report(ctx, error);
    }
  }
  for (const { opts, result, shape, groups } of ctx.shapeCastSlots.values()) {
    try {
      const raw = callCastShape(
        ctx,
        opts.origin?.() ?? ctx.ZERO_VEC3,
        opts.rotation?.() ?? IDENTITY,
        opts.direction,
        shape,
        opts.maxDist ?? DEFAULT_MAX_DIST,
        opts.layer ?? ALL_BITS,
        groups ?? opts.mask ?? ALL_BITS,
        opts.ignore,
      );
      if (writeShapeHit(ctx, raw, result)) result.hit = true;
      else clearShapeCastResult(result);
    } catch (error) {
      clearShapeCastResult(result);
      report(ctx, error);
    }
  }
  for (const { opts, result, shape, groups } of ctx.overlapSlots.values()) {
    try {
      overlapInto(
        ctx,
        opts.origin(),
        opts.rotation?.() ?? IDENTITY,
        shape,
        opts.layer ?? ALL_BITS,
        groups ?? opts.mask ?? ALL_BITS,
        Math.min(
          opts.maxResults ?? ctx.MAX_COMPOSABLE_OVERLAP_RESULTS,
          ctx.MAX_COMPOSABLE_OVERLAP_RESULTS,
        ),
        opts.ignore,
        result.entities,
      );
      result.count = result.entities.length;
    } catch (error) {
      clearOverlapResult(result);
      report(ctx, error);
    }
  }
}

/** Reset every handle and forget every slot. Called at teardown. */
export function resetQuerySlots(ctx: PluginContext): void {
  for (const { result } of ctx.raycastSlots.values()) clearRaycastResult(result);
  for (const { result } of ctx.shapeCastSlots.values()) clearShapeCastResult(result);
  for (const { result } of ctx.overlapSlots.values()) clearOverlapResult(result);
  ctx.raycastSlots.clear();
  ctx.shapeCastSlots.clear();
  ctx.overlapSlots.clear();
}
