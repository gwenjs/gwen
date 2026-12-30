/**
 * @fileoverview Collider creation, removal, rebuild, and compound collider support.
 *
 * Also contains the bulk static box spawning logic.
 */

import type { Physics3DBodyHandle } from "../types/bodies";
import type { Physics3DColliderOptions, CompoundShapeSpec } from "../types/colliders";
import type { BulkStaticBoxesOptions, BulkStaticBoxesResult } from "../types/bulk";
import type { Physics3DAPI } from "../types/api";
import type { GwenPluginEngine } from "@gwenjs/schema";
import { encodeCompoundShapes } from "../helpers/compound";
import { nextColliderIdFor } from "../composables/collider-id";
import { addColliderWasm } from "./collider-wasm";
import { noteBulkBox, noteMesh } from "./debug-shapes";
import { onRecordBody, warnIgnoredDensity, withoutBadDensity } from "./density-warning";
import { resolveColliderMaterial } from "./physics3d-utils";
import { guardOwned, ownedSlot, setBodyOwner } from "./entity-owner";
import { nextColliderIdForEntity } from "./plugin-helpers";
import { createBodyLocal } from "./body-management";
import { bvhKey, type PluginContext } from "./plugin-context";
import { callPhysics3DExport, hasPhysics3DCode } from "./wasm-errors";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import { tryUseEntityId } from "#gwen/actor";
import { Physics3DErrorCodes } from "../errors/codes";
import { uncheckedAt } from "@gwenjs/kit";
import { liveWasmBridge } from "../internal/unchecked";

type LateColliderOptions = Parameters<typeof addColliderWasm>[2];

// ─── Helper ────────────────────────────────────────────────────────────────────

/** Convert a single {@link CompoundShapeSpec} entry into {@link Physics3DColliderOptions}. */
export function shapeSpecToColliderOptions(
  shape: CompoundShapeSpec,
  colliderId: number,
): Physics3DColliderOptions {
  const base: Physics3DColliderOptions =
    shape.type === "box"
      ? {
          colliderId,
          shape: { type: "box", halfX: shape.halfX, halfY: shape.halfY, halfZ: shape.halfZ },
        }
      : shape.type === "sphere"
        ? { colliderId, shape: { type: "sphere", radius: shape.radius } }
        : {
            colliderId,
            shape: { type: "capsule", radius: shape.radius, halfHeight: shape.halfHeight },
          };
  return {
    ...base,
    ...(shape.offsetX !== undefined ? { offsetX: shape.offsetX } : {}),
    ...(shape.offsetY !== undefined ? { offsetY: shape.offsetY } : {}),
    ...(shape.offsetZ !== undefined ? { offsetZ: shape.offsetZ } : {}),
    ...(shape.isSensor !== undefined ? { isSensor: shape.isSensor } : {}),
    ...(shape.friction !== undefined ? { friction: shape.friction } : {}),
    ...(shape.restitution !== undefined ? { restitution: shape.restitution } : {}),
    ...(shape.density !== undefined ? { density: shape.density } : {}),
  };
}

// ─── Core collider implementation ──────────────────────────────────────────────

/**
 * Record a collider in the TypeScript registry. Returns the function that undoes
 * exactly what this call added, for a Rust rejection.
 */
export function trackLocalCollider(
  ctx: PluginContext,
  slot: number,
  options: Physics3DColliderOptions,
  colliderId: number,
): () => void {
  const created = !ctx.localColliders.has(slot);
  const list = ctx.localColliders.get(slot) ?? [];
  if (created) ctx.localColliders.set(slot, list);
  list.push(options);
  let addedSensor = false;
  if (options.isSensor) {
    let sensors = ctx.activeSensors.get(slot);
    if (!sensors) {
      sensors = new Set();
      ctx.activeSensors.set(slot, sensors);
    }
    addedSensor = !sensors.has(colliderId);
    sensors.add(colliderId);
  }
  return () => {
    const at = list.lastIndexOf(options);
    if (at !== -1) list.splice(at, 1);
    if (created && list.length === 0 && ctx.localColliders.get(slot) === list) {
      ctx.localColliders.delete(slot);
    }
    if (addedSensor) ctx.activeSensors.get(slot)?.delete(colliderId);
  };
}

/**
 * Internal implementation of addCollider — shared by createBody collider loop
 * and the public addCollider API method.
 *
 * In WASM mode a rejected export throws `GwenWasmError` and the registry is left as it was.
 */
export function addColliderImpl(
  ctx: PluginContext,
  entityId: EntityId,
  options: LateColliderOptions,
): boolean {
  const slot = guardOwned(ctx, entityId, "addCollider");
  if (slot === undefined) return false;

  const colliderId = options.colliderId ?? nextColliderIdForEntity(ctx, slot);
  if (__GWEN_DEV__) warnIgnoredDensity(ctx, slot, options);
  const sent = onRecordBody(ctx, slot) ? withoutBadDensity(options) : options;
  const finalOptions: LateColliderOptions = { ...sent, colliderId };

  // Always track in the local collider registry for inspection
  const undo = trackLocalCollider(ctx, slot, finalOptions, colliderId);

  if (ctx.backendMode === "wasm") {
    try {
      // A mesh that loads notes its group when it lands, so a refused one changes nothing.
      const note = () => ctx.group(entityId, colliderId, finalOptions.group);
      // A refused call takes no bit.
      const added = ctx.layerRegistry.whole(() =>
        addColliderWasm(ctx, slot, finalOptions, colliderId, note),
      );
      if (added) note();
      return added ?? true;
    } catch (err: unknown) {
      undo();
      throw err;
    }
  }

  // Emit warnings for unimplemented shape types in local mode
  const shape = finalOptions.shape;
  if (shape.type === "mesh") {
    ctx.log.warn(
      "useMeshCollider() is not yet fully implemented. " +
        "Falling back to a 1×1×1 box collider. Upgrade to a build with RFC-06b support.",
    );
  } else if (shape.type === "convex") {
    ctx.log.warn(
      "useConvexCollider() is not yet fully implemented. " +
        "Falling back to a 1×1×1 box collider. Upgrade to a build with RFC-06b support.",
    );
  }

  return true;
}

// ─── Public collider API methods ───────────────────────────────────────────────

export function createAddCollider(ctx: PluginContext): Physics3DAPI["addCollider"] {
  return (entityId, options) => addColliderImpl(ctx, entityId, options);
}

export function createRemoveCollider(ctx: PluginContext): Physics3DAPI["removeCollider"] {
  return (entityId, colliderId) => {
    const owned = ownedSlot(ctx, entityId);
    if (!owned) return false;
    const slot = owned.slot;

    const colliders = ctx.localColliders.get(slot);
    const at = colliders?.findIndex((c) => c.colliderId === colliderId) ?? -1;

    let removed = true;
    if (ctx.backendMode === "wasm") {
      // Idempotent through the registry: an id this slot never registered is `false`, as
      // before, and never reaches Rust, which would answer COLLIDER_NOT_FOUND.
      if (colliders === undefined || at === -1) return false;
      // A BVH load still in flight has no collider in Rust yet. Cancel it, then tolerate the miss.
      // The load of a body now gone ends on its own, with `BODY_NOT_FOUND`.
      const key = bvhKey(slot, colliderId);
      const load = ctx._pendingBvhLoads.get(key);
      const pending = load?.body === ctx.bodyByEntity.get(slot) ? load : undefined;
      if (pending) {
        pending.ac.abort();
        ctx._pendingBvhLoads.delete(key);
      }
      // Rust first: a rejected call leaves the registry as it was.
      try {
        removed = callPhysics3DExport(ctx, "physics3d_remove_collider", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_remove_collider(slot, colliderId),
        );
      } catch (err: unknown) {
        if (!pending || !hasPhysics3DCode(err, Physics3DErrorCodes.COLLIDER_NOT_FOUND)) throw err;
      }
    }

    if (colliders !== undefined && at !== -1) colliders.splice(at, 1);
    ctx.activeSensors.get(slot)?.delete(colliderId);
    ctx.group(entityId, colliderId);
    return removed;
  };
}

export function createRebuildMeshCollider(ctx: PluginContext): Physics3DAPI["rebuildMeshCollider"] {
  return (entityId, colliderId, vertices, indices, options) => {
    const slot = guardOwned(ctx, entityId, "rebuildMeshCollider");
    if (slot === undefined) return false;

    const colliders = ctx.localColliders.get(slot);
    const entry = colliders?.find((c) => c.colliderId === colliderId);

    if (ctx.backendMode === "wasm") {
      const { friction, restitution } = resolveColliderMaterial({ ...options });
      const isSensor = options?.isSensor ?? false;
      // Rust first: a rejected rebuild leaves the registry geometry as it was, and takes no bit.
      ctx.layerRegistry.whole(() => {
        const [membership, filter] = ctx.layerRegistry.bitsOf(options ?? {}, ctx);
        callPhysics3DExport(ctx, "physics3d_rebuild_mesh_collider", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_rebuild_mesh_collider(
            slot,
            colliderId,
            vertices,
            indices,
            options?.offsetX ?? 0,
            options?.offsetY ?? 0,
            options?.offsetZ ?? 0,
            isSensor,
            friction,
            restitution,
            membership,
            filter,
          ),
        );
      });
      ctx.group(entityId, colliderId, options?.group);
      // In a load too: the collider is in the world now.
      const load = ctx._pendingBvhLoads.get(bvhKey(slot, colliderId));
      if (load) load.landed = true;
      if (__GWEN_DEV__) {
        if (entry) noteMesh(entry, vertices, indices, options ?? {});
      }
    }

    if (entry && entry.shape.type === "mesh") {
      entry.shape.vertices = vertices;
      entry.shape.indices = indices;
    }
    return true;
  };
}

// ─── Bulk spawn static boxes ───────────────────────────────────────────────────

/** The engine a bulk spawn creates its entities in, or the typed error after teardown. */
function requireBulkEngine(ctx: PluginContext): GwenPluginEngine {
  const engine = ctx._engine;
  if (engine !== null) return engine;
  throw new GwenError(
    Physics3DErrorCodes.NOT_INITIALIZED,
    "bulkSpawnStaticBoxes() called while the plugin has no engine.",
  );
}

export function createBulkSpawnStaticBoxes(
  ctx: PluginContext,
): (options: BulkStaticBoxesOptions) => BulkStaticBoxesResult {
  return (options) => {
    // Dev: a bulk call in a factory counts as a shape of that actor.
    const id = __GWEN_DEV__ ? tryUseEntityId() : undefined;
    if (id !== undefined) Object.assign(ctx.pending.get(id) ?? {}, { shaped: true });
    if (options.positions.length % 3 !== 0) {
      throw new GwenError(
        Physics3DErrorCodes.INVALID_MESH_BUFFER,
        `positions.length must be a multiple of 3, got ${options.positions.length}.`,
      );
    }
    const n = options.positions.length / 3;
    const friction = options.friction ?? 0.5;
    const restitution = options.restitution ?? 0.0;
    // A refused call takes no bit.
    const taken = ctx.layerRegistry.taken;
    const [membership, filter] = ctx.layerRegistry.bitsOf(options, ctx);

    const entityIds: EntityId[] = [];
    const entityIndices = new Uint32Array(n);
    const wasmBulk = ctx.backendMode === "wasm";
    // An empty `positions` never needs the engine: it is read once, before the first box.
    const engine = n > 0 ? requireBulkEngine(ctx) : undefined;

    let spawned = 0;
    try {
      if (engine !== undefined) {
        for (let i = 0; i < n; i++) {
          const eid = engine.createEntity();
          entityIds.push(eid);
          entityIndices[i] = entityIndex(eid);
        }
      }

      if (wasmBulk) {
        spawned = callPhysics3DExport(ctx, "physics3d_bulk_spawn_static_boxes", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_bulk_spawn_static_boxes(
            entityIndices,
            options.positions,
            options.halfExtents,
            friction,
            restitution,
            membership,
            filter,
          ),
        );
      }
    } catch (err: unknown) {
      ctx.layerRegistry.freeAfter(taken);
      // Rust wrote nothing. Release the entities created for this call.
      if (engine !== undefined) for (const eid of entityIds) engine.destroyEntity(eid);
      throw err;
    }

    if (wasmBulk) {
      for (let i = 0; i < spawned; i++) {
        const spawnedId = entityIds[i];
        const slot = entityIndices[i];
        if (spawnedId === undefined || slot === undefined) continue;
        const handle: Physics3DBodyHandle = {
          bodyId: ctx.nextBodyId++,
          entityId: spawnedId,
          kind: "fixed",
          mass: 0,
          linearDamping: 0,
          angularDamping: 0,
        };
        setBodyOwner(ctx, slot, handle);
        // The one collider of a box has id 0.
        ctx.group(spawnedId, 0, options.group);
        if (__GWEN_DEV__) noteBulkBox(handle, options.halfExtents, i);
      }
      return { entityIds: entityIds.slice(0, spawned), count: spawned };
    }

    // Local fallback
    for (let i = 0; i < n; i++) {
      const px = uncheckedAt(options.positions, i * 3);
      const py = uncheckedAt(options.positions, i * 3 + 1);
      const pz = uncheckedAt(options.positions, i * 3 + 2);
      const uniform = options.halfExtents.length === 3;
      const hx = uniform
        ? uncheckedAt(options.halfExtents, 0)
        : uncheckedAt(options.halfExtents, i * 3);
      const hy = uniform
        ? uncheckedAt(options.halfExtents, 1)
        : uncheckedAt(options.halfExtents, i * 3 + 1);
      const hz = uniform
        ? uncheckedAt(options.halfExtents, 2)
        : uncheckedAt(options.halfExtents, i * 3 + 2);

      const localId = entityIds[i];
      if (localId === undefined) continue;
      const collider: Physics3DColliderOptions = {
        shape: { type: "box", halfX: hx, halfY: hy, halfZ: hz },
        friction,
        restitution,
      };
      createBodyLocal(ctx, localId, {
        kind: "fixed",
        initialPosition: { x: px, y: py, z: pz },
        colliders: [collider],
      });
    }
    return { entityIds, count: n };
  };
}

// ─── Compound collider ─────────────────────────────────────────────────────────

export function createAddCompoundCollider(ctx: PluginContext): Physics3DAPI["addCompoundCollider"] {
  const removeCollider = createRemoveCollider(ctx);

  return (entityId, options) => {
    const slot = guardOwned(ctx, entityId, "addCompoundCollider");
    if (slot === undefined) return null;

    const { shapes } = options;
    const engine = ctx.serviceEngine;
    const colliderIds = shapes.map(() => nextColliderIdFor(engine));

    if (ctx.backendMode === "wasm") {
      // Rust inserts every part or throws (INVALID_COMPOUND, ...): a refused call takes no bit.
      const count = ctx.layerRegistry.whole(() => {
        const [layerBits, maskBits] = ctx.layerRegistry.bitsOf(options, ctx);
        const buf = encodeCompoundShapes(shapes, colliderIds);
        return callPhysics3DExport(ctx, "physics3d_add_compound_collider", () =>
          liveWasmBridge(ctx.wasmBridge).physics3d_add_compound_collider(
            slot,
            buf,
            layerBits,
            maskBits,
          ),
        );
      });

      if (count !== shapes.length) {
        throw new GwenError(
          Physics3DErrorCodes.INVALID_COMPOUND,
          `physics3d_add_compound_collider inserted ${count} of ${shapes.length} shapes.`,
        );
      }

      const existing = ctx.localColliders.get(slot);
      const registered = existing ?? [];
      if (existing === undefined) ctx.localColliders.set(slot, registered);
      shapes.forEach((shape, i) => {
        const part = shapeSpecToColliderOptions(shape, uncheckedAt(colliderIds, i));
        registered.push(part);
        ctx.group(entityId, uncheckedAt(colliderIds, i), options.group);
        if (__GWEN_DEV__) warnIgnoredDensity(ctx, slot, part);
      });
    } else {
      shapes.forEach((shape, i) => {
        addColliderImpl(
          ctx,
          entityId,
          shapeSpecToColliderOptions(shape, uncheckedAt(colliderIds, i)),
        );
      });
    }

    return {
      colliderIds,
      remove() {
        colliderIds.forEach((id) => removeCollider(entityId, id));
      },
    };
  };
}
