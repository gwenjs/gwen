/**
 * @file WASM bridge type contracts.
 *
 * Extracted from wasm-bridge.ts — all exported interfaces and type aliases
 * used by consumers of the WasmBridge API. These are erased at compile time
 * and have no impact on V8 inlining of the implementation in wasm-bridge.ts.
 */

import type { EntityId } from "../engine/engine-api";
import type { GwenCoreBuildName, WasmEngineBase, WasmEntityId } from "@gwenjs/schema";
import type { GlueContract } from "./wasm-contract.js";
import type { WasmInstanceMode } from "./wasm-instance-provider.js";

// ─── Core variant ───────────────────────────────────────────────────────────

/**
 * Name of a core WASM build: `"light"` (the minimal ECS core, default), or any name a module
 * declares in `meta.coreBuild.id`. One definition, shared with the schema.
 */
export type CoreVariant = GwenCoreBuildName;

// ─── WASM entity handle and engine base ─────────────────────────────────────

// Declared once in `@gwenjs/schema`. Core re-exports them from this entry.
export type { WasmEngineBase, WasmEntityId };

// ─── WASM core module interface ─────────────────────────────────────────────

/** Minimal interface for the wasm-bindgen generated gwen_core module */
export interface GwenCoreWasm {
  Engine: {
    new (maxEntities: number): WasmEngine;
  };
  /**
   * The WASM linear memory exported by gwen-core.
   *
   * wasm-bindgen always exports the memory object as `wasm.memory` on the
   * generated glue module. We expose it here so the TypeScript layer can:
   *   1. Build `DataView` / `TypedArray` views for debug tools.
   *   2. Detect `memory.grow()` events: when Rust allocates enough to
   *      trigger a grow, the underlying `ArrayBuffer` is replaced. Any
   *      previously constructed JS views become "detached".
   *      `getLinearMemory()` returns the live `WebAssembly.Memory`.
   *      A view kept across a WASM call must go through `engine.memory.view`:
   *      `.array` rebuilds when `byteLength === 0`. Do not cache the buffer.
   */
  memory?: WebAssembly.Memory;
}

// ─── WASM engine base interface ─────────────────────────────────────────────

// ─── Combined WASM engine type ──────────────────────────────────────────────

/**
 * Runtime engine contract: the base exports, present on every variant.
 * A plugin reads its own exports through `useWasmSurface` from `@gwenjs/core/bridge`.
 */
export type WasmEngine = WasmEngineBase;

// ─── Glue factory module ────────────────────────────────────────────────────

/** One wasm-bindgen glue state. `initSync` instantiates `module`. */
export interface GwenCoreGlueInstance {
  readonly Engine: new (maxEntities: number) => WasmEngine;
  initSync(input: { module: WebAssembly.Module }): { memory: WebAssembly.Memory };
}

/** The `gwen_core_factory.js` module for one variant. */
export interface GwenCoreGlueFactoryModule {
  readonly createGlue: () => GwenCoreGlueInstance;
  readonly CONTRACT: GlueContract;
  readonly wasmUrl: URL;
}

// ─── Init options ───────────────────────────────────────────────────────────

/**
 * Options for WASM initialization.
 */
export interface InitWasmOptions {
  /** Max number of entities the engine can track (default: 10,000). */
  maxEntities?: number;
  /** URL of `gwen_core_factory.js`. */
  jsUrl?: string;
  /**
   * Optional URL to the WASM binary (gwen_core_bg.wasm).
   * Excludes `wasmBytes` and `wasmModule`.
   */
  wasmUrl?: string;
  /**
   * WASM bytes. Never fetched. Compiled once for this init, not cached.
   */
  wasmBytes?: BufferSource;
  /**
   * A compiled module. Never fetched. One Module serves any number of engines and workers.
   */
  wasmModule?: WebAssembly.Module;
  /**
   * Pre-imported glue factory: `import * as glue from "@gwenjs/core/wasm/<variant>/factory"`.
   * When set, the bridge builds no glue URL and runs no import(). Exclusive with `jsUrl`.
   * The binary is `wasmBytes`, `wasmModule` or `wasmUrl` when one is given, else the factory's own `wasmUrl`.
   * A `file:` factory `wasmUrl` is never fetched: init rejects with the missing-source error.
   */
  glue?: GwenCoreGlueFactoryModule;
  /**
   * `auto` (default) puts the first engine of a module on the shared pool, then
   * one isolated instance per later engine while fewer than `wasmIsolatedBudget`
   * are live (16 when omitted). Past that budget the engine joins the pool.
   * `shared` keeps one WASM instance per compiled module.
   * `isolated` keeps one instance per engine, with its own linear memory.
   * `@gwenjs/core/node` defaults to `isolated`.
   * @default "auto"
   */
  wasmInstance?: WasmInstanceMode;
  /** Isolated-instance budget for `wasmInstance: "auto"`. Other modes ignore it. */
  wasmIsolatedBudget?: number;
}

// ─── WasmBridge public interface ────────────────────────────────────────────

export interface WasmBridge {
  /**
   * Release this bridge. Idempotent.
   * A caller that passed `_bridge` calls `bridge.dispose()` after `stop()`.
   * After an owned bridge is disposed, every bridge call that reaches WASM throws
   * `CORE:ENGINE_DISPOSED`; `isActive()` returns false.
   */
  dispose(): void;

  /** True if Rust/WASM core is initialized and ready. */
  isActive(): boolean;

  /** Active WASM variant. */
  readonly variant: CoreVariant;

  /** Direct access to the Rust WasmEngine instance. Throws if not initialized. */
  engine(): WasmEngine;

  // ── Entity ──────────────────────────────────────────────────────────────

  /** Create a new entity and return a plain `{ index, generation }`. */
  createEntity(): WasmEntityId;
  /**
   * Create N entities, each with a transform.
   * `positions` length must be exactly `2 * N`. `rotations` length must be exactly `N`.
   * @throws {GwenError} code `CORE:BUFFER_LENGTH_MISMATCH` before any entity is created when
   *   `positions` has an odd length or `rotations` is not exactly `N`.
   * @throws {GwenError} code `CORE:ENTITY_LIMIT_REACHED` when N exceeds the remaining capacity.
   *   No entity is created in that case.
   */
  bulkSpawnWithTransforms(positions: Float32Array, rotations: Float32Array): Uint32Array;
  /**
   * Destroy an entity.
   * @returns `false` if the (index, generation) pair is stale.
   */
  deleteEntity(index: number, generation: number): boolean;
  /**
   * Check whether an entity slot is still alive.
   * @returns `false` if the generation does not match.
   */
  isAlive(index: number, generation: number): boolean;
  /** Return the number of currently alive entities. */
  countEntities(): number;

  // ── Component ────────────────────────────────────────────────────────────

  /**
   * Register a component layout. Each byte is a lane kind.
   * @returns The type id used by later component calls.
   * @throws {GwenWasmError} `CORE:COMPONENT_LAYOUT_INVALID` when a lane byte
   *   is unknown, the list is longer than 64, or the row is wider than 512.
   * @throws {GwenWasmError} `CORE:COMPONENT_TYPE_LIMIT_REACHED` on the 129th layout
   *   with no released id.
   */
  registerComponent(laneKinds: Uint8Array): number;
  /**
   * Free a component type id that no longer has rows.
   * An unknown id does nothing.
   * @throws {GwenWasmError} `CORE:COMPONENT_TYPE_IN_USE` when a row still holds the type
   *   or a live query references it.
   */
  releaseComponent(typeId: number): void;
  /** Byte address of the 512-byte staging buffer. */
  componentStagingPtr(): number;
  /**
   * Copy `staging[0..rowBytes]` onto the entity.
   * @returns `false` when the entity is dead or stale.
   */
  writeComponentStaged(index: number, generation: number, typeId: number): boolean;
  /**
   * Copy the row into the staging buffer.
   * @returns `false` when the entity is dead, stale, or has no such row.
   */
  readComponentStaged(index: number, generation: number, typeId: number): boolean;
  /**
   * Move the row across the awake boundary.
   * `false` is a dead or stale entity, or an entity with no component row.
   */
  setEntityDormant(index: number, generation: number, dormant: boolean): boolean;
  /** `true` when the live row is past the awake prefix. */
  isEntityDormant(index: number, generation: number): boolean;
  /**
   * Record a chunk query.
   * @throws {GwenWasmError} `CORE:QUERY_INVALID` when `typeIds` is empty.
   * @throws {GwenWasmError} `CORE:COMPONENT_LAYOUT_INVALID` when a type id
   *   was never registered.
   */
  registerQuery(typeIds: Uint32Array): number;
  /**
   * Fill the query table and return its byte address.
   * `count` is the awake prefix. Chunks with no awake row are omitted.
   * @throws {GwenWasmError} `CORE:QUERY_INVALID` when the handle is unknown.
   */
  queryChunks(query: number): number;
  /** Drop a query. An unknown handle does nothing. */
  releaseQuery(query: number): void;
  /** Bumps on a structural change, not on an in-place lane write. */
  storageGeneration(): number;
  /**
   * Attach or overwrite a component on an entity.
   * @param index      Raw entity slot index.
   * @param generation Entity generation counter (stale-reference guard).
   * @param typeId     Component type ID returned by `registerComponent`.
   * @param data       Raw bytes — layout must match what the Rust side expects for `typeId`.
   * @returns `false` if the entity is dead.
   */
  addComponent(index: number, generation: number, typeId: number, data: Uint8Array): boolean;
  /**
   * Remove a component from an entity.
   * @returns `false` if the entity is dead or did not have the component.
   */
  removeComponent(index: number, generation: number, typeId: number): boolean;
  /**
   * Check whether an entity has a specific component type.
   * @returns `false` if the entity is dead or the component is absent.
   */
  hasComponent(index: number, generation: number, typeId: number): boolean;
  /**
   * Read raw component bytes from the Rust ECS.
   * @returns Empty `Uint8Array` if the entity is dead or component is absent.
   */
  getComponentRaw(index: number, generation: number, typeId: number): Uint8Array;

  /**
   * Reads component data for multiple entities in a single WASM call.
   *
   * @param entities       Packed `EntityId` handles (index + generation).
   * @param componentTypeId Component type ID from `registerComponent()`.
   * @param componentSize  Byte size of one component instance.
   * @returns `Float32Array` of length `entities.length * (componentSize / 4)`.
   */
  readComponentsBulk(
    entities: EntityId[],
    componentTypeId: number,
    componentSize: number,
  ): Float32Array;

  /**
   * Writes component data for multiple entities in a single WASM call.
   *
   * @param entities        Packed `EntityId` handles (index + generation).
   * @param componentTypeId Component type ID from `registerComponent()`.
   * @param data            Packed component data; total byte length must equal
   *                        `entities.length * componentSize`.
   * @throws {GwenWasmError} code `CORE:BUFFER_LENGTH_MISMATCH` when `data`
   *   is not that length for a type that already has a stride. The message
   *   names both sizes. Nothing is written.
   * @throws {GwenWasmError} `CORE:BUFFER_LENGTH_MISMATCH` when `data` is not
   *   `entities.length` times the registered row width. Nothing is written.
   */
  writeComponentsBulk(entities: EntityId[], componentTypeId: number, data: Float32Array): void;

  /**
   * Query entities with ALL given component types and bulk-read one component
   * type. One WASM call when the result fits in the slots buffer.
   *
   * @param componentTypeIds - Component type IDs every matching entity must have
   * @param readTypeId       - Which component type to read into the returned buffer
   * @param f32Stride        - Float32 values per entity (`component._f32Stride`)
   * @returns `{ entityCount, data, slots, gens }` where `data` is a zero-copy
   *   `Float32Array` view, and `slots`/`gens` are `Uint32Array` views for
   *   passing back to `queryWriteBulk`.
   * @throws `CORE:QUERY_CAPACITY_EXCEEDED` when the match count is longer
   *   than the slots buffer.
   */
  queryReadBulk(
    componentTypeIds: number[],
    readTypeId: number,
    f32Stride: number,
  ): { entityCount: number; data: Float32Array; slots: Uint32Array; gens: Uint32Array };

  /**
   * Write back component data for a previously-queried entity set in one WASM call.
   *
   * @param slots       - Entity slot indices (from `queryReadBulk` result)
   * @param gens        - Entity generation counters (from `queryReadBulk` result)
   * @param writeTypeId - Component type ID to write
   * @param data        - Updated packed Float32 data (`entityCount x f32Stride` elements)
   * @throws {GwenWasmError} code `CORE:BUFFER_LENGTH_MISMATCH` when `gens` or
   *   `data` has the wrong length. The message names both sizes. Nothing is written.
   */
  queryWriteBulk(
    slots: Uint32Array,
    gens: Uint32Array,
    writeTypeId: number,
    data: Float32Array,
  ): void;

  // ── Query ────────────────────────────────────────────────────────────────

  updateEntityArchetype(index: number, typeIds: number[]): void;
  removeEntityFromQuery(index: number): void;
  queryEntities(typeIds: number[]): EntityId[];
  queryEntitiesRaw(typeIds: number[]): number;
  forEachQueryResultRaw(typeIds: number[], callback: (entityIndex: number) => void): void;
  getEntityGeneration(index: number): number;

  // ── Shared memory (WASM plugin bridge) ───────────────────────────────────

  allocSharedBuffer(byteLength: number): number;
  /**
   * Release a buffer previously obtained from `allocSharedBuffer`.
   *
   * `ptr == 0` or `byteLength == 0` does nothing. Any other call must use the
   * pointer and the byte length recorded at allocation. After a successful
   * call the pointer is no longer live.
   *
   * @param ptr        Pointer returned by `allocSharedBuffer`.
   * @param byteLength Byte count used during `allocSharedBuffer`.
   * @throws {GwenWasmError} code `CORE:INVALID_SHARED_BUFFER` when `ptr` is
   *   unknown, already freed, or `byteLength` is not the recorded length.
   *   When the length differs, the `what` is
   *   `invalid shared buffer: ptr <ptr>, len <recorded>.`
   *   `len` is 0 when `ptr` is unknown or already freed.
   *   Nothing is deallocated.
   */
  freeSharedBuffer(ptr: number, byteLength: number): void;
  syncTransformsToBuffer(ptr: number, maxEntities: number): void;
  getLinearMemory(): WebAssembly.Memory | null;
  checkMemoryGrow(): boolean;

  // ── Stats ────────────────────────────────────────────────────────────────

  stats(): string;
}
