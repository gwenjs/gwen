/**
 * @fileoverview Shared mutable state container for the Physics3D plugin.
 *
 * All sub-modules receive a reference to this context object, which holds the
 * Maps, Sets, and scalar flags that were previously local variables inside the
 * Physics3DPlugin closure. One context is created per engine.
 */

import type { EntityId, GwenPluginEngine, MemoryView } from "@gwenjs/schema";
import type { Vec3 } from "@gwenjs/math";
import type { CollisionBits, createPhysicsPlugin, OwnerLookup } from "@gwenjs/physics-core";
import type { IGwenLogger as GwenLogger } from "@gwenjs/schema";
import type { Physics3DBodyHandle, Physics3DBodyState } from "../types/bodies";
import type { Physics3DColliderOptions } from "../types/colliders";
import type { CollisionContact } from "../types/events";
import type {
  Pathfinding3DOptions,
  RaycastOpts,
  RaycastSlotResult,
  ShapeCastOpts,
  ShapeCastSlotResult,
  OverlapOpts,
  OverlapSlotResult,
} from "../types/joints";
import type { Physics3DWasmBridge } from "./bridge";
import type { Physics3DSurface } from "./wasm-surface";
import type { EncodedShape } from "./spatial-calls";

/** Normalised config type returned by `normalizePhysics3DConfig`. */
export type NormalisedConfig = ReturnType<typeof import("../config").normalizePhysics3DConfig>;

/** A mesh built from a baked url or in the worker, for one collider of one body. */
export interface BvhLoad {
  readonly colliderId: number;
  readonly ac: AbortController;
  readonly ready: Promise<void>;
  readonly reject: (err: unknown) => void;
  /** The body at the start. A late result for another one adds nothing. */
  readonly body: Physics3DBodyHandle | undefined;
  /** The collider is in the world: Rust takes its changes. */
  landed: boolean;
}

/** The key of a load: a collider id names one collider of one body only. */
export function bvhKey(slot: number, colliderId: number): string {
  return `${slot}:${colliderId}`;
}

/** What `createPhysicsPlugin` hands to its adapter. */
export type AdapterContext = Parameters<Parameters<typeof createPhysicsPlugin>[2]>[2];

/**
 * Shared mutable state for the Physics3D plugin.
 *
 * Fields are public so sub-modules can read/write them freely. This is an
 * intentional design choice — the context lives inside the plugin closure and
 * is never exposed to user code.
 */
export interface PluginContext {
  /** Keeps what `contact.otherGroup` reads. `makeAdapter` sets it. */
  group: AdapterContext["group"];
  // ── Configuration ──────────────────────────────────────────────────────────
  cfg: NormalisedConfig;
  layerRegistry: CollisionBits;

  // ── Plugin lifecycle flags ─────────────────────────────────────────────────
  ready: boolean;
  _variant: "light" | "physics2d" | "physics3d";
  stepFn: ((delta: number) => void) | null;
  nextBodyId: number;
  backendMode: "wasm" | "local";
  wasmBridge: Physics3DWasmBridge | null;
  /**
   * Core bridge for this engine. Teardown does not clear it.
   * Null before setup. The bulk kinematic steps, the step function, the collision
   * and CC views, and `emitDisabledBodies` read the glue from it per call.
   * Other methods use `wasmBridge`.
   */
  coreBridge: Physics3DSurface | null;
  bridgeRuntime: Physics3DSurface | null;
  _engine: GwenPluginEngine | null;
  /**
   * The engine this adapter was built for. Collider ids and the BVH cache read it.
   * Set by {@link createPluginContext}. Never absent.
   */
  readonly serviceEngine: GwenPluginEngine;
  log: GwenLogger;

  // ── Body registry ──────────────────────────────────────────────────────────
  bodyByEntity: Map<number, Physics3DBodyHandle>;
  /** The bodies built from an actor record: they weigh their `mass`, not their solids. */
  recordBodies: WeakSet<Physics3DBodyHandle>;
  /** Owner of each body slot. A view of `bodyByEntity`: one record, so the two never disagree. */
  readonly ownerBySlot: OwnerLookup;
  stateByEntity: Map<number, Physics3DBodyState>;
  /** Slots whose owner was set or cleared after the last physics step. */
  ownerChangedSinceStep: Set<number>;
  /** Owner at the last step of each slot changed since. */
  steppedOwners: Map<number, EntityId>;
  /** The same, one step older: the owners the removed colliders of the last step's events had. */
  removedOwners: Map<number, EntityId>;

  /** Actors in their factory with a declared body: a service call builds it. */
  pending: Map<EntityId, { build(): void; shaped?: boolean }>; // `shaped`: dev, a bulk call.

  // ── Collider registry ──────────────────────────────────────────────────────
  localColliders: Map<number, Physics3DColliderOptions[]>;
  /** Loads by `bvhKey`, in the order they started. `dispose()` settles each one through `reject`. */
  _pendingBvhLoads: Map<string, BvhLoad>;

  // ── Sensor state ───────────────────────────────────────────────────────────
  /** Collider ids created as sensors, keyed by entity slot. */
  activeSensors: Map<number, Set<number>>;

  // ── Collision callbacks ────────────────────────────────────────────────────

  // ── Frame contacts ─────────────────────────────────────────────────────────
  currentFrameContacts: ReadonlyArray<CollisionContact>;
  /** The contacts of the last step, built at the first call. Unset until its dispatch. */
  readContacts?: (() => ReadonlyArray<CollisionContact>) | undefined;
  /**
   * Local backend: each pair overlapping at the last read, by pair key: its two bodies, and
   * whether one collider is a sensor. The end of the pair reads it: its colliders may be gone.
   */
  previousLocalContactKeys: Map<
    string,
    readonly [Physics3DBodyHandle, Physics3DBodyHandle, boolean]
  >;

  // ── WASM event buffer ──────────────────────────────────────────────────────
  collisionEvents: MemoryView<"dataview"> | null;
  lastFrameEventCount: number;
  /** Dev only. `PHYSICS3D:COLLISION_EVENTS_DROPPED` logs once per engine state. */
  droppedEventsWarned?: boolean;
  /** Dev only. The kinds of shape `PHYSICS3D:DENSITY_IGNORED` has logged. */
  densityWarned?: Set<string>;

  // ── Local simulation state ─────────────────────────────────────────────────
  localForces: Map<number, { x: number; y: number; z: number }>;
  localTorques: Map<number, { x: number; y: number; z: number }>;
  localAxisLocks: Map<
    number,
    { tx: boolean; ty: boolean; tz: boolean; rx: boolean; ry: boolean; rz: boolean }
  >;
  localSleeping: Set<number>;
  localGravityScales: Map<number, number>;

  // ── Character Controller ───────────────────────────────────────────────────
  ccRegistrations: Map<number, { slotIndex: number; entityIndex: number }>;
  ccState: MemoryView<"f32"> | null;
  _emittedCCLocalWarning: boolean;

  // ── Raycast slots ──────────────────────────────────────────────────────────
  nextRaycastSlotId: number;
  raycastSlots: Map<
    number,
    { opts: RaycastOpts; result: RaycastSlotResult; groups: number | undefined }
  >;

  // ── Shape-cast slots ───────────────────────────────────────────────────────
  nextShapeCastSlotId: number;
  shapeCastSlots: Map<
    number,
    {
      opts: ShapeCastOpts;
      result: ShapeCastSlotResult;
      shape: EncodedShape;
      groups: number | undefined;
    }
  >;

  // ── Overlap slots ──────────────────────────────────────────────────────────
  nextOverlapSlotId: number;
  overlapSlots: Map<
    number,
    {
      opts: OverlapOpts;
      result: OverlapSlotResult;
      shape: EncodedShape;
      groups: number | undefined;
    }
  >;
  overlapScratch: MemoryView<"u32"> | null;
  overlapScratchPtr: number;

  // ── Pathfinding ────────────────────────────────────────────────────────────
  _localNavGrid: Pathfinding3DOptions | null;

  // ── Shared constants / scratch buffers ─────────────────────────────────────
  ZERO_VEC3: Vec3;
  _castU32: Uint32Array;
  _castF32: Float32Array;
  _slotsBuffer: number[];

  // ── Constants ──────────────────────────────────────────────────────────────
  readonly MAX_RAYCAST_SLOTS: number;
  readonly CC_STATE_STRIDE: number;
  readonly MAX_SHAPECAST_SLOTS: number;
  readonly MAX_OVERLAP_SLOTS: number;
  readonly MAX_COMPOSABLE_OVERLAP_RESULTS: number;
}

/** By service: the context its actor body encoder writes to. The plugin sets it. @internal */
export const bodySeams = new WeakMap<object, PluginContext>();

/**
 * Create a fresh {@link PluginContext} with the given normalised config.
 */
export function createPluginContext(
  cfg: NormalisedConfig,
  layerRegistry: CollisionBits,
  engine: GwenPluginEngine,
  group: AdapterContext["group"] = () => {},
): PluginContext {
  const bodyByEntity = new Map<number, Physics3DBodyHandle>();
  const _castU32 = new Uint32Array(1);
  const _castF32 = new Float32Array(_castU32.buffer);

  return {
    cfg,
    layerRegistry,
    group,

    ready: false,
    _variant: "light",
    stepFn: null,
    nextBodyId: 1,
    backendMode: "local",
    wasmBridge: null,
    coreBridge: null,
    bridgeRuntime: null,
    _engine: null,
    serviceEngine: engine,
    log: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child() {
        return this;
      },
    },

    bodyByEntity,
    recordBodies: new WeakSet(),
    ownerBySlot: { get: (slot) => bodyByEntity.get(slot)?.entityId },
    stateByEntity: new Map(),
    ownerChangedSinceStep: new Set(),
    steppedOwners: new Map(),
    removedOwners: new Map(),

    pending: new Map(),

    localColliders: new Map(),
    _pendingBvhLoads: new Map(),

    activeSensors: new Map(),

    currentFrameContacts: [],
    previousLocalContactKeys: new Map(),

    collisionEvents: null,
    lastFrameEventCount: 0,

    localForces: new Map(),
    localTorques: new Map(),
    localAxisLocks: new Map(),
    localSleeping: new Set(),
    localGravityScales: new Map(),

    ccRegistrations: new Map(),
    ccState: null,
    _emittedCCLocalWarning: false,

    nextRaycastSlotId: 0,
    raycastSlots: new Map(),

    nextShapeCastSlotId: 0,
    shapeCastSlots: new Map(),

    nextOverlapSlotId: 0,
    overlapSlots: new Map(),
    overlapScratch: null,
    overlapScratchPtr: 0,

    _localNavGrid: null,

    ZERO_VEC3: { x: 0, y: 0, z: 0 },
    _castU32,
    _castF32,
    _slotsBuffer: [],

    MAX_RAYCAST_SLOTS: 64,
    CC_STATE_STRIDE: 5,
    MAX_SHAPECAST_SLOTS: 64,
    MAX_OVERLAP_SLOTS: 64,
    MAX_COMPOSABLE_OVERLAP_RESULTS: 16,
  };
}
