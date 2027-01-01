/**
 * @gwenjs/physics2d
 *
 * 2D physics plugin for GWEN — pure adapter providing 2D rigid-body physics via the core WASM.
 */

import { asFullEngine, createLogger, createEngineLocal, reportRejectedHook } from "#gwen/core";
import type { GwenEngine } from "#gwen/core";
import { useWasmSurface } from "#gwen/bridge";
import { tryUseEngine } from "@gwenjs/kit";
import { createEntityId, entityIndex, GwenError, type GwenPluginEngine } from "@gwenjs/schema";
import {
  createPhysicsPlugin,
  emitDisabledBodies,
  type GroupSelector,
  type PhysicsAdapter,
  WorldGroups,
} from "@gwenjs/physics-core";
import type {} from "../augment";
import { bodySeams, registerKinematicBodyCheck } from "../internal/body-owner.js";

import type {
  BodyKind,
  Physics2DConfig,
  Physics2DAPI,
  CollisionContact,
  InternalCollisionEventsBatch,
} from "../types/index";

import {
  PHYSICS2D_BRIDGE_SCHEMA_VERSION,
  QUALITY_PRESET_CODE,
  PHYSICS2D_WASM_EVENT_STRIDE,
} from "../types/index";

import {
  PHYSICS2D_DEFAULTS,
  checkPhysics2DConfig,
  normalizeConfig,
  resolveGlobalCcdEnabled,
} from "../config";

import { addPrefabCollider } from "../prefab";
import { Physics2DErrorCodes } from "../errors";
import { tilemapPseudoEntityFromChunkId } from "../utils";
import { PHYSICS2D_SURFACE, type Physics2DSurface, type Physics2DWasmBridge } from "./wasm-surface";
import type { AdapterContext, P2State } from "./plugin-context";
import { debugShapes, declareDebugShapes, forgetShapes, takeDisabled } from "./debug-shapes";
import { guard, resolveOwner, rotateOwners, steppedOwner } from "./entity-owner";
import {
  addRigidBody,
  applyImpulse,
  bulkStepKinematics,
  getBodyKind,
  getLinearVelocity,
  getPosition,
  hasBody,
  removeBody,
  setKinematicPosition,
  setKinematicPositionWithAngle,
  setLinearDamping,
  setLinearVelocity,
  teleportBody,
} from "./body-management";
import { callPhysicsExport } from "./wasm-errors";
import { EVENT_STRIDE } from "./collision-events";
import { readCollisionEvents } from "./collision-events";
import { resolveContacts } from "./collision-events";
import { addBoxCollider } from "./collider-management";
import { addBallCollider } from "./collider-management";
import { show } from "./collider-management";
import { suspectColliderWarned } from "./collider-management";
import { queryRadius } from "./spatial-queries";
import { queryRect } from "./spatial-queries";
import { pointQuery } from "./spatial-queries";
import { findPath } from "./spatial-queries";

// Public exports
export { createPhysicsKinematicSyncSystem, createPlatformerGroundedSystem } from "../systems";
export { buildTilemapPhysicsChunks, patchTilemapPhysicsChunk } from "../helpers/tilemap";
export type {
  PhysicsKinematicSyncSystemOptions,
  PlatformerGroundedSystemOptions,
} from "../systems";

// Re-export public types
export type {
  Physics2DConfig,
  Physics2DAPI,
  CollisionEvent,
  CollisionEventsBatch,
  InternalCollisionEventsBatch,
  CollisionContact,
  ColliderOptions,
  BodyKind,
  Physics2DPluginHooks,
  PhysicsColliderDef,
  QualityPreset,
  PhysicsColliderShape,
  SensorState,
  TilemapPhysicsChunkMap,
} from "../types/index";

export { PHYSICS2D_BRIDGE_SCHEMA_VERSION, QUALITY_PRESET_CODE, PHYSICS2D_WASM_EVENT_STRIDE };

// ─── Constants ───────────────────────────────────────────────────────────────

/** Gravity under this many metres per second squared is not Earth-like at any scale. */
const SUSPECT_GRAVITY_MIN_METRES = 2;

// ─── Plugin implementation ───────────────────────────────────────────────────

const physics2dDefaults: Physics2DConfig = PHYSICS2D_DEFAULTS;

/**
 * GWEN plugin providing 2D rigid-body physics via Rapier2D integrated in the core WASM.
 * The shared plugin owns the engine hooks. This function is the 2D adapter.
 */
function makeAdapter(
  engine: GwenEngine,
  config: Readonly<Physics2DConfig>,
  ctx: AdapterContext,
): PhysicsAdapter<"2d", Physics2DAPI> {
  const cfg = normalizeConfig(config);
  const sensorTracker = ctx.sensors;
  const slot = tryUseEngine();
  const host = slot === undefined ? engine : asFullEngine(slot);
  const layerRegistry = new WorldGroups();

  function maskOf(groups: GroupSelector | undefined): number {
    return layerRegistry.queryBits(groups, 0);
  }

  /** One core surface per engine. `dispose` does not clear `surface` — a held service still reads it. */
  const physicsCoreByEngine = new WeakMap<
    GwenPluginEngine,
    { readonly surface: Physics2DSurface }
  >();

  // p59-state-start
  const p2States = createEngineLocal<P2State>(() => ({
    group: ctx.group,
    pending: new Map(),
    loadedTilemapChunks: new Map(),
    lastChunkId: 0,
    ownerBySlot: new Map(),
    ownerByHandle: new Map(),
    kindBySlot: new Map(),
    handleBySlot: new Map(),
    tilemapHandleBySlot: new Map(),
    ownerChangedSinceStep: new Set(),
    steppedOwners: new Map(),
    removedOwners: new Map(),
    surface: null,
    currentEngine: null,
    physicsService: null,
    log: createLogger("@gwenjs/physics2d", { minLevel: cfg.debug ? "debug" : "warn" }),
    collisionEvents: null,
    pooledCollisionEvents: [],
    cachedCollisionBatch: null,
  }));

  /**
   * This engine's state, resolved once. A service call must not read the ambient engine: two
   * engines, or none, may be current when it runs.
   */
  const st = p2States.get(host);
  // p59-state-end

  /**
   * Dev only. Warns at init when the gravity magnitude is not 0 and is under
   * `2 * pixelsPerMeter` world units per second squared.
   */
  function warnSuspectGravity(): void {
    if (__GWEN_DEV__) {
      if (!cfg.suspectWarnings) return;
      const ppm = cfg.pixelsPerMeter;
      const magnitude = Math.hypot(cfg.gravity.x, cfg.gravity.y);
      if (magnitude === 0 || !(magnitude < SUSPECT_GRAVITY_MIN_METRES * ppm)) return;
      st.log.warn(
        `[PHYSICS2D:SUSPECT_GRAVITY] Gravity ${show(magnitude)} is ` +
          `${show(magnitude / ppm)} m/s² at pixelsPerMeter ${show(ppm)}. ` +
          `Gravity is in world units per second squared. Earth gravity is ${show(9.81 * ppm)}. ` +
          `Leave gravity unset to get it, or set suspectWarnings: false to silence this warning.`,
      );
    }
  }

  /**
   * Dev only. Warns once per body whose transform was written after the body started.
   * The world reports each body once and forgets it when the body goes. A slot with no kind
   * here is not a body of this plugin (a tilemap chunk, for one) and stays silent.
   */
  function warnTransformOwned(stepBridge: Physics2DWasmBridge): void {
    if (__GWEN_DEV__) {
      const raw = stepBridge.physics_take_transform_conflicts();
      for (let index = 0; index < raw.length; index += 1) {
        const slot = raw[index];
        if (slot === undefined) continue;
        const kind = st.kindBySlot.get(slot);
        if (kind === undefined) continue;
        const effect =
          kind === "fixed"
            ? "its fixed body does not follow it, so the write stays and the body and the node now disagree"
            : `its ${kind} body owns it, so the write is overwritten at the next step`;
        const fix =
          kind === "kinematic"
            ? "teleport(x, y) moves the body at once, moveTo(x, y) aims it for the next step"
            : "teleport(x, y) moves the body at once";
        st.log.warn(
          `[PHYSICS2D:TRANSFORM_OWNED_BY_BODY] The transform of entity ${slot} was written, but ${effect}. ` +
            `Move the body instead: ${fix} (teleportBody(entityId, x, y) on the service). ` +
            `Set suspectWarnings: false to silence this warning.`,
        );
      }
    }
  }

  /** Dev: one shared key warning per world. A new setup makes a new adapter, so a new flag. */
  let sharedKeyWarned = false;

  /**
   * Dev only. Warns once per world when the key of a loaded chunk is asked at another place,
   * `x`, `y`: two maps with no `name` share their keys.
   */
  function warnSharedKey(
    key: string,
    held: { x: number; y: number } | undefined,
    x: number,
    y: number,
    replaced: boolean,
  ): void {
    if (__GWEN_DEV__) {
      if (!cfg.suspectWarnings || sharedKeyWarned) return;
      if (held === undefined || (held.x === x && held.y === y)) return;
      sharedKeyWarned = true;
      const done = replaced
        ? "the new one replaced the first"
        : "the first chunk stays and the new one is not loaded";
      st.log.warn(
        `[PHYSICS2D:TILEMAP_KEY_SHARED] The chunk "${key}", loaded at (${held.x}, ${held.y}), ` +
          `was asked at (${x}, ${y}): ${done}. Two maps with no name share their keys: give each ` +
          "map a `name` in buildTilemapPhysicsChunks. " +
          "Set suspectWarnings: false to silence this warning.",
      );
    }
  }

  /**
   * Build the public Physics2DAPI.
   * `coreSlot.surface` is this engine's physics2d surface. `dispose` does not clear it.
   * Every method reads the glue first: `dispose` clears `ownerBySlot`, so `guard()`
   * would return undefined and a read such as `getPosition` would skip the bridge.
   */
  function createAPI(coreSlot: { readonly surface: Physics2DSurface }): Physics2DAPI {
    const live = (): Physics2DWasmBridge => coreSlot.surface.exports;
    /** View over this engine's read scratch. A growth of linear memory replaces the buffer it reads. */
    let readView: Float32Array | null = null;
    /** Scratch the last read wrote. Only a bridge without linear memory (a unit-test fake) gets `null`, and the read then answers null. */
    const readScratch = (pb: Physics2DWasmBridge): Float32Array | null => {
      const memory = coreSlot.surface.memory;
      if (memory === null) return null;
      if (readView === null || readView.buffer !== memory.buffer) {
        readView = new Float32Array(memory.buffer, pb.physics_get_read_scratch_ptr(), 3);
      }
      return readView;
    };
    /** Takes the body of a chunk out of the world, with what is held for its slot. */
    const dropChunk = (pb: Physics2DWasmBridge, chunkId: number): void => {
      const slot = tilemapPseudoEntityFromChunkId(chunkId);
      st.tilemapHandleBySlot.delete(slot);
      // A chunk slot is never taken again: its shapes leave with it.
      if (__GWEN_DEV__) forgetShapes(st, slot);
      callPhysicsExport(st, "physics_unload_tilemap_chunk_body", () =>
        pb.physics_unload_tilemap_chunk_body(chunkId),
      );
    };
    const api: Physics2DAPI = {
      pixelsPerMeter: cfg.pixelsPerMeter,
      isDebugEnabled: () => {
        live();
        return cfg.debug;
      },
      addRigidBody: (id, type, x, y, opts) =>
        addRigidBody(st, live, cfg.debug, id, type, x, y, opts),
      addBoxCollider: (entityId, hw, hh, opts) =>
        addBoxCollider(st, live, layerRegistry, cfg, entityId, hw, hh, opts),
      addBallCollider: (entityId, radius, opts) =>
        addBallCollider(st, live, layerRegistry, cfg, entityId, radius, opts),
      removeBody: (entityId) => removeBody(st, live, entityId),
      hasBody: (entityId) => hasBody(st, live, entityId),
      getBodyKind: (entityId) => getBodyKind(st, live, entityId),
      setKinematicPosition: (entityId, x, y) => setKinematicPosition(st, live, entityId, x, y),
      setKinematicPositionWithAngle: (entityId, x, y, angle) =>
        setKinematicPositionWithAngle(st, live, entityId, x, y, angle),
      teleportBody: (entityId, x, y) => teleportBody(st, live, entityId, x, y),
      bulkStepKinematics: (slots, vx, vy, dt) => bulkStepKinematics(st, live, slots, vx, vy, dt),
      applyImpulse: (entityId, x, y) => applyImpulse(st, live, entityId, x, y),
      setLinearVelocity: (entityId, vx, vy) => setLinearVelocity(st, live, entityId, vx, vy),
      getLinearVelocity: (entityId, out) => getLinearVelocity(st, live, readScratch, entityId, out),
      getPosition: (entityId, out) => getPosition(st, live, readScratch, entityId, out),
      getSensorState: (entityId, colliderId) => {
        live();
        const owned = guard(st, entityId, "getSensorState");
        if (owned === undefined) return { contactCount: 0, isActive: false };
        return sensorTracker.read(entityId, colliderId);
      },
      updateSensorState: (entityId, colliderId, active) => {
        live();
        const owned = guard(st, entityId, "updateSensorState");
        if (owned === undefined) return;
        sensorTracker.update(entityId, colliderId, active);
      },
      getCollisionEventsBatch: (opts) => {
        live();
        return readCollisionEvents(st, physicsCoreByEngine, opts?.max);
      },
      getCollisionContacts: (opts) => {
        live();
        const batch = readCollisionEvents(st, physicsCoreByEngine, opts?.max);
        return resolveContacts(st, batch.events);
      },
      setLinearDamping: (entityId, damping) => setLinearDamping(st, live, entityId, damping),

      /**
       * Return all entities whose colliders intersect a circle.
       * @param x      - World-space centre X in world units.
       * @param y      - World-space centre Y in world units.
       * @param radius - Radius in world units.
       * @param opts   - Optional group filter.
       */
      queryRadius: (x, y, radius, opts) => queryRadius(st, live, layerRegistry, x, y, radius, opts),

      /**
       * Return all entities whose colliders intersect an axis-aligned rectangle.
       * @param x  - World-space centre X in world units.
       * @param y  - World-space centre Y in world units.
       * @param hw - Half-width in world units.
       * @param hh - Half-height in world units.
       * @param opts - Optional group filter.
       */
      queryRect: (x, y, hw, hh, opts) => queryRect(st, live, layerRegistry, x, y, hw, hh, opts),

      /**
       * Return all entities whose colliders contain the given point.
       * @param x    - World-space X in world units.
       * @param y    - World-space Y in world units.
       * @param opts - Optional group filter.
       */
      pointQuery: (x, y, opts) => pointQuery(st, live, layerRegistry, x, y, opts),
      findPath: (from, to, opts) =>
        findPath(st, live, coreSlot, cfg.pixelsPerMeter, from, to, opts),
      loadTilemapPhysicsChunk(chunk, x, y, opts = {}) {
        const pb = live();
        const existing = st.loadedTilemapChunks.get(chunk.key);
        if (existing?.checksum === chunk.checksum) {
          if (__GWEN_DEV__) warnSharedKey(chunk.key, existing.place, x, y, false);
          return;
        }
        if (existing) {
          dropChunk(pb, existing.chunkId);
          st.loadedTilemapChunks.delete(chunk.key);
        }
        // 1 to 0x7ffffffe: the slot, bit 31 set, is above 0x80000000 and never 0xffffffff.
        st.lastChunkId = (st.lastChunkId % 0x7ffffffe) + 1;
        const chunkId = st.lastChunkId;
        const pseudoEntityIndex = tilemapPseudoEntityFromChunkId(chunkId);
        const bodyHandle = callPhysicsExport(st, "physics_load_tilemap_chunk_body", () =>
          pb.physics_load_tilemap_chunk_body(chunkId, pseudoEntityIndex, x, y),
        );
        const pseudoId = createEntityId(pseudoEntityIndex, 0);
        st.tilemapHandleBySlot.set(pseudoEntityIndex, bodyHandle);
        if (__GWEN_DEV__) forgetShapes(st, pseudoEntityIndex);
        if (!opts.debugNaive) {
          try {
            for (const [colliderIndex, collider] of chunk.colliders.entries())
              addPrefabCollider(api, pseudoId, collider, colliderIndex, 0.5, opts.group);
          } catch (error) {
            try {
              dropChunk(pb, chunkId);
            } catch {
              // The error of the collider goes up, not one of the cleanup.
            }
            throw error;
          }
        }
        // `dispose` cleared the map: a held service must not leave an entry that a later setup
        // would read as a chunk it already loaded.
        if (st.currentEngine !== null) {
          st.loadedTilemapChunks.set(
            chunk.key,
            __GWEN_DEV__
              ? { chunkId, checksum: chunk.checksum, bodyHandle, place: { x, y } }
              : { chunkId, checksum: chunk.checksum, bodyHandle },
          );
        }
        // After the load: a replacement that throws says nothing.
        if (__GWEN_DEV__) warnSharedKey(chunk.key, existing?.place, x, y, true);
      },
      unloadTilemapPhysicsChunk(key) {
        const pb = live();
        const loaded = st.loadedTilemapChunks.get(key);
        if (!loaded) return;
        dropChunk(pb, loaded.chunkId);
        st.loadedTilemapChunks.delete(key);
      },
      patchTilemapPhysicsChunk(chunk, x, y, opts) {
        live();
        api.unloadTilemapPhysicsChunk(chunk.key);
        api.loadTilemapPhysicsChunk(chunk, x, y, opts);
      },
    };
    return api;
  }

  // Order: variant, then the export check, then any state write, then init.
  const surface = useWasmSurface(PHYSICS2D_SURFACE, "Physics2DPlugin");

  if (surface.variant !== "physics2d") {
    throw new GwenError(
      Physics2DErrorCodes.WASM_VARIANT_MISMATCH,
      `Active core variant is "${surface.variant}".`,
      {
        hint: __GWEN_DEV__
          ? 'Pass variant: "physics2d" when initialising WasmBridgeImpl.'
          : undefined,
      },
    );
  }

  surface.requireExports();

  st.log = host.logger?.child("@gwenjs/physics2d") ?? st.log;
  st.surface = surface;
  st.currentEngine = host;
  const coreSlot = { surface };
  physicsCoreByEngine.set(host, coreSlot);
  // The glue object stays inside this call. A held service keeps `makeAdapter`'s scope,
  // and a `const` glue there would pin the physics object and the WASM Memory after stop().
  const initPhysicsWorld = (live: Physics2DSurface): void => {
    const pb = live.exports;
    callPhysicsExport(st, "physics_init", () =>
      pb.physics_init(cfg.gravity.x, cfg.gravity.y, cfg.maxEntities, cfg.pixelsPerMeter),
    );
    const accepted = pb.physics_set_max_linear_velocity(cfg.maxLinearVelocity);
    if (accepted === 0) {
      st.log.warn("maxLinearVelocity was refused; the previous cap stays", {
        maxLinearVelocity: cfg.maxLinearVelocity,
      });
    }
    callPhysicsExport(st, "physics_set_quality", () =>
      pb.physics_set_quality(QUALITY_PRESET_CODE[cfg.qualityPreset]),
    );
    pb.physics_set_event_coalescing(cfg.coalesceEvents ? 1 : 0);
    pb.physics_set_global_ccd_enabled(resolveGlobalCcdEnabled(cfg) ? 1 : 0);
    if (__GWEN_DEV__) {
      if (cfg.suspectWarnings) pb.physics_set_transform_checks(1);
    }
  };
  initPhysicsWorld(surface);
  warnSuspectGravity();

  const api = createAPI(coreSlot);
  st.physicsService = api;
  bodySeams.set(api, { st, surface, maskOf, layers: layerRegistry, cfg });
  // The sync system's check: two Map reads, no service call. This engine's state is made once
  // and `dispose` only clears these maps, so the maps read here are the ones `st` reads.
  const { ownerBySlot: owners, kindBySlot: kinds } = p2States.get(host);
  registerKinematicBodyCheck(api, (entityId) => {
    const slot = entityIndex(entityId);
    return owners.get(slot) === entityId && kinds.get(slot) === "kinematic";
  });

  if (__GWEN_DEV__) engine.provide("physics2d:debug", debugShapes(st, cfg.debug));

  // Reused every frame. Assigning the fields does not allocate another object.
  const packedEvents: { view: DataView; count: number } = {
    view: new DataView(new ArrayBuffer(0)),
    count: 0,
  };

  return {
    dim: "2d" as const,
    api,
    eventLayout: { stride: EVENT_STRIDE, idWidth: 4 } as const,
    beginFrame(): void {
      st.cachedCollisionBatch = null;
    },
    step(dt: number): void {
      const stepBridge = st.surface === null ? undefined : st.surface.exports;
      if (stepBridge !== undefined) {
        callPhysicsExport(st, "physics_step", () => stepBridge.physics_step(dt));
        // Before the disabled-body hooks: the owners they change are changed since this step.
        rotateOwners(st);
        st.ownerChangedSinceStep.clear();
        emitDisabledBodies(
          __GWEN_DEV__ ? takeDisabled(st, stepBridge) : stepBridge.physics_take_disabled_slots(),
          st.ownerBySlot,
          st.currentEngine,
          "@gwenjs/physics2d",
          "physics2d:body-disabled",
        );
        if (__GWEN_DEV__) {
          if (cfg.suspectWarnings) warnTransformOwned(stepBridge);
        }
      }
    },
    eventView(): { readonly view: DataView; readonly count: number } | undefined {
      const batch = readCollisionEvents(st, physicsCoreByEngine);
      if (batch.count === 0) return undefined;
      if (cfg.eventMode === "hybrid") {
        reportRejectedHook(
          st.currentEngine,
          "@gwenjs/physics2d",
          "physics:collision:batch",
          st.currentEngine?.hooks.callHook("physics:collision:batch", batch),
        );
      }
      const view = st.collisionEvents?.array;
      if (view === undefined) return undefined;
      packedEvents.view = view;
      packedEvents.count = batch.count;
      return packedEvents;
    },
    resolveEntity: (slot, removed, ended) => resolveOwner(st, slot, removed, ended),
    steppedEntity: (slot) => steppedOwner(st, slot),
    resolveSensorId(_slot: number, reportedId: number | undefined): number | undefined {
      return reportedId;
    },
    onEntityDestroy(entityId): void {
      const slot = entityIndex(entityId);
      const owner = st.ownerBySlot.get(slot);
      // Another live id already owns the slot. Leave its body alone.
      if (owner !== undefined && owner !== entityId) return;
      if (owner === entityId) st.physicsService?.removeBody(entityId);
    },
    dispose(): void {
      packedEvents.view = new DataView(new ArrayBuffer(0));
      packedEvents.count = 0;
      const state = p2States.peek(host);
      if (state !== undefined) {
        state.collisionEvents?.dispose();
        state.collisionEvents = null;
        state.physicsService = null;
        state.currentEngine = null;
        state.ownerBySlot.clear();
        state.ownerByHandle.clear();
        state.kindBySlot.clear();
        state.handleBySlot.clear();
        state.tilemapHandleBySlot.clear();
        state.ownerChangedSinceStep.clear();
        state.steppedOwners.clear();
        state.removedOwners.clear();
        state.loadedTilemapChunks.clear();
        state.lastChunkId = 0;
        state.pending.clear();
        state.cachedCollisionBatch = null;
        if (__GWEN_DEV__) suspectColliderWarned.delete(state);
        state.surface = null;
      }
    },
  };
}

/**
 * GWEN plugin providing 2D rigid-body physics via Rapier2D integrated in the core WASM.
 * A dev build also provides `physics2d:debug`, the colliders of its world.
 *
 * @throws {GwenError} PHYSICS2D:WASM_VARIANT_MISMATCH
 */
export const Physics2DPlugin = declareDebugShapes(
  createPhysicsPlugin("@gwenjs/physics2d", "physics2d", makeAdapter, {
    defaults: physics2dDefaults,
    validate: checkPhysics2DConfig,
  }),
);

export const Physics2D = Physics2DPlugin;
export function physics2D(config: Physics2DConfig = {}) {
  return Physics2DPlugin(config);
}
