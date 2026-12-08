/**
 * @gwenjs/physics2d
 *
 * 2D physics plugin for GWEN — pure adapter providing 2D rigid-body physics via the core WASM.
 */

import {
  asFullEngine,
  createLogger,
  createEntityId,
  createEngineLocal,
  reportRejectedHook,
} from "@gwenjs/core";
import { getWasmBridge, poisonWasmBridge, toGwenWasmError } from "@gwenjs/core/internal";
import type { GwenEngine, IGwenLogger, MemoryView, WasmBridge } from "@gwenjs/core";
import type { WasmEnginePhysics2D } from "@gwenjs/core/internal";
import { tryUseEngine } from "@gwenjs/kit";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import {
  LAYER_ALL,
  LAYER_ERROR_CODES,
  LayerRegistry,
  createPhysicsPlugin,
  readCollisionEvents as readPackedCollisionEvents,
  type LayerSelector,
  type PhysicsAdapter,
  type PhysicsSensorTracker,
} from "@gwenjs/physics-core";
import type {} from "../augment";
import { uncheckedAt } from "../internal/unchecked.js";
import { registerKinematicBodyCheck } from "../internal/body-owner.js";

import type {
  BodyKind,
  Physics2DConfig,
  Physics2DAPI,
  Physics2DPrefabExtension,
  CollisionContact,
  InternalCollisionEvent,
  InternalCollisionEventsBatch,
} from "../types";

import {
  BODY_KIND_CODE,
  PHYSICS2D_BRIDGE_SCHEMA_VERSION,
  QUALITY_PRESET_CODE,
  PHYSICS2D_WASM_EVENT_STRIDE,
} from "../types";

import {
  PHYSICS2D_DEFAULTS,
  checkPhysics2DConfig,
  normalizeConfig,
  resolveGlobalCcdEnabled,
} from "../config";

import { addPrefabCollider } from "../prefab";
import { Physics2DErrorCodes, Physics2DStaleEntityError } from "../errors";
import { tilemapChunkIdFromKey, tilemapPseudoEntityFromChunkId } from "../utils";
import { _clearContactCallbacks, clearEngineContacts } from "../composables/on-contact";
import { _clearSensorCallbacks, clearEngineSensors } from "../composables/on-sensor";

/**
 * The physics2d export table of a core bridge.
 *
 * `getPhysicsBridge()` is typed as the 2D | 3D union (`wasm-bridge-types.ts`). This plugin only
 * runs on the 2D variant, and a runtime check here would add a branch to every physics call.
 */
function physics2dExports(bridge: WasmBridge): WasmEnginePhysics2D {
  return bridge.getPhysicsBridge() as WasmEnginePhysics2D; // boundary: the bridge types its physics exports as the 2D | 3D union
}

// Public exports
export {
  createPhysicsKinematicSyncSystem,
  createPlatformerGroundedSystem,
  SENSOR_ID_FOOT,
} from "../systems";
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
  Physics2DPrefabExtension,
  Physics2DPluginHooks,
  PhysicsColliderDef,
  QualityPreset,
  PhysicsColliderShape,
  SensorState,
  TilemapPhysicsChunkMap,
} from "../types";

export { PHYSICS2D_BRIDGE_SCHEMA_VERSION, QUALITY_PRESET_CODE, PHYSICS2D_WASM_EVENT_STRIDE };

// ─── Constants ───────────────────────────────────────────────────────────────

const EVENT_STRIDE = PHYSICS2D_WASM_EVENT_STRIDE;
const MAX_EVENTS = 512;
/**
 * Dev warning bounds, in metres, applied to the smallest dimension of a collider. At 60 Hz on
 * the real WASM a 3-box stack of 0.04 m boxes errs by about 10 % of the half-extent, one of
 * 0.02 m by about 20 %. Two probes disagree on the upper side (no jitter up to 10000 m in one,
 * jitter at 1000 m in the other): 200 is the design value, kept on purpose.
 */
const SUSPECT_COLLIDER_MIN_METRES = 0.04;
const SUSPECT_COLLIDER_MAX_METRES = 200;
/** Gravity under this many metres per second squared is not Earth-like at any scale. */
const SUSPECT_GRAVITY_MIN_METRES = 2;
/** Dev only. `PHYSICS2D:SUSPECT_COLLIDER_SIZE` logs once per engine state, not once per body. */
const suspectColliderWarned = new WeakSet<object>();

function layerError(code: string, what: string): never {
  throw new GwenError(
    code === LAYER_ERROR_CODES.LAYER_UNKNOWN
      ? Physics2DErrorCodes.UNKNOWN_LAYER
      : Physics2DErrorCodes.INVALID_LAYERS,
    what,
    {
      composable: "Physics2DPlugin",
      ...(code === LAYER_ERROR_CODES.LAYER_UNKNOWN
        ? {
            hint: __GWEN_DEV__ ? "Add it to Physics2DConfig.layers or fix the typo." : undefined,
          }
        : {}),
    },
  );
}

function disabledBodyReason(code: number): "non-finite" | "out-of-bounds" | "velocity" | undefined {
  if (code === 0) return "non-finite";
  if (code === 1) return "out-of-bounds";
  if (code === 2) return "velocity";
  return undefined;
}

function processSensorId(
  activeSensors: Map<number, Set<number>>,
  slot: number,
  reportedId?: number,
): number | undefined {
  const entitySensors = activeSensors.get(slot);
  if (!entitySensors) return reportedId;
  if (reportedId !== undefined) return entitySensors.has(reportedId) ? reportedId : undefined;
  return entitySensors.size === 1 ? entitySensors.values().next().value : undefined;
}

// ─── Plugin implementation ───────────────────────────────────────────────────

const physics2dDefaults: Physics2DConfig = PHYSICS2D_DEFAULTS;

/**
 * GWEN plugin providing 2D rigid-body physics via Rapier2D integrated in the core WASM.
 * The shared plugin owns the engine hooks. This function is the 2D adapter.
 */
function makeAdapter(
  engine: GwenEngine,
  config: Readonly<Physics2DConfig>,
  ctx: { readonly sensors: PhysicsSensorTracker },
): PhysicsAdapter<"2d", Physics2DAPI> {
  const cfg = normalizeConfig(config);
  const sensorTracker = ctx.sensors;
  const slot = tryUseEngine();
  const host = slot === undefined ? engine : asFullEngine(slot);
  const layerRegistry = new LayerRegistry(cfg.layers, layerError);

  function maskOf(sel: LayerSelector | undefined, role: string): number {
    if (sel === undefined) return LAYER_ALL;
    return layerRegistry.resolve(sel, role);
  }

  // p59-state-start
  interface P2State {
    loadedTilemapChunks: Map<string, { chunkId: number; checksum: string; bodyHandle: number }>;
    activeSensors: Map<number, Set<number>>;
    entityCollisionCallbacks: Map<number, NonNullable<Physics2DPrefabExtension["onCollision"]>>;
    ownerBySlot: Map<number, EntityId>;
    ownerByHandle: Map<number, EntityId>;
    /** The kind of the body of each owned slot. A 2D body never changes kind. */
    kindBySlot: Map<number, BodyKind>;
    handleBySlot: Map<number, number>;
    /** Chunk body handles. Absent from `ownerBySlot`, so contacts with a chunk are dropped. */
    tilemapHandleBySlot: Map<number, number>;
    ownerChangedSinceStep: Set<number>;
    bridge: WasmBridge | null;
    currentEngine: GwenEngine | null;
    physicsService: Physics2DAPI | null;
    log: IGwenLogger;
    collisionEvents: MemoryView<"dataview"> | null;
    pooledCollisionEvents: InternalCollisionEvent[];
    cachedCollisionBatch: InternalCollisionEventsBatch | null;
  }

  /** One core bridge per engine. `dispose` does not clear `bridge` — a held service still reads it. */
  const physicsCoreByEngine = new WeakMap<GwenEngine, { readonly bridge: WasmBridge }>();

  const p2States = createEngineLocal<P2State>(() => ({
    loadedTilemapChunks: new Map(),
    activeSensors: new Map(),
    entityCollisionCallbacks: new Map(),
    ownerBySlot: new Map(),
    ownerByHandle: new Map(),
    kindBySlot: new Map(),
    handleBySlot: new Map(),
    tilemapHandleBySlot: new Map(),
    ownerChangedSinceStep: new Set(),
    bridge: null,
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

  function entityIsDead(id: EntityId): boolean {
    return st.currentEngine !== null && !st.currentEngine.isAlive(id);
  }

  function setOwner(slot: number, id: EntityId, handle: number): void {
    const prev = st.handleBySlot.get(slot);
    if (prev !== undefined && prev !== handle) st.ownerByHandle.delete(prev);
    st.ownerBySlot.set(slot, id);
    st.ownerByHandle.set(handle, id);
    st.handleBySlot.set(slot, handle);
    st.ownerChangedSinceStep.add(slot);
  }

  function clearOwner(slot: number): void {
    const handle = st.handleBySlot.get(slot);
    if (handle !== undefined) st.ownerByHandle.delete(handle);
    st.handleBySlot.delete(slot);
    st.ownerBySlot.delete(slot);
    st.kindBySlot.delete(slot);
    st.ownerChangedSinceStep.add(slot);
  }

  /** The slot of the body `id` owns, `undefined` for a live entity with none. Allocates nothing. */
  function guard(id: EntityId, operation: string): number | undefined {
    const slot = entityIndex(id);
    if (st.ownerBySlot.get(slot) === id) return slot;
    if (entityIsDead(id)) throw new Physics2DStaleEntityError(id, operation);
    return undefined;
  }

  /** Rethrows what a physics export threw. A catch block calls it, so no closure is made per call. */
  function failExport(exportName: string, err: unknown): never {
    throw toGwenWasmError(err, exportName, poisonPhysicsBridge, isPhysics2DWasmCode);
  }

  /** The `PHYSICS2D:BODY_NOT_FOUND` error of `operation` on a live entity with no rigid body. */
  function noBodyError(operation: string): GwenError {
    return new GwenError(
      Physics2DErrorCodes.BODY_NOT_FOUND,
      `${operation} rejected an entity with no rigid body.`,
    );
  }

  /** The `PHYSICS2D:BODY_NOT_KINEMATIC` error of a kinematic `operation` on a fixed or dynamic body. */
  function notKinematicError(
    operation: string,
    entityId: EntityId,
    kind: BodyKind | undefined,
  ): GwenError {
    return new GwenError(
      Physics2DErrorCodes.BODY_NOT_KINEMATIC,
      // "unknown" is unreachable: addRigidBody, the only setOwner caller, calls kindBySlot.set right after it.
      `${operation} rejected a ${kind ?? "unknown"} body of entity ${entityId}: only a kinematic body can be aimed.`,
    );
  }

  function colliderHandle(
    entityId: EntityId,
    operation: "addBoxCollider" | "addBallCollider",
  ): number {
    const slot = entityIndex(entityId);
    const tilemapHandle = st.tilemapHandleBySlot.get(slot);
    if (tilemapHandle !== undefined && entityId === createEntityId(slot, 0)) return tilemapHandle;
    const owned = guard(entityId, operation);
    if (owned === undefined) throw noBodyError(operation);
    const handle = st.handleBySlot.get(owned);
    if (handle === undefined) throw noBodyError(operation);
    return handle;
  }

  function isPhysics2DWasmCode(code: unknown): code is `PHYSICS2D:${string}` {
    return typeof code === "string" && code.startsWith("PHYSICS2D:");
  }

  function poisonPhysicsBridge(cause: WebAssembly.RuntimeError): void {
    const bridge = st.bridge;
    if (bridge !== null) poisonWasmBridge(bridge, cause);
  }

  /** Registry checks stay outside this helper. A trap still poisons the bridge. */
  function callPhysicsExport<T>(exportName: string, run: () => T): T {
    try {
      return run();
    } catch (err) {
      return failExport(exportName, err);
    }
  }

  function emitDisabledBodies(stepBridge: WasmEnginePhysics2D): void {
    const bridge = st.bridge;
    if (bridge === null) return;
    const raw = stepBridge.physics_take_disabled_slots();
    for (let index = 0; index + 1 < raw.length; index += 2) {
      const slot = raw[index];
      const code = raw[index + 1];
      if (slot === undefined || code === undefined) continue;
      const reason = disabledBodyReason(code);
      if (reason === undefined) continue;
      const entity = st.ownerBySlot.get(slot);
      if (entity === undefined) continue;
      reportRejectedHook(
        st.currentEngine,
        "@gwenjs/physics2d",
        "physics2d:body-disabled",
        st.currentEngine?.hooks.callHook("physics2d:body-disabled", { entity, reason }),
      );
    }
  }

  /** Owner record only. Drops a slot with no owner or one changed since the last step. */
  function resolveOwner(slot: number): EntityId | undefined {
    if (st.ownerChangedSinceStep.has(slot)) return undefined;
    return st.ownerBySlot.get(slot);
  }

  function resolveContacts(events: ReadonlyArray<InternalCollisionEvent>): CollisionContact[] {
    const out: CollisionContact[] = [];
    for (const ev of events) {
      const entityA = resolveOwner(ev.slotA);
      const entityB = resolveOwner(ev.slotB);
      if (entityA === undefined || entityB === undefined) continue;
      out.push({
        entityA,
        entityB,
        ...(ev.aColliderId !== undefined ? { aColliderId: ev.aColliderId } : {}),
        ...(ev.bColliderId !== undefined ? { bColliderId: ev.bColliderId } : {}),
        started: ev.started,
      });
    }
    return out;
  }

  /** A batch with no events: nothing to read, or nothing to read it from. */
  function emptyCollisionBatch(): InternalCollisionEventsBatch {
    return {
      frame: 0,
      count: 0,
      droppedSinceLastRead: 0,
      droppedCritical: 0,
      droppedNonCritical: 0,
      coalesced: false,
      events: [],
    };
  }

  /**
   * Reads pending collision events from the static WASM buffer.
   */
  function readCollisionEvents(max?: number): InternalCollisionEventsBatch {
    if (st.cachedCollisionBatch && max === undefined) {
      return st.cachedCollisionBatch;
    }

    const coreSlot =
      st.currentEngine === null ? undefined : physicsCoreByEngine.get(st.currentEngine);
    if (coreSlot === undefined) return emptyCollisionBatch();
    const pb = physics2dExports(coreSlot.bridge);
    const memory = coreSlot.bridge.getLinearMemory();
    if (!memory) return emptyCollisionBatch();
    const count = pb.physics_get_collision_event_count();
    const visibleCount = max !== undefined && max >= 0 ? Math.min(max, count) : count;
    const length = (): number => {
      const liveSlot =
        st.currentEngine === null ? undefined : physicsCoreByEngine.get(st.currentEngine);
      const liveCore = liveSlot?.bridge;
      if (liveCore === undefined || liveCore === null) return 0;
      const live = liveCore.getLinearMemory();
      if (live === null) return 0;
      const bytes =
        live.buffer.byteLength - physics2dExports(liveCore).physics_get_collision_events_ptr();
      const cap = MAX_EVENTS * EVENT_STRIDE;
      if (bytes <= 0) return 0;
      return bytes > cap ? cap : bytes;
    };
    if (visibleCount > 0) {
      if (st.collisionEvents === null && st.currentEngine !== null) {
        st.collisionEvents = st.currentEngine.memory.view({
          name: "physics2d:collision-events",
          type: "dataview",
          ptr: () => {
            const liveSlot =
              st.currentEngine === null ? undefined : physicsCoreByEngine.get(st.currentEngine);
            const liveCore = liveSlot?.bridge;
            if (liveCore === undefined || liveCore === null) return 0;
            return physics2dExports(liveCore).physics_get_collision_events_ptr();
          },
          length,
        });
      }
      if (st.collisionEvents === null || length() <= 0) return emptyCollisionBatch();
      const eventsView = st.collisionEvents.array;

      st.pooledCollisionEvents.length = visibleCount;
      for (let i = 0; i < visibleCount; i++) {
        let ev = st.pooledCollisionEvents[i];
        if (!ev) {
          ev = { slotA: 0, slotB: 0, started: false } satisfies InternalCollisionEvent;
          st.pooledCollisionEvents[i] = ev;
        }
      }
      readPackedCollisionEvents(eventsView, visibleCount, st.pooledCollisionEvents, {
        stride: EVENT_STRIDE,
        idWidth: 4,
      });
    } else {
      st.pooledCollisionEvents.length = visibleCount;
    }

    const metrics = pb.physics_consume_event_metrics();
    const batch: InternalCollisionEventsBatch = {
      frame: metrics[0] ?? 0,
      count: visibleCount,
      droppedSinceLastRead: (metrics[1] ?? 0) + (metrics[2] ?? 0),
      droppedCritical: metrics[1] ?? 0,
      droppedNonCritical: metrics[2] ?? 0,
      coalesced: metrics[3] === 1,
      events: st.pooledCollisionEvents,
    };

    if (max === undefined) st.cachedCollisionBatch = batch;
    return batch;
  }

  /** Rounds a value for a message: 0.1962, not 0.19620000000000001. */
  function show(value: number): string {
    return String(Number(value.toPrecision(6)));
  }

  /**
   * Dev only. Warns once per engine when the smallest dimension of a collider is under
   * `0.04 * pixelsPerMeter` or over `200 * pixelsPerMeter` world units. The smallest
   * dimension keeps a long thin floor quiet: only a collider big in every dimension trips
   * the upper bound. A box passes `2 * hw` and `2 * hh`, a ball passes its diameter twice.
   */
  function warnSuspectCollider(width: number, height: number): void {
    if (__GWEN_DEV__) {
      if (!cfg.suspectWarnings || suspectColliderWarned.has(st)) return;
      const ppm = cfg.pixelsPerMeter;
      const lower = SUSPECT_COLLIDER_MIN_METRES * ppm;
      const upper = SUSPECT_COLLIDER_MAX_METRES * ppm;
      const smallest = Math.min(width, height);
      const tooSmall = smallest < lower;
      const tooBig = smallest > upper;
      if (!tooSmall && !tooBig) return;
      suspectColliderWarned.add(st);
      const bound = tooSmall ? `under ${show(lower)}` : `over ${show(upper)}`;
      const fix = tooSmall
        ? "Sizes are world units (pixels at zoom 1), not metres: " +
          "multiply by pixelsPerMeter or set pixelsPerMeter: 1."
        : "Sizes are world units (pixels at zoom 1): raise pixelsPerMeter if one metre is " +
          "bigger than that in your game, or shrink the collider.";
      st.log.warn(
        `[PHYSICS2D:SUSPECT_COLLIDER_SIZE] A collider is ${show(smallest)} world units ` +
          `(${show(smallest / ppm)} m) in its smallest dimension at pixelsPerMeter ${show(ppm)}, ` +
          `${bound} world units. ${fix} Set suspectWarnings: false to silence this warning.`,
      );
    }
  }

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
  function warnTransformOwned(stepBridge: WasmEnginePhysics2D): void {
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

  /**
   * Build the public Physics2DAPI.
   * `coreSlot.bridge` is this engine's WasmBridgeImpl. `dispose` does not clear it.
   * Every method reads the glue first: `dispose` clears `ownerBySlot`, so `guard()`
   * would return undefined and a read such as `getPosition` would skip the bridge.
   */
  function createAPI(coreSlot: { readonly bridge: WasmBridge }): Physics2DAPI {
    const live = (): WasmEnginePhysics2D => physics2dExports(coreSlot.bridge);
    /** View over this engine's read scratch. A growth of linear memory replaces the buffer it reads. */
    let readView: Float32Array | null = null;
    /** Scratch the last read wrote. Only a bridge without linear memory (a unit-test fake) gets `null`, and the read then answers null. */
    const readScratch = (pb: WasmEnginePhysics2D): Float32Array | null => {
      const memory = coreSlot.bridge.getLinearMemory();
      if (memory === null) return null;
      if (readView === null || readView.buffer !== memory.buffer) {
        readView = new Float32Array(memory.buffer, pb.physics_get_read_scratch_ptr(), 3);
      }
      return readView;
    };
    const api: Physics2DAPI = {
      pixelsPerMeter: cfg.pixelsPerMeter,
      isDebugEnabled: () => {
        live();
        return cfg.debug;
      },
      addRigidBody: (
        entityId: EntityId,
        type: BodyKind,
        x?: number,
        y?: number,
        opts: NonNullable<Parameters<Physics2DAPI["addRigidBody"]>[4]> = {},
      ) => {
        const pb = live();
        if (entityIsDead(entityId)) throw new Physics2DStaleEntityError(entityId, "addRigidBody");
        const s = entityIndex(entityId);
        const handle = callPhysicsExport("physics_add_rigid_body", () =>
          pb.physics_add_rigid_body(
            s,
            x,
            y,
            BODY_KIND_CODE[type],
            opts.mass ?? 1.0,
            opts.gravityScale ?? 1.0,
            opts.linearDamping ?? 0.0,
            opts.angularDamping ?? 0.0,
            opts.initialVelocity?.vx ?? 0.0,
            opts.initialVelocity?.vy ?? 0.0,
            opts.ccdEnabled === undefined ? undefined : opts.ccdEnabled ? 1 : 0,
            opts.additionalSolverIterations,
          ),
        );
        if (opts.fixedRotation === true) {
          callPhysicsExport("physics_set_fixed_rotation", () =>
            pb.physics_set_fixed_rotation(s, true),
          );
        }
        if (cfg.debug)
          st.log.debug(
            `addRigidBody entity=${s} type=${type}${x === undefined || y === undefined ? "" : ` x=${x.toFixed(3)} y=${y.toFixed(3)}`} -> handle=${handle}`,
          );
        setOwner(s, entityId, handle);
        st.kindBySlot.set(s, type);
        return handle;
      },
      addBoxCollider: (entityId, hw, hh, opts = {}) => {
        const pb = live();
        const handle = colliderHandle(entityId, "addBoxCollider");
        const layer = maskOf(opts.layer, "layer");
        const mask = maskOf(opts.mask, "mask");
        callPhysicsExport("physics_add_box_collider", () =>
          pb.physics_add_box_collider(
            handle,
            hw,
            hh,
            opts.restitution ?? 0,
            opts.friction ?? 0.5,
            opts.isSensor ? 1 : 0,
            opts.density ?? 1.0,
            layer,
            mask,
            opts.colliderId,
            opts.offsetX,
            opts.offsetY,
            opts.oneWay ? 1 : 0,
          ),
        );
        if (__GWEN_DEV__) warnSuspectCollider(2 * hw, 2 * hh);
      },
      addBallCollider: (entityId, radius, opts = {}) => {
        const pb = live();
        const handle = colliderHandle(entityId, "addBallCollider");
        const layer = maskOf(opts.layer, "layer");
        const mask = maskOf(opts.mask, "mask");
        callPhysicsExport("physics_add_ball_collider", () =>
          pb.physics_add_ball_collider(
            handle,
            radius,
            opts.restitution ?? 0,
            opts.friction ?? 0.5,
            opts.isSensor ? 1 : 0,
            opts.density ?? 1.0,
            layer,
            mask,
            opts.colliderId,
            opts.offsetX,
            opts.offsetY,
          ),
        );
        if (__GWEN_DEV__) warnSuspectCollider(2 * radius, 2 * radius);
      },
      removeBody: (entityId) => {
        const pb = live();
        const slot = entityIndex(entityId);
        if (st.ownerBySlot.get(slot) !== entityId) return;
        callPhysicsExport("physics_remove_rigid_body", () => pb.physics_remove_rigid_body(slot));
        clearOwner(slot);
      },
      hasBody: (entityId) => {
        live();
        return st.ownerBySlot.get(entityIndex(entityId)) === entityId;
      },
      getBodyKind: (entityId) => {
        live();
        const owned = guard(entityId, "getBodyKind");
        return owned === undefined ? undefined : st.kindBySlot.get(owned);
      },
      setKinematicPosition: (entityId, x, y) => {
        const pb = live();
        const owned = guard(entityId, "setKinematicPosition");
        if (owned === undefined) throw noBodyError("setKinematicPosition");
        const kind = st.kindBySlot.get(owned);
        if (kind !== "kinematic") throw notKinematicError("setKinematicPosition", entityId, kind);
        try {
          pb.physics_set_kinematic_position(owned, x, y, 0);
        } catch (err) {
          failExport("physics_set_kinematic_position", err);
        }
      },
      setKinematicPositionWithAngle: (entityId, x, y, angle) => {
        const pb = live();
        const owned = guard(entityId, "setKinematicPositionWithAngle");
        if (owned === undefined) throw noBodyError("setKinematicPositionWithAngle");
        const kind = st.kindBySlot.get(owned);
        if (kind !== "kinematic") {
          throw notKinematicError("setKinematicPositionWithAngle", entityId, kind);
        }
        try {
          pb.physics_set_kinematic_position(owned, x, y, angle);
        } catch (err) {
          failExport("physics_set_kinematic_position", err);
        }
      },
      teleportBody: (entityId, x, y) => {
        const pb = live();
        const owned = guard(entityId, "teleportBody");
        if (owned === undefined) throw noBodyError("teleportBody");
        try {
          pb.physics_teleport_body(owned, x, y);
        } catch (err) {
          failExport("physics_teleport_body", err);
        }
      },
      bulkStepKinematics: (slots, vx, vy, dt) => {
        const pb = live();
        return callPhysicsExport("physics_bulk_step_kinematics", () =>
          pb.physics_bulk_step_kinematics(slots, vx, vy, dt),
        );
      },
      applyImpulse: (entityId, x, y) => {
        const pb = live();
        const owned = guard(entityId, "applyImpulse");
        if (owned === undefined) throw noBodyError("applyImpulse");
        try {
          pb.physics_apply_impulse(owned, x, y);
        } catch (err) {
          failExport("physics_apply_impulse", err);
        }
      },
      setLinearVelocity: (entityId, vx, vy) => {
        const pb = live();
        const owned = guard(entityId, "setLinearVelocity");
        if (owned === undefined) throw noBodyError("setLinearVelocity");
        try {
          pb.physics_set_linear_velocity(owned, vx, vy);
        } catch (err) {
          failExport("physics_set_linear_velocity", err);
        }
      },
      getLinearVelocity: (entityId, out) => {
        const pb = live();
        const owned = guard(entityId, "getLinearVelocity");
        if (owned === undefined) return null;
        let found: boolean;
        try {
          found = pb.physics_read_linear_velocity(owned);
        } catch (err) {
          return failExport("physics_read_linear_velocity", err);
        }
        const cells = found ? readScratch(pb) : null;
        if (cells === null) return null;
        const x = uncheckedAt(cells, 0);
        const y = uncheckedAt(cells, 1);
        if (out === undefined) return { x, y };
        out.x = x;
        out.y = y;
        return out;
      },
      getPosition: (entityId, out) => {
        const pb = live();
        const owned = guard(entityId, "getPosition");
        if (owned === undefined) return null;
        let found: boolean;
        try {
          found = pb.physics_read_position(owned);
        } catch (err) {
          return failExport("physics_read_position", err);
        }
        const cells = found ? readScratch(pb) : null;
        if (cells === null) return null;
        const x = uncheckedAt(cells, 0);
        const y = uncheckedAt(cells, 1);
        const rotation = uncheckedAt(cells, 2);
        if (out === undefined) return { x, y, rotation };
        out.x = x;
        out.y = y;
        out.rotation = rotation;
        return out;
      },
      getSensorState: (entityId, colliderId) => {
        live();
        const owned = guard(entityId, "getSensorState");
        if (owned === undefined) return { contactCount: 0, isActive: false };
        return sensorTracker.read(entityId, colliderId);
      },
      updateSensorState: (entityId, colliderId, active) => {
        live();
        const owned = guard(entityId, "updateSensorState");
        if (owned === undefined) return;
        sensorTracker.update(entityId, colliderId, active);
      },
      getCollisionEventsBatch: (opts) => {
        live();
        return readCollisionEvents(opts?.max);
      },
      getCollisionContacts: (opts) => {
        live();
        const batch = readCollisionEvents(opts?.max);
        return resolveContacts(batch.events);
      },
      /**
       * Update the linear damping coefficient of a dynamic body at runtime.
       * @param entityId - The entity whose body to update.
       * @param damping  - New damping value ≥ 0. 0 = no damping.
       * @throws {GwenError} `PHYSICS2D:BODY_NOT_FOUND` when a live entity has no rigid body.
       */
      setLinearDamping: (entityId, damping) => {
        const pb = live();
        const owned = guard(entityId, "setLinearDamping");
        if (owned === undefined) throw noBodyError("setLinearDamping");
        try {
          pb.physics_set_linear_damping(owned, damping);
        } catch (err) {
          failExport("physics_set_linear_damping", err);
        }
      },

      /**
       * Return all entities whose colliders intersect a circle.
       * @param x      - World-space centre X in world units.
       * @param y      - World-space centre Y in world units.
       * @param radius - Radius in world units.
       * @param opts   - Optional layer filter.
       */
      queryRadius: (x, y, radius, opts) => {
        const pb = live();
        const membership = maskOf(opts?.layer, "layer");
        const filter = maskOf(opts?.mask, "mask");
        return Array.from(
          callPhysicsExport("physics_query_radius", () =>
            pb.physics_query_radius(x, y, radius, membership, filter),
          ),
        ).flatMap((s) => {
          const id = resolveOwner(s);
          return id !== undefined ? [id] : [];
        });
      },

      /**
       * Return all entities whose colliders intersect an axis-aligned rectangle.
       * @param x  - World-space centre X in world units.
       * @param y  - World-space centre Y in world units.
       * @param hw - Half-width in world units.
       * @param hh - Half-height in world units.
       * @param opts - Optional layer filter.
       */
      queryRect: (x, y, hw, hh, opts) => {
        const pb = live();
        const membership = maskOf(opts?.layer, "layer");
        const filter = maskOf(opts?.mask, "mask");
        return Array.from(
          callPhysicsExport("physics_query_rect", () =>
            pb.physics_query_rect(x, y, hw, hh, membership, filter),
          ),
        ).flatMap((s) => {
          const id = resolveOwner(s);
          return id !== undefined ? [id] : [];
        });
      },

      /**
       * Return all entities whose colliders contain the given point.
       * @param x    - World-space X in world units.
       * @param y    - World-space Y in world units.
       * @param opts - Optional layer filter.
       */
      pointQuery: (x, y, opts) => {
        const pb = live();
        const membership = maskOf(opts?.layer, "layer");
        const filter = maskOf(opts?.mask, "mask");
        return Array.from(
          callPhysicsExport("physics_point_query", () =>
            pb.physics_point_query(x, y, membership, filter),
          ),
        ).flatMap((s) => {
          const id = resolveOwner(s);
          return id !== undefined ? [id] : [];
        });
      },
      findPath: (from, to, opts) => {
        const pb = live();
        const cellSize = opts?.cellSize ?? cfg.pixelsPerMeter;
        const count = callPhysicsExport("path_find_2d", () =>
          pb.path_find_2d(from.x, from.y, to.x, to.y, cellSize),
        );
        const ptr = pb.path_get_result_ptr();
        const memory = coreSlot.bridge.getLinearMemory() as WebAssembly.Memory; // boundary: the physics2d variant guard in setup guarantees a linear memory on a real engine
        const view = new Float32Array(memory.buffer, ptr, count * 2);
        const path: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < count; i++) {
          path.push({ x: view[i * 2] ?? 0, y: view[i * 2 + 1] ?? 0 });
        }
        return path;
      },
      loadTilemapPhysicsChunk(chunk, x, y, opts = {}) {
        const pb = live();
        const existing = st.loadedTilemapChunks.get(chunk.key);
        if (existing?.checksum === chunk.checksum) return;
        if (existing) {
          st.tilemapHandleBySlot.delete(tilemapPseudoEntityFromChunkId(existing.chunkId));
          callPhysicsExport("physics_unload_tilemap_chunk_body", () =>
            pb.physics_unload_tilemap_chunk_body(existing.chunkId),
          );
          st.loadedTilemapChunks.delete(chunk.key);
        }
        const chunkId = tilemapChunkIdFromKey(chunk.key);
        const pseudoEntityIndex = tilemapPseudoEntityFromChunkId(chunkId);
        const bodyHandle = callPhysicsExport("physics_load_tilemap_chunk_body", () =>
          pb.physics_load_tilemap_chunk_body(chunkId, pseudoEntityIndex, x, y),
        );
        const pseudoId = createEntityId(pseudoEntityIndex, 0);
        st.tilemapHandleBySlot.set(pseudoEntityIndex, bodyHandle);
        if (!opts.debugNaive) {
          for (const [colliderIndex, collider] of chunk.colliders.entries())
            addPrefabCollider(api, pseudoId, collider, layerRegistry, colliderIndex, 0.5);
        }
        // `dispose` cleared the map: a held service must not leave an entry that a later setup
        // would read as a chunk it already loaded.
        if (st.currentEngine !== null) {
          st.loadedTilemapChunks.set(chunk.key, { chunkId, checksum: chunk.checksum, bodyHandle });
        }
      },
      unloadTilemapPhysicsChunk(key) {
        const pb = live();
        const loaded = st.loadedTilemapChunks.get(key);
        if (!loaded) return;
        st.tilemapHandleBySlot.delete(tilemapPseudoEntityFromChunkId(loaded.chunkId));
        callPhysicsExport("physics_unload_tilemap_chunk_body", () =>
          pb.physics_unload_tilemap_chunk_body(loaded.chunkId),
        );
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

  st.log = host.logger?.child("@gwenjs/physics2d") ?? st.log;
  st.bridge = getWasmBridge();

  if (st.bridge.variant !== "physics2d") {
    throw new GwenError(
      Physics2DErrorCodes.WASM_VARIANT_MISMATCH,
      `Active core variant is "${st.bridge.variant}".`,
      {
        hint: __GWEN_DEV__
          ? 'Pass variant: "physics2d" when initialising WasmBridgeImpl.'
          : undefined,
      },
    );
  }

  st.currentEngine = host;
  const coreSlot = { bridge: st.bridge };
  physicsCoreByEngine.set(host, coreSlot);
  // The glue object stays inside this call. A held service keeps `makeAdapter`'s scope,
  // and a `const` glue there would pin the physics object and the WASM Memory after stop().
  const initPhysicsWorld = (bridge: WasmBridge): void => {
    const pb = physics2dExports(bridge);
    callPhysicsExport("physics_init", () =>
      pb.physics_init(cfg.gravity.x, cfg.gravity.y, cfg.maxEntities, cfg.pixelsPerMeter),
    );
    const accepted = pb.physics_set_max_linear_velocity(cfg.maxLinearVelocity);
    if (accepted === 0) {
      st.log.warn("maxLinearVelocity was refused; the previous cap stays", {
        maxLinearVelocity: cfg.maxLinearVelocity,
      });
    }
    callPhysicsExport("physics_set_quality", () =>
      pb.physics_set_quality(QUALITY_PRESET_CODE[cfg.qualityPreset]),
    );
    pb.physics_set_event_coalescing(cfg.coalesceEvents ? 1 : 0);
    pb.physics_set_global_ccd_enabled(resolveGlobalCcdEnabled(cfg) ? 1 : 0);
    if (__GWEN_DEV__) {
      if (cfg.suspectWarnings) pb.physics_set_transform_checks(1);
    }
  };
  initPhysicsWorld(st.bridge);
  warnSuspectGravity();

  const api = createAPI(coreSlot);
  st.physicsService = api;
  // The sync system's check: two Map reads, no service call. This engine's state is made once
  // and `dispose` only clears these maps, so the maps read here are the ones `st` reads.
  const { ownerBySlot: owners, kindBySlot: kinds } = p2States.get(host);
  registerKinematicBodyCheck(api, (entityId) => {
    const slot = entityIndex(entityId);
    return owners.get(slot) === entityId && kinds.get(slot) === "kinematic";
  });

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
      const stepBridge = st.bridge === null ? undefined : physics2dExports(st.bridge);
      if (stepBridge !== undefined) {
        callPhysicsExport("physics_step", () => stepBridge.physics_step(dt));
        emitDisabledBodies(stepBridge);
        if (__GWEN_DEV__) {
          if (cfg.suspectWarnings) warnTransformOwned(stepBridge);
        }
      }
      st.ownerChangedSinceStep.clear();
    },
    eventView(): { readonly view: DataView; readonly count: number } | undefined {
      const batch = readCollisionEvents();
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
    resolveEntity: resolveOwner,
    resolveSensorId(slot: number, reportedId: number | undefined): number | undefined {
      return processSensorId(st.activeSensors, slot, reportedId);
    },
    onPrefab(entityId, extensions): void {
      const ext = extensions?.physics2d;
      if (!ext) return;

      const slot = entityIndex(entityId);

      api.addRigidBody(entityId, ext.bodyType ?? "dynamic", undefined, undefined, {
        ...(ext.mass !== undefined ? { mass: ext.mass } : {}),
        ...(ext.gravityScale !== undefined ? { gravityScale: ext.gravityScale } : {}),
        ...(ext.linearDamping !== undefined ? { linearDamping: ext.linearDamping } : {}),
        ...(ext.angularDamping !== undefined ? { angularDamping: ext.angularDamping } : {}),
        ...(ext.initialLinearVelocity
          ? {
              initialVelocity: {
                vx: ext.initialLinearVelocity.x,
                vy: ext.initialLinearVelocity.y,
              },
            }
          : {}),
        ...(ext.ccdEnabled !== undefined ? { ccdEnabled: ext.ccdEnabled } : {}),
        ...(ext.additionalSolverIterations !== undefined
          ? { additionalSolverIterations: ext.additionalSolverIterations }
          : {}),
      });

      if (Array.isArray(ext.colliders)) {
        const sensors = new Set<number>();
        for (const [idx, collider] of ext.colliders.entries()) {
          const colliderId = collider.colliderId ?? idx;
          addPrefabCollider(api, entityId, collider, layerRegistry, colliderId, 0);
          if (collider.isSensor) sensors.add(colliderId);
        }
        if (sensors.size > 0) st.activeSensors.set(slot, sensors);
      } else {
        throw new GwenError(
          Physics2DErrorCodes.INVALID_PREFAB_EXTENSION,
          "Prefab extension must declare extensions.physics2d.colliders in v2.",
        );
      }

      if (ext.onCollision) st.entityCollisionCallbacks.set(slot, ext.onCollision);
    },
    onEntityDestroy(entityId): void {
      const slot = entityIndex(entityId);
      const owner = st.ownerBySlot.get(slot);
      // Another live id already owns the slot. Leave its callbacks and body alone.
      if (owner !== undefined && owner !== entityId) return;
      _clearContactCallbacks(entityId);
      const dyingSensors = st.activeSensors.get(slot);
      if (dyingSensors) {
        for (const sensorId of dyingSensors) _clearSensorCallbacks(entityId, sensorId);
      }
      st.entityCollisionCallbacks.delete(slot);
      st.activeSensors.delete(slot);
      if (owner === entityId) st.physicsService?.removeBody(entityId);
    },
    onContacts(contacts): void {
      for (const contact of contacts) {
        const slotA = entityIndex(contact.entityA);
        const slotB = entityIndex(contact.entityB);
        st.entityCollisionCallbacks.get(slotA)?.(contact.entityA, contact.entityB, contact);
        st.entityCollisionCallbacks.get(slotB)?.(contact.entityB, contact.entityA, contact);
      }
    },
    dispose(): void {
      clearEngineContacts(host);
      clearEngineSensors(host);
      packedEvents.view = new DataView(new ArrayBuffer(0));
      packedEvents.count = 0;
      const state = p2States.peek(host);
      if (state !== undefined) {
        state.collisionEvents?.dispose();
        state.collisionEvents = null;
        state.physicsService = null;
        state.currentEngine = null;
        state.entityCollisionCallbacks.clear();
        state.activeSensors.clear();
        state.ownerBySlot.clear();
        state.ownerByHandle.clear();
        state.kindBySlot.clear();
        state.handleBySlot.clear();
        state.tilemapHandleBySlot.clear();
        state.ownerChangedSinceStep.clear();
        state.loadedTilemapChunks.clear();
        state.cachedCollisionBatch = null;
        if (__GWEN_DEV__) suspectColliderWarned.delete(state);
        state.bridge = null;
      }
    },
  };
}

/**
 * GWEN plugin providing 2D rigid-body physics via Rapier2D integrated in the core WASM.
 *
 * @throws {GwenError} PHYSICS2D:WASM_VARIANT_MISMATCH
 */
export const Physics2DPlugin = createPhysicsPlugin("@gwenjs/physics2d", "physics2d", makeAdapter, {
  defaults: physics2dDefaults,
  validate: checkPhysics2DConfig,
});

export const Physics2D = Physics2DPlugin;
export function physics2D(config: Physics2DConfig = {}) {
  return Physics2DPlugin(config);
}
