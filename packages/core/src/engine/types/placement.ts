/**
 * Minimal bridge surface needed by scene placement composables.
 *
 * All methods are required — `getPlacementBridge()` throws before returning
 * if WASM is not initialised, so callers can assume a fully functional bridge.
 *
 * @internal — for use by scene composables only (`place.ts`, `use-layout.ts`).
 */
export interface PlacementBridge {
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
   * Pass `parent_index = 0xFFFFFFFF` to detach from any parent.
   */
  set_entity_parent(child_index: number, parent_index: number, keep_world_pos: boolean): void;

  /** Set an entity's local position without touching rotation or scale. */
  set_entity_local_position(index: number, x: number, y: number): void;

  /**
   * Destroy multiple entities by slot index in a single WASM call.
   * Also removes their transforms. Optional — falls back to per-entity destroy
   * when not available (e.g. older WASM build).
   */
  bulk_destroy?(indices: Uint32Array): void;
}
