/**
 * @fileoverview Spatial queries: raycast, shape-cast, overlap, point projection.
 *
 * Includes both imperative one-shot queries and persistent slot registration.
 */

import type { Quat, Vec3 } from "@gwenjs/math";
import type { EntityId } from "@gwenjs/schema";
import { EVERY_BIT, type GroupSelector } from "@gwenjs/physics-core";
import type { Physics3DColliderShape } from "../types/colliders";
import type {
  RayHit,
  ShapeHit,
  PointProjection,
  RaycastOpts,
  RaycastHandle,
  RaycastSlotResult,
  ShapeCastOpts,
  ShapeCastHandle,
  ShapeCastSlotResult,
  OverlapOpts,
  OverlapHandle,
  OverlapSlotResult,
} from "../types/joints";
import type { Physics3DAPI } from "../types/api";
import { entityIndexToId, encodeShape } from "./plugin-helpers";
import type { PluginContext } from "./plugin-context";
import { callPhysics3DExport } from "./wasm-errors";
import {
  callCastRay,
  callCastShape,
  groupBits,
  isRayHit,
  isShapeHit,
  NO_ENTITY,
  overlapInto,
  writeRayHit,
  writeShapeHit,
} from "./spatial-calls";
import { clearOverlapResult, clearRaycastResult, clearShapeCastResult } from "./slot-queries";
import { uncheckedAt } from "@gwenjs/kit";
import { liveWasmBridge } from "../internal/unchecked";

/**
 * The options of a query called with none. One object for all the calls: a `{}` default is made at
 * each call that V8 does not inline into its caller.
 */
const NO_OPTIONS = {};

export function createSpatialQueryMethods(
  ctx: PluginContext,
): Pick<
  Physics3DAPI,
  | "castRay"
  | "castShape"
  | "overlapShape"
  | "projectPoint"
  | "registerRaycastSlot"
  | "unregisterRaycastSlot"
  | "registerShapeCastSlot"
  | "unregisterShapeCastSlot"
  | "registerOverlapSlot"
  | "unregisterOverlapSlot"
> {
  return {
    // ─── Imperative queries ──────────────────────────────────────────────────

    castRay(
      origin: Vec3,
      direction: Vec3,
      maxDist: number,
      opts: {
        solid?: boolean;
        groups?: GroupSelector | undefined;
        ignore?: EntityId | undefined;
      } = NO_OPTIONS,
    ): RayHit | null {
      if (ctx.backendMode === "wasm") {
        const { solid = true, groups, ignore } = opts;
        // A refused query takes no bit. No closure: a query allocates none.
        const taken = ctx.layerRegistry.taken;
        let raw: Float32Array;
        try {
          const seen = groupBits(ctx, groups);
          raw = callCastRay(ctx, origin, direction, maxDist, seen, solid, ignore);
        } catch (error) {
          ctx.layerRegistry.freeAfter(taken);
          throw error;
        }
        if (!isRayHit(raw)) return null;
        const hit: RayHit = {
          entity: NO_ENTITY,
          distance: 0,
          normal: { x: 0, y: 0, z: 0 },
          point: { x: 0, y: 0, z: 0 },
        };
        return writeRayHit(ctx, raw, hit) ? hit : null;
      }
      if (__GWEN_DEV__) {
        ctx.log.warn("castRay() not available in local mode");
      }
      return null;
    },

    castShape(
      pos: Vec3,
      rot: Quat,
      dir: Vec3,
      shape: Physics3DColliderShape,
      maxDist: number,
      opts: {
        groups?: GroupSelector | undefined;
        ignore?: EntityId | undefined;
      } = NO_OPTIONS,
    ): ShapeHit | null {
      if (ctx.backendMode === "wasm") {
        const { groups, ignore } = opts;
        const taken = ctx.layerRegistry.taken;
        let raw: Float32Array;
        try {
          const seen = groupBits(ctx, groups);
          raw = callCastShape(ctx, pos, rot, dir, encodeShape(shape), maxDist, seen, ignore);
        } catch (error) {
          ctx.layerRegistry.freeAfter(taken);
          throw error;
        }
        if (!isShapeHit(raw)) return null;
        const hit: ShapeHit = {
          entity: NO_ENTITY,
          distance: 0,
          normal: { x: 0, y: 0, z: 0 },
          point: { x: 0, y: 0, z: 0 },
          witnessA: { x: 0, y: 0, z: 0 },
          witnessB: { x: 0, y: 0, z: 0 },
        };
        return writeShapeHit(ctx, raw, hit) ? hit : null;
      }
      if (__GWEN_DEV__) {
        ctx.log.warn("castShape() not available in local mode");
      }
      return null;
    },

    overlapShape(
      pos: Vec3,
      rot: Quat,
      shape: Physics3DColliderShape,
      opts: {
        maxResults?: number;
        groups?: GroupSelector | undefined;
        ignore?: EntityId | undefined;
      } = NO_OPTIONS,
    ): EntityId[] {
      if (ctx.backendMode === "wasm") {
        const { maxResults = ctx.MAX_COMPOSABLE_OVERLAP_RESULTS, groups, ignore } = opts;
        const safeMax = Math.min(maxResults, ctx.MAX_COMPOSABLE_OVERLAP_RESULTS);
        const entities: EntityId[] = [];
        const taken = ctx.layerRegistry.taken;
        try {
          const seen = groupBits(ctx, groups);
          overlapInto(ctx, pos, rot, encodeShape(shape), seen, safeMax, ignore, entities);
        } catch (error) {
          ctx.layerRegistry.freeAfter(taken);
          throw error;
        }
        return entities;
      }
      if (__GWEN_DEV__) {
        ctx.log.warn("overlapShape() not available in local mode");
      }
      return [];
    },

    projectPoint(
      point: Vec3,
      opts: {
        solid?: boolean;
        groups?: GroupSelector | undefined;
      } = NO_OPTIONS,
    ): PointProjection | null {
      if (ctx.backendMode === "wasm") {
        const { solid = true, groups } = opts;
        const taken = ctx.layerRegistry.taken;
        let result: Float32Array;
        try {
          const seen = groupBits(ctx, groups) ?? EVERY_BIT;
          result = callPhysics3DExport(ctx, "physics3d_project_point", () =>
            liveWasmBridge(ctx.wasmBridge).physics3d_project_point(
              point.x,
              point.y,
              point.z,
              EVERY_BIT,
              seen,
              solid,
            ),
          );
        } catch (error) {
          ctx.layerRegistry.freeAfter(taken);
          throw error;
        }
        if (result.length < 6 || result[0] === 0) return null;
        const entityIndex = uncheckedAt(result, 1);
        const entity = entityIndexToId(ctx, entityIndex);
        if (entity === undefined) return null;
        return {
          entity,
          point: {
            x: uncheckedAt(result, 2),
            y: uncheckedAt(result, 3),
            z: uncheckedAt(result, 4),
          },
          isInside: result[5] !== 0,
        };
      }
      if (__GWEN_DEV__) {
        ctx.log.warn("projectPoint() not available in local mode");
      }
      return null;
    },

    // ─── Slot registration ───────────────────────────────────────────────────

    registerRaycastSlot(opts: RaycastOpts): RaycastHandle {
      const groups = groupBits(ctx, opts.groups);
      const id = ctx.nextRaycastSlotId++;
      if (ctx.raycastSlots.size >= ctx.MAX_RAYCAST_SLOTS) {
        ctx.log.warn(`Maximum raycast slot count (${ctx.MAX_RAYCAST_SLOTS}) reached`);
      }
      const result: RaycastSlotResult = {
        hit: false,
        entity: NO_ENTITY,
        distance: 0,
        normal: { x: 0, y: 0, z: 0 },
        point: { x: 0, y: 0, z: 0 },
      };
      const handle: RaycastHandle = {
        get hit() {
          return result.hit;
        },
        get entity() {
          return result.entity;
        },
        get distance() {
          return result.distance;
        },
        get normal() {
          return result.normal;
        },
        get point() {
          return result.point;
        },
        _id: id,
      };
      ctx.raycastSlots.set(id, { opts, result, groups });
      return handle;
    },

    unregisterRaycastSlot(handle: RaycastHandle): void {
      const slot = ctx.raycastSlots.get(handle._id);
      if (slot === undefined) return;
      clearRaycastResult(slot.result);
      ctx.raycastSlots.delete(handle._id);
    },

    registerShapeCastSlot(opts: ShapeCastOpts): ShapeCastHandle {
      // The shape first: a refused registration takes no bit.
      const shape = encodeShape(opts.shape);
      const groups = groupBits(ctx, opts.groups);
      const id = ctx.nextShapeCastSlotId++;
      if (ctx.shapeCastSlots.size >= ctx.MAX_SHAPECAST_SLOTS) {
        ctx.log.warn(`Maximum shape cast slot count (${ctx.MAX_SHAPECAST_SLOTS}) reached`);
      }
      const result: ShapeCastSlotResult = {
        hit: false,
        entity: NO_ENTITY,
        distance: 0,
        normal: { x: 0, y: 0, z: 0 },
        point: { x: 0, y: 0, z: 0 },
        witnessA: { x: 0, y: 0, z: 0 },
        witnessB: { x: 0, y: 0, z: 0 },
      };
      const handle: ShapeCastHandle = {
        get hit() {
          return result.hit;
        },
        get entity() {
          return result.entity;
        },
        get distance() {
          return result.distance;
        },
        get normal() {
          return result.normal;
        },
        get point() {
          return result.point;
        },
        get witnessA() {
          return result.witnessA;
        },
        get witnessB() {
          return result.witnessB;
        },
        _id: id,
      };
      ctx.shapeCastSlots.set(id, { opts, result, shape, groups });
      return handle;
    },

    unregisterShapeCastSlot(handle: ShapeCastHandle): void {
      const slot = ctx.shapeCastSlots.get(handle._id);
      if (slot === undefined) return;
      clearShapeCastResult(slot.result);
      ctx.shapeCastSlots.delete(handle._id);
    },

    registerOverlapSlot(opts: OverlapOpts): OverlapHandle {
      // The shape first: a refused registration takes no bit.
      const shape = encodeShape(opts.shape);
      const groups = groupBits(ctx, opts.groups);
      const id = ctx.nextOverlapSlotId++;
      if (ctx.overlapSlots.size >= ctx.MAX_OVERLAP_SLOTS) {
        ctx.log.warn(`Maximum overlap slot count (${ctx.MAX_OVERLAP_SLOTS}) reached`);
      }
      const result: OverlapSlotResult = { count: 0, entities: [] };
      const handle: OverlapHandle = {
        get count() {
          return result.count;
        },
        get entities() {
          return result.entities;
        },
        _id: id,
      };
      ctx.overlapSlots.set(id, { opts, result, shape, groups });
      return handle;
    },

    unregisterOverlapSlot(handle: OverlapHandle): void {
      const slot = ctx.overlapSlots.get(handle._id);
      if (slot === undefined) return;
      clearOverlapResult(slot.result);
      ctx.overlapSlots.delete(handle._id);
    },
  };
}
