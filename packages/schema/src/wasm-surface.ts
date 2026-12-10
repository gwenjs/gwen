/**
 * Wasm surface types a plugin names without `@gwenjs/core`: the entity handle, the base
 * exports every core variant has, and the surface spec and handle.
 *
 * `@gwenjs/core` re-exports every name from the entry it uses today.
 *
 * @module
 */

import type { GwenCoreBuildName } from "./engine-config.js";

/**
 * Opaque entity handle from Rust (index + generation pair).
 * Both fields must be passed back to safely detect stale references.
 */
export interface WasmEntityId {
  readonly index: number;
  readonly generation: number;
  /** Glue destructor. Absent on the plain object {@link WasmBridge.createEntity} returns. */
  free?(): void;
}

/** Exports common to ALL core variants (light, physics2d, physics3d) */
export interface WasmEngineBase {
  /** wasm-bindgen destructor. */
  free?(): void;

  // ── Entity ──────────────────────────────────────────────────────────────

  /**
   * Create a new entity and return its index + generation handle.
   * The wasm export throws an `Error` whose message contains `limit` when the quota is hit.
   */
  create_entity(): WasmEntityId;
  /**
   * Destroy an entity slot by index and generation.
   * @returns `false` if the (index, generation) pair is stale (already dead).
   */
  delete_entity(index: number, generation: number): boolean;
  /**
   * Check whether an entity slot is still alive.
   * @returns `false` if the generation does not match (slot was reused).
   */
  is_alive(index: number, generation: number): boolean;
  /** Return the number of currently alive entities. */
  count_entities(): number;

  // ── Component ────────────────────────────────────────────────────────────

  /**
   * Register a component layout. Each byte is a lane kind.
   * @returns The type id used by later component calls.
   */
  register_component(lane_kinds: Uint8Array): number;
  /**
   * Free a component type id that no longer has rows.
   * An unknown id does nothing. A type that still has rows throws
   * an `Error` whose `code` is `CORE:COMPONENT_TYPE_IN_USE`.
   */
  release_component(type_id: number): void;
  /** Byte address of the 512-byte staging buffer. */
  component_staging_ptr(): number;
  /** Copy `staging[0..rowBytes]` onto the entity. */
  write_component_staged(index: number, generation: number, type_id: number): boolean;
  /** Copy the row into the staging buffer. */
  read_component_staged(index: number, generation: number, type_id: number): boolean;
  /** Move the row across the awake boundary. */
  set_entity_dormant(index: number, generation: number, dormant: boolean): boolean;
  /** `true` when the live row is past the awake prefix. */
  is_entity_dormant(index: number, generation: number): boolean;
  /** Record a chunk query. Empty `type_ids` is `CORE:QUERY_INVALID`. */
  register_query(type_ids: Uint32Array): number;
  /** Fill the query table and return its byte address. */
  query_chunks(query: number): number;
  /** Drop a query. An unknown handle does nothing. */
  release_query(query: number): void;
  /** Bumps on a structural change, not on an in-place lane write. */
  storage_generation(): number;
  /**
   * Attach or overwrite a component on an entity.
   * @param index      Raw entity slot index.
   * @param generation Entity generation counter (stale-reference guard).
   * @param typeId     Component type ID returned by `register_component`.
   * @param data       Raw bytes — must match the layout registered for `typeId`.
   * @returns `false` if the entity is dead.
   */
  add_component(index: number, generation: number, typeId: number, data: Uint8Array): boolean;
  /**
   * Remove a component from an entity.
   * @returns `false` if the entity is dead or did not have the component.
   */
  remove_component(index: number, generation: number, typeId: number): boolean;
  /**
   * Check whether an entity has a specific component type.
   * @returns `false` if the entity is dead or the component is absent.
   */
  has_component(index: number, generation: number, typeId: number): boolean;
  /**
   * Read raw component bytes from the Rust ECS.
   * @returns Empty `Uint8Array` if the entity is dead or component is absent.
   */
  get_component_raw(index: number, generation: number, typeId: number): Uint8Array;
  /**
   * Bulk-read component data for multiple entities in a single WASM call.
   * @param slots Raw entity slot indices.
   * @param gens  Per-slot generation counters for stale-reference detection.
   * @param typeId Component type ID returned by `register_component`.
   * @param outBuf Caller-allocated output buffer; must be `n * componentSize` bytes.
   * @returns Total bytes written into `outBuf`.
   * The wasm export throws an `Error` whose `code` is
   * `CORE:BUFFER_LENGTH_MISMATCH` when the slot and generation buffers
   * differ in length. The message names `gens`, the expected length, and
   * the actual length. Nothing is written.
   */
  get_components_bulk(
    slots: Uint32Array,
    gens: Uint32Array,
    typeId: number,
    outBuf: Uint8Array,
  ): number;
  /**
   * Bulk-write component data for multiple entities in a single WASM call.
   * @param slots Raw entity slot indices.
   * @param gens  Per-slot generation counters for stale-reference detection.
   * @param typeId Component type ID returned by `register_component`.
   * @param data  Packed component bytes (`n * componentSize` total).
   */
  set_components_bulk(
    slots: Uint32Array,
    gens: Uint32Array,
    typeId: number,
    data: Uint8Array,
  ): void;

  /**
   * Query entities with ALL given component types and bulk-read one component
   * type in a **single WASM call**.
   *
   * @param componentTypeIds - Component type IDs every matching entity must have
   * @param readTypeId       - Which component type to read into `out_buf`
   * @param out_slots        - Output buffer for entity slot indices (filled by WASM)
   * @param out_gens         - Output buffer for entity generations (filled by WASM)
   * @param out_buf          - Output buffer for packed component data (filled by WASM)
   * @returns `[entityCount, bytesWritten]` (Uint32Array of length 2)
   *
   * @performance One WASM boundary crossing regardless of entity count.
   * The wasm export throws an `Error` whose `code` is
   * `CORE:BUFFER_LENGTH_MISMATCH` when the slot and generation buffers
   * differ in length. The message names `gens`, the expected length, and
   * the actual length. Nothing is written.
   */
  query_read_bulk(
    componentTypeIds: Uint32Array,
    readTypeId: number,
    out_slots: Uint32Array,
    out_gens: Uint32Array,
    out_buf: Uint8Array,
  ): Uint32Array;

  /**
   * Write back component data for a previously-queried entity set in one WASM call.
   *
   * @param slots       - Entity slot indices (from a prior `query_read_bulk` call)
   * @param gens        - Entity generation counters (from a prior `query_read_bulk` call)
   * @param writeTypeId - Component type ID to write
   * @param data        - Packed component bytes (`slots.length * componentSize` total)
   *
   * @performance One WASM boundary crossing regardless of entity count.
   */
  query_write_bulk(
    slots: Uint32Array,
    gens: Uint32Array,
    writeTypeId: number,
    data: Uint8Array,
  ): void;

  // ── Query ────────────────────────────────────────────────────────────────

  /**
   * Update the archetype bitmask for an entity slot.
   * Must be called after every `add_component` / `remove_component` so that
   * `query_entities` returns correct results.
   */
  update_entity_archetype(index: number, typeIds: Uint32Array): void;
  /**
   * Remove an entity slot from all query indexes (called before deletion).
   */
  remove_entity_from_query(index: number): void;
  /**
   * Return the raw slot indices of all entities that have ALL of the given
   * component type IDs.
   * @returns Raw slot indices — NOT packed EntityIds.
   *          Callers must call `get_entity_generation` to reconstruct them.
   */
  query_entities(typeIds: Uint32Array): Uint32Array;
  /**
   * Copy every match into this engine's query result buffer.
   *
   * The buffer belongs to this engine. Its length is fixed at construction.
   * Read that length with `get_query_result_capacity` and the pointer with
   * `get_query_result_ptr`.
   *
   * @param typeIds Component type IDs to match.
   * @returns The number of matches copied. This is the full count, not a short count.
   * @throws When the match count exceeds the buffer capacity. The message is
   *   `query exceeded the buffer capacity`. Nothing was written.
   */
  query_entities_to_buffer(typeIds: Uint32Array): number;
  /**
   * Pointer to this engine's query result buffer.
   * Not a process-global buffer.
   */
  get_query_result_ptr(): number;
  /**
   * Number of entity ids this engine's query result buffer can hold.
   * Allocated from `max_entities` at construction. It does not change.
   * Use this as the view length. Do not guess it from `maxEntities`.
   */
  get_query_result_capacity(): number;
  /**
   * Return the current generation counter for a slot index.
   * Used to reconstruct a packed `EntityId` from a raw slot index.
   * @returns `0xFFFFFFFF` if the slot has never been used.
   */
  get_entity_generation(index: number): number;

  // ── Transform (RFC-01) ───────────────────────────────────────────────────

  /**
   * Attach a transform component to an entity (position, rotation, scale).
   * Must be called before any other transform operations on this entity.
   * Throws an `Error` whose `code` is `CORE:ENTITY_NOT_ALIVE` when `index` has no live entity
   * (raw export; `toGwenWasmError` maps it).
   */
  add_entity_transform(
    index: number,
    x: number,
    y: number,
    rotation: number,
    scale_x: number,
    scale_y: number,
  ): void;
  /**
   * Set the parent of `child_index` to `parent_index`.
   * Pass `parent_index = 0xFFFFFFFF` (`2^32 - 1`) to detach from any parent.
   * @param keep_world_pos If true, recalculate local transform so world position is preserved.
   */
  set_entity_parent(child_index: number, parent_index: number, keep_world_pos: boolean): void;
  /** Translate an entity by (dx, dy) in local space. */
  translate_entity(index: number, dx: number, dy: number): void;
  /** Set an entity's local position. */
  set_entity_local_position(index: number, x: number, y: number): void;
  /** Set an entity's local rotation in radians. */
  set_entity_local_rotation(index: number, rotation: number): void;
  /** Set an entity's local scale. */
  set_entity_local_scale(index: number, scale_x: number, scale_y: number): void;
  /** Get an entity's local X position. */
  get_entity_local_x(index: number): number;
  /** Get an entity's local Y position. */
  get_entity_local_y(index: number): number;
  /**
   * Propagate all local transforms through the parent hierarchy so that
   * `get_entity_world_x/y/rotation` return up-to-date world values.
   * Must be called once per frame before reading world positions.
   */
  update_transforms(): void;
  /** Pack history and return the buffer just written, `0` or `1`. */
  transform_history_commit(): number;
  /** Byte offset of history buffer `0` or `1`. `0` when that buffer is absent. */
  transform_history_ptr(buffer: number): number;
  /** Mark the live transform at `index` so the next commit sets the teleport bit. */
  mark_entity_teleport(index: number): void;
  /**
   * Insert a root 3D node. A zero or non-finite quaternion is stored as the identity.
   * A finite quaternion whose squared length overflows or underflows (components near
   * `1e20` or `1e-23`) is also stored as the identity.
   * Throws an `Error` whose `code` is `CORE:ENTITY_NOT_ALIVE` when `index` has no live entity
   * (raw export; `toGwenWasmError` maps it).
   */
  transform3d_add(
    index: number,
    x: number,
    y: number,
    z: number,
    qx: number,
    qy: number,
    qz: number,
    qw: number,
    sx: number,
    sy: number,
    sz: number,
  ): void;
  /** Return true if the entity has a 3D transform node. Never reads the 2D store. */
  transform3d_has(index: number): boolean;
  /**
   * Pack 3D history and return the buffer just written, `0` or `1`.
   * @throws {GwenWasmError} code `CORE:HISTORY_BUFFERS_UNAVAILABLE` when the
   *   history buffers cannot be allocated. Nothing is stored.
   */
  transform3d_history_commit(): number;
  /** Byte offset of 3D history buffer `0` or `1`. `0` when that buffer is absent. */
  transform3d_history_ptr(buffer: number): number;
  /** Mark the live 3D node at `index` so the next 3D commit sets the teleport bit. */
  transform3d_mark_teleport(index: number): void;
  /**
   * Write the world pose at `ptr` as 10 floats: position xyz, quaternion xyzw, scale xyz.
   * Returns false when the slot has no 3D node.
   * @throws {GwenWasmError} code `CORE:INVALID_SHARED_BUFFER` when `ptr` is not a
   *   live buffer, or is shorter than 40 bytes. That check runs before the node lookup.
   */
  transform3d_read_world(index: number, ptr: number): boolean;
  /**
   * Parent `child_index`, or detach it when `parent_index` is `0xFFFFFFFF`.
   * The local pose is kept.
   * @throws {GwenWasmError} code `CORE:INVALID_PARENT` when the parent is the child
   *   or one of its descendants. The hierarchy is unchanged.
   */
  transform3d_set_parent(child_index: number, parent_index: number): void;
  /** Set a 3D node's local position. */
  transform3d_set_position(index: number, x: number, y: number, z: number): void;
  /**
   * Set a 3D node's local rotation. A zero or non-finite quaternion becomes the identity.
   * A finite quaternion whose squared length overflows or underflows (components near
   * `1e20` or `1e-23`) also becomes the identity.
   */
  transform3d_set_rotation(index: number, qx: number, qy: number, qz: number, qw: number): void;
  /** Set a 3D node's local scale. */
  transform3d_set_scale(index: number, sx: number, sy: number, sz: number): void;
  /** Get an entity's world X position (after parent chain propagation). */
  get_entity_world_x(index: number): number;
  /** Get an entity's world Y position (after parent chain propagation). */
  get_entity_world_y(index: number): number;
  /** Get an entity's world rotation in radians (after parent chain propagation). */
  get_entity_world_rotation(index: number): number;
  /** Get an entity's local rotation in radians. */
  get_entity_local_rotation(index: number): number;
  /** Return true if the entity has a parent. */
  has_entity_parent(index: number): boolean;
  /** Return true if the entity has a 2D transform node. Never reads the 3D store. */
  has_entity_transform(index: number): boolean;
  /**
   * Destroy multiple entities by slot index in a single WASM call.
   * Also removes their transforms.
   */
  bulk_destroy(indices: Uint32Array): void;
  /**
   * Create N entities each with a transform in a single WASM call.
   * @param positions Flat `[x0, y0, x1, y1, ...]` array. Length must be exactly `2 * N`.
   * @param rotations Flat `[r0, r1, ...]` array. Length must be exactly `N`.
   * @returns `Uint32Array` of N entity slot indices. Both empty (`N = 0`) returns an empty array.
   * @throws {GwenWasmError} code `CORE:BUFFER_LENGTH_MISMATCH` before any entity is created when
   *   `positions` has an odd length or `rotations` is not exactly `N`.
   * @throws {GwenWasmError} code `CORE:ENTITY_LIMIT_REACHED` when N exceeds the remaining capacity.
   */
  bulk_spawn_with_transforms(positions: Float32Array, rotations: Float32Array): Uint32Array;

  // ── Shared memory (WASM plugin bridge) ───────────────────────────────────

  /**
   * Allocate `byteLength` bytes in gwen-core's WASM linear memory.
   * @returns A raw pointer (usize) into WASM linear memory.
   */
  alloc_shared_buffer(byteLength: number): number;
  /**
   * Deallocate a buffer previously allocated by `alloc_shared_buffer`.
   *
   * `ptr == 0` or `byteLength == 0` does nothing. Any other call must use the
   * pointer and the byte length recorded at allocation.
   *
   * @param ptr        Raw pointer returned by `alloc_shared_buffer`.
   * @param byteLength Exact byte count used during allocation.
   * @throws {GwenWasmError} code `CORE:INVALID_SHARED_BUFFER` when `ptr` is
   *   unknown, already freed, or `byteLength` is not the recorded length.
   *   When the length differs, the `what` is
   *   `invalid shared buffer: ptr <ptr>, len <recorded>.`
   *   `len` is 0 when `ptr` is unknown or already freed.
   *   Nothing is deallocated.
   */
  free_shared_buffer(ptr: number, byteLength: number): void;
  /**
   * Copy hierarchy world transforms into a live core buffer.
   * The pointer stays in this engine. Community modules do not receive it.
   * @param ptr    Pointer returned by `alloc_shared_buffer`.
   * @param maxEntities  Number of entity slots to sync.
   */
  sync_transforms_to_buffer(ptr: number, maxEntities: number): void;

  // ── Stats ────────────────────────────────────────────────────────────────

  /** JSON `{"entities":N,"transforms":M}`: alive entities and transform nodes. */
  stats(): string;
}

/**
 * One plugin-owned surface.
 * `Exports` is the plugin's glue type. It defaults to the base exports.
 * Core holds no 2D or 3D type here.
 */
export interface WasmSurfaceSpec<Exports extends object = WasmEngineBase> {
  readonly id: string;
  readonly exports: readonly (keyof Exports & string)[];
  readonly codePrefix: string;
}

/** One surface bound to the current engine. `exports` is the base exports and that plugin's live glue. */
export interface WasmSurfaceHandle<Exports extends object = WasmEngineBase> {
  readonly variant: GwenCoreBuildName;
  readonly exports: WasmEngineBase & Exports;
  requireExports(): void;
  readonly memory: WebAssembly.Memory | null;
  mapError(err: unknown, exportName: string): unknown;
  call<R>(exportName: keyof Exports & string, fn: () => R): R;
  allocSharedBuffer(byteLength: number): number;
  freeSharedBuffer(ptr: number, byteLength: number): void;
}
