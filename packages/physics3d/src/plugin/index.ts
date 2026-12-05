import {
  createPhysicsPlugin,
  type PhysicsAdapter,
  type PhysicsSensorTracker,
} from "@gwenjs/physics-core";
import { engineContext, getWasmBridge, reportRejectedHook } from "@gwenjs/core/internal";
import { createEngineLocal, useEngine } from "@gwenjs/core";
import type { GwenEngine } from "@gwenjs/core";

import type {
  Physics3DAPI,
  Physics3DConfig,
  CollisionContact,
  Physics3DPrefabExtension,
} from "../types";

import {
  DEFAULT_PHYSICS3D_CONFIG,
  normalizePhysics3DConfig,
  buildLayerRegistry,
  QUALITY_PRESET_CODE,
  readGravityAxis,
} from "../config";

import type { Physics3DBridgeRuntime, Physics3DWasmBridge } from "./bridge";
import { clearOwnerChanges, entitySlot, guardOwned, ownerEntityId } from "./entity-owner";
import { createPluginContext, type PluginContext } from "./plugin-context";

// ─── Sub-module imports ────────────────────────────────────────────────────────

import {
  createBody,
  removeBody,
  hasBody,
  advanceLocalState,
  getBodyKind,
  setBodyKind,
  getBodyState,
  setBodyState,
  createApplyImpulse,
  createApplyAngularImpulse,
  createApplyTorque,
  createGetLinearVelocity,
  createSetLinearVelocity,
  createGetAngularVelocity,
  createSetAngularVelocity,
  createSetKinematicPosition,
} from "./body-management";

import {
  addColliderImpl,
  createAddCollider,
  createRemoveCollider,
  createRebuildMeshCollider,
  createBulkSpawnStaticBoxes,
  createAddCompoundCollider,
} from "./collider-management";

import { createGetSensorState, createUpdateSensorState } from "./sensor-management";

import { detectLocalCollisions, readWasmEventView } from "./collision-events";
import { copyWasmEvents, createStagedEventBuffer, encodeLocalEvents } from "./event-staging";

import { createJointMethods } from "./joint-management";

import { createForcesAndConstraints } from "./forces-and-constraints";

import { createCharacterControllerMethods } from "./character-controller";

import { releaseOverlapScratch } from "./overlap-scratch";
import { createSpatialQueryMethods } from "./spatial-queries";

import { createPathfindingMethods } from "./pathfinding-service";
import { callPhysics3DExport, mapPhysics3DError } from "./wasm-errors";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { Physics3DErrorCodes } from "../errors/codes";

function disabledBodyReason(code: number): "non-finite" | "out-of-bounds" | "velocity" | undefined {
  if (code === 0) return "non-finite";
  if (code === 1) return "out-of-bounds";
  if (code === 2) return "velocity";
  return undefined;
}

/** Registry lookup only. A slot with no body is skipped. */
function emitDisabledBodies(ctx: PluginContext): void {
  const core = ctx.coreBridge;
  if (core === null) return;
  const bridge = core.getPhysicsBridge();
  const take = bridge.physics3d_take_disabled_slots;
  if (typeof take !== "function") return;
  const raw = take.call(bridge);
  const engine = ctx._engine;
  if (engine === null) return;
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const slot = raw[index];
    const code = raw[index + 1];
    if (slot === undefined || code === undefined) continue;
    const reason = disabledBodyReason(code);
    if (reason === undefined) continue;
    const entity = ctx.bodyByEntity.get(slot)?.entityId;
    if (entity === undefined) continue;
    reportRejectedHook(
      engine,
      "@gwenjs/physics3d",
      "physics3d:body-disabled",
      engine.hooks.callHook("physics3d:body-disabled", { entity, reason }),
    );
  }
}

// ─── Plugin implementation ──────────────────────────────────────────────────────

const physics3dDefaults: Physics3DConfig = DEFAULT_PHYSICS3D_CONFIG;

/**
 * One engine's 3D adapter.
 * The shared plugin owns the engine hooks (`packages/physics-core/src/plugin.ts:92`).
 */
function makeAdapter(
  engine: GwenEngine,
  config: Readonly<Physics3DConfig>,
  adapterCtx: { readonly sensors: PhysicsSensorTracker },
): PhysicsAdapter<"3d", Physics3DAPI> {
  const real = useEngine("Physics3DPlugin.setup");
  const sensors = adapterCtx.sensors;
  /** One core bridge per engine. Teardown does not delete the entry. */
  const coreByEngine = new WeakMap<GwenEngine, Physics3DBridgeRuntime>();

  /**
   * Glue for this call, or null when this engine has no core bridge yet.
   * A disposed bridge throws `CORE:ENGINE_DISPOSED` instead of returning null.
   */
  function physicsForCall(): Physics3DWasmBridge | null {
    const engine = engineContext.tryUse();
    if (engine === undefined || engine === null) return null;
    const core = coreByEngine.get(engine);
    if (core === undefined) return null;
    return core.getPhysicsBridge();
  }

  const contexts = createEngineLocal(() => {
    const cfg = normalizePhysics3DConfig(config);
    const layerRegistry = buildLayerRegistry(cfg.layers);
    return createPluginContext(cfg, layerRegistry);
  });
  // One adapter per engine (`packages/physics-core/src/plugin.ts:89`). Weak so this
  // lookup does not keep that engine after teardown drops the adapter
  // (`packages/physics-core/src/plugin.ts:173`).
  let cachedEngine: WeakRef<GwenEngine> | null = null;
  let cachedContext: WeakRef<PluginContext> | null = null;
  function contextNow(): PluginContext {
    const current = engineContext.tryUse() ?? null;
    const hit = cachedContext?.deref();
    if (hit && current !== null && current === cachedEngine?.deref()) return hit;
    const next = contexts.use();
    const owner = engineContext.tryUse() ?? null;
    cachedContext = new WeakRef(next);
    cachedEngine = owner ? new WeakRef(owner) : null;
    return next;
  }
  const target = {} as PluginContext; // boundary: the proxy target is an empty placeholder; every get and set below goes to the context of the current engine, so no field of the target is ever read
  const ctx = new Proxy<PluginContext>(target, {
    get(_target, prop) {
      if (prop === "_own") return contextNow;
      return Reflect.get(contextNow(), prop);
    },
    set(_target, prop, value) {
      return Reflect.set(contextNow(), prop, value);
    },
  });

  /** Service calls keep this engine current, even when the caller is outside `run`. */
  function bindToEngine<T extends object>(engine: GwenEngine, api: T): T {
    const bound = new Map<PropertyKey, unknown>();
    return new Proxy(api, {
      get(target, prop, receiver) {
        const hit = bound.get(prop);
        if (hit !== undefined) return hit;
        const value: unknown = Reflect.get(target, prop, receiver);
        if (typeof value !== "function") return value;
        const fn = (...args: unknown[]): unknown => {
          const previous = engineContext.tryUse() ?? undefined;
          engineContext.set(engine, true);
          try {
            return Reflect.apply(value, target, args);
          } finally {
            if (engineContext.tryUse() === engine) {
              if (previous !== undefined) engineContext.set(previous, true);
              else engineContext.unset();
            }
          }
        };
        bound.set(prop, fn);
        return fn;
      },
    });
  }

  // ─── Build bound API methods from sub-modules ──────────────────────────────

  const _createBody = (entityId: EntityId, options = {}) =>
    createBody(ctx, entityId, options, (eid, opts) => addColliderImpl(ctx, eid, opts));

  const _removeBody = (entityId: EntityId) => removeBody(ctx, entityId);
  const _hasBody = (entityId: EntityId) => hasBody(ctx, entityId);

  const _getBodyKind = getBodyKind(ctx);
  const _setBodyKind = setBodyKind(ctx);
  const _getBodyState = getBodyState(ctx);
  const _setBodyState = setBodyState(ctx);
  const _applyImpulse = createApplyImpulse(ctx);
  const _applyAngularImpulse = createApplyAngularImpulse(ctx);
  const _applyTorque = createApplyTorque(ctx);
  const _getLinearVelocity = createGetLinearVelocity(ctx);
  const _setLinearVelocity = createSetLinearVelocity(ctx);
  const _getAngularVelocity = createGetAngularVelocity(ctx);
  const _setAngularVelocity = createSetAngularVelocity(ctx);
  const _setKinematicPosition = createSetKinematicPosition(ctx);

  const _addCollider = createAddCollider(ctx);
  const _removeCollider = createRemoveCollider(ctx);
  const _rebuildMeshCollider = createRebuildMeshCollider(ctx);
  const _bulkSpawnStaticBoxes = createBulkSpawnStaticBoxes(ctx);
  const _addCompoundCollider = createAddCompoundCollider(ctx);

  const _getSensorState = createGetSensorState(ctx, sensors);
  const _updateSensorState = createUpdateSensorState(ctx, sensors);

  const jointMethods = createJointMethods(ctx);
  const forceMethods = createForcesAndConstraints(ctx);
  const ccMethods = createCharacterControllerMethods(ctx);
  const spatialMethods = createSpatialQueryMethods(ctx);
  const pathMethods = createPathfindingMethods(ctx);

  // ─── Service object ───────────────────────────────────────────────────────

  const service: Physics3DAPI = {
    isReady: () => ctx.ready,
    variant: () => ctx._variant,

    step: (deltaSeconds: number) => {
      if (!ctx.stepFn) {
        throw new GwenError(
          Physics3DErrorCodes.NOT_INITIALIZED,
          "step() called before plugin initialization.",
        );
      }
      ctx.stepFn(deltaSeconds);
      if (deltaSeconds > 0 && ctx.backendMode === "local") {
        advanceLocalState(ctx, deltaSeconds);
      }
      clearOwnerChanges(ctx);
    },

    createBody: _createBody,
    removeBody: _removeBody,
    hasBody: _hasBody,
    getBodyKind: _getBodyKind,
    setBodyKind: _setBodyKind,
    getBodyState: _getBodyState,
    setBodyState: _setBodyState,
    applyImpulse: _applyImpulse,
    applyAngularImpulse: _applyAngularImpulse,
    applyTorque: _applyTorque,
    getLinearVelocity: _getLinearVelocity,
    setLinearVelocity: _setLinearVelocity,
    getAngularVelocity: _getAngularVelocity,
    setAngularVelocity: _setAngularVelocity,
    setKinematicPosition: _setKinematicPosition,
    bulkStepKinematics: (slots, vx, vy, vz, dt) => {
      const pb = physicsForCall();
      if (pb === null || ctx.wasmBridge === null) return 0;
      return callPhysics3DExport(ctx, "physics3d_bulk_step_kinematics", () =>
        pb.physics3d_bulk_step_kinematics(slots, vx, vy, vz, dt),
      );
    },
    bulkStepKinematicRotations: (slots, wx, wy, wz, dt) => {
      const pb = physicsForCall();
      if (pb === null || ctx.wasmBridge === null) return 0;
      return callPhysics3DExport(ctx, "physics3d_bulk_step_kinematic_rotations", () =>
        pb.physics3d_bulk_step_kinematic_rotations(slots, wx, wy, wz, dt),
      );
    },
    addCollider: _addCollider,
    removeCollider: _removeCollider,
    rebuildMeshCollider: _rebuildMeshCollider,
    bulkSpawnStaticBoxes: _bulkSpawnStaticBoxes,
    addCompoundCollider: _addCompoundCollider,
    getSensorState: _getSensorState,
    updateSensorState: _updateSensorState,

    _getBvhLoadState: (colliderId: number) => {
      const pending = ctx._pendingBvhLoads.get(colliderId);
      if (!pending) return null;
      return {
        ready: pending.ready,
        abort: () => pending.ac.abort(),
      };
    },

    getCollisionContacts: (opts) =>
      opts?.max !== undefined
        ? ctx.currentFrameContacts.slice(0, opts.max)
        : ctx.currentFrameContacts,

    getCollisionEventMetrics: () => ({ eventCount: ctx.lastFrameEventCount }),

    getBodySnapshot: (entityId) => {
      const owned = guardOwned(ctx, entityId, "getBodySnapshot");
      if (!owned) return undefined;
      const state = _getBodyState(entityId);
      return {
        entityId: owned.eid,
        position: state?.position ?? null,
        rotation: state?.rotation ?? null,
        linearVelocity: state?.linearVelocity ?? null,
        angularVelocity: state?.angularVelocity ?? null,
      };
    },

    getBodyCount: () => ctx.bodyByEntity.size,

    isDebugEnabled: () => ctx.cfg.debug,

    // Joint methods
    ...jointMethods,

    // Force, gravity, axis-lock, sleep methods
    ...forceMethods,

    // Pathfinding
    ...pathMethods,

    // Spatial queries
    ...spatialMethods,

    // Character controller
    ...ccMethods,
  };

  // ─── Init, then the adapter ───────────────────────────────────────────────────

  ctx._engine = real;
  ctx.log = engine.logger?.child("@gwenjs/physics3d") ?? ctx.log;
  const bridge = getWasmBridge() as Physics3DBridgeRuntime; // boundary: core types the bridge as WasmBridge, whose getPhysicsBridge returns a 2D|3D union; Physics3DBridgeRuntime is this package's view of the same object, and its variant is checked on the next lines
  ctx._variant = bridge.variant;
  // Same object as coreBridge. Teardown clears bridgeRuntime, not coreBridge.
  ctx.bridgeRuntime = bridge;

  if (ctx._variant !== "physics3d") {
    throw new GwenError(
      Physics3DErrorCodes.WASM_VARIANT_MISMATCH,
      `Active core variant is "${ctx._variant}".`,
      {
        hint: __GWEN_DEV__
          ? 'Pass variant: "physics3d" when initialising WasmBridgeImpl.'
          : undefined,
      },
    );
  }

  ctx.coreBridge = bridge;
  coreByEngine.set(real, bridge);

  const pb = bridge.getPhysicsBridge();

  if (typeof pb.physics3d_init !== "function") {
    throw new GwenError(
      Physics3DErrorCodes.WASM_VARIANT_MISMATCH,
      "physics3d_init() is not available in the current WASM exports.",
    );
  }

  pb.physics3d_init(
    readGravityAxis(ctx.cfg.gravity, "x"),
    readGravityAxis(ctx.cfg.gravity, "y"),
    readGravityAxis(ctx.cfg.gravity, "z"),
    ctx.cfg.maxEntities,
  );

  if (typeof pb.physics3d_set_max_linear_velocity === "function") {
    const setCap = pb.physics3d_set_max_linear_velocity;
    const accepted = setCap.call(pb, ctx.cfg.maxLinearVelocity);
    if (accepted === 0) {
      ctx.log.warn("[Physics3D] maxLinearVelocity was refused; the previous cap stays", {
        maxLinearVelocity: ctx.cfg.maxLinearVelocity,
      });
    }
  }

  if (typeof pb.physics3d_set_quality === "function") {
    const setQuality = pb.physics3d_set_quality;
    callPhysics3DExport(ctx, "physics3d_set_quality", () =>
      setQuality.call(pb, QUALITY_PRESET_CODE[ctx.cfg.qualityPreset]),
    );
  }

  if (typeof pb.physics3d_set_event_coalescing === "function") {
    const setCoalescing = pb.physics3d_set_event_coalescing;
    callPhysics3DExport(ctx, "physics3d_set_event_coalescing", () =>
      setCoalescing.call(pb, ctx.cfg.coalesceEvents),
    );
  }

  // One step per frame: read the glue here, no closure over it. A rejected step leaves
  // `engine:before-update` through the existing hook-error path.
  const canStep = typeof pb.physics3d_step === "function";
  ctx.stepFn = canStep
    ? (delta: number): void => {
        const live = ctx.coreBridge?.getPhysicsBridge();
        const step = live?.physics3d_step;
        if (live === undefined || typeof step !== "function") return;
        try {
          step.call(live, delta);
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_step");
        }
      }
    : null;

  // Detect WASM backend: if physics3d_add_body is exported, delegate to Rapier3D
  if (typeof pb.physics3d_add_body === "function") {
    ctx.backendMode = "wasm";
    ctx.wasmBridge = pb;

    const ccSabPtr = pb.physics3d_get_cc_sab_ptr();
    if (ccSabPtr > 0) {
      ctx.ccState = engine.memory.view({
        name: "physics3d:cc-state",
        type: "f32",
        ptr: () => ctx.coreBridge?.getPhysicsBridge().physics3d_get_cc_sab_ptr() ?? 0,
        // `pb` is the core's glue engine: one object from init to dispose.
        length: () => pb.physics3d_get_max_cc_entities() * ctx.CC_STATE_STRIDE,
      });
    }
  }

  ctx.ready = true;

  if (ctx.cfg.debug) {
    ctx.log.debug(`Initialized. Backend=${ctx.backendMode} quality=${ctx.cfg.qualityPreset}`);
  }

  const staged = createStagedEventBuffer();
  const api = bindToEngine(real, service);

  return {
    dim: "3d",
    api,
    eventLayout: { stride: 16, idWidth: 2 },
    step(dt: number): void {
      if (!ctx.ready || !ctx.stepFn) return;
      ctx.stepFn(dt);
      emitDisabledBodies(ctx);
      if (ctx.backendMode === "local") {
        advanceLocalState(ctx, dt);
      }
      clearOwnerChanges(ctx);
    },
    eventView(): { readonly view: DataView; readonly count: number } {
      ctx.currentFrameContacts = [];
      if (ctx.backendMode === "wasm") {
        const read = readWasmEventView(ctx);
        if (read === undefined) {
          staged.count = 0;
          return staged;
        }
        copyWasmEvents(staged, read.view, read.count);
        const live = ctx.coreBridge?.getPhysicsBridge();
        try {
          live?.physics3d_consume_events();
        } catch (err: unknown) {
          throw mapPhysics3DError(ctx, err, "physics3d_consume_events");
        }
        ctx.lastFrameEventCount = read.count;
        return staged;
      }
      const local = detectLocalCollisions(ctx);
      encodeLocalEvents(staged, local);
      ctx.lastFrameEventCount = local.length;
      return staged;
    },
    resolveEntity(slot: number) {
      return ownerEntityId(ctx, slot);
    },
    resolveSensorId(_slot: number, reportedId: number | undefined): number | undefined {
      return reportedId;
    },
    onPrefab(entityId, extensions): void {
      const ext = extensions?.physics3d as Physics3DPrefabExtension | undefined; // boundary: GwenPrefabExtensions is an open unknown index signature filled by user prefabs; physics3d adds no typed key
      if (!ext?.body) return;
      _createBody(entityId, ext.body);
      if (ext.onCollision) {
        ctx.entityCollisionCallbacks.set(entitySlot(entityId), ext.onCollision);
      }
    },
    onEntityDestroy(entityId): void {
      const slot = entitySlot(entityId);
      const handle = ctx.bodyByEntity.get(slot);
      const owner = handle?.entityId;
      // Another live id already owns the slot. Leave its callbacks and body alone.
      if (owner !== undefined && owner !== entityId) return;
      ctx.entityCollisionCallbacks.delete(slot);
      ctx.activeSensors.delete(slot);
      if (owner === entityId) _removeBody(entityId);
    },
    onContacts(contacts: ReadonlyArray<CollisionContact>): void {
      ctx.currentFrameContacts = contacts;
      for (const contact of contacts) {
        const slotA = entitySlot(contact.entityA);
        const slotB = entitySlot(contact.entityB);
        ctx.entityCollisionCallbacks.get(slotA)?.(contact.entityA, contact.entityB, contact);
        ctx.entityCollisionCallbacks.get(slotB)?.(contact.entityB, contact.entityA, contact);
      }
    },
    dispose(): void {
      // A load still in flight can never land in this engine: end it with a typed error.
      for (const pending of ctx._pendingBvhLoads.values()) {
        pending.reject(
          new GwenError(
            Physics3DErrorCodes.NOT_INITIALIZED,
            "The physics3d engine was disposed before the BVH load ended.",
          ),
        );
      }
      ctx.ready = false;
      ctx.stepFn = null;
      ctx.backendMode = "local";
      ctx.wasmBridge = null;
      ctx.bridgeRuntime = null;
      ctx._engine = null;
      ctx.collisionEvents?.dispose();
      ctx.collisionEvents = null;
      ctx.ccState?.dispose();
      ctx.ccState = null;
      ctx.bodyByEntity.clear();
      ctx.ccRegistrations.clear();
      ctx.stateByEntity.clear();
      ctx.localColliders.clear();
      ctx.activeSensors.clear();
      ctx.entityCollisionCallbacks.clear();
      ctx.currentFrameContacts = [];
      ctx.lastFrameEventCount = 0;
      ctx.previousLocalContactKeys.clear();
      ctx.ownerChangedSinceStep.clear();
      staged.count = 0;
      // Drop the per-call cache: the next call resolves the engine again.
      cachedEngine = null;
      cachedContext = null;
      // Last: freeing the buffer can throw, and nothing above may be skipped by it.
      releaseOverlapScratch(ctx);
    },
  };
}

/**
 * GWEN plugin providing 3D rigid-body physics via Rapier3D integrated in the
 * core WASM. Falls back to a deterministic TypeScript simulation when the WASM
 * physics3d variant is not loaded (e.g. during tests).
 */
export const Physics3DPlugin = createPhysicsPlugin("@gwenjs/physics3d", "physics3d", makeAdapter, {
  defaults: physics3dDefaults,
});
