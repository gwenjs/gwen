use super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Bulk component operations ────────────────────────────────────────────

    /// Reads component data for multiple entities in a single JS→WASM call.
    ///
    /// # Description
    /// This function eliminates the *N JS→WASM boundary crossings* that occur
    /// when calling [`get_component_raw`] once per entity in a per-frame loop.
    /// Instead, the caller allocates a contiguous output buffer of
    /// `entity_count × component_size_bytes` and passes it in; this function
    /// fills every slot in a tight Rust loop (zero extra heap allocations).
    ///
    /// The output is tightly packed:
    /// ```text
    /// [ entity_0_bytes | entity_1_bytes | … | entity_N_bytes ]
    /// ```
    /// If an entity is dead or does not carry the requested component, its
    /// corresponding slot is left as zeros (the buffer is not resized).
    ///
    /// # Arguments
    /// * `slots` – Entity slot indices (must have the same length as `gens`).
    /// * `gens`  – Per-slot generation counters for stale-reference detection.
    /// * `component_type_id` – Numeric component type ID returned by
    ///   [`register_component`].
    /// * `out_buf` – Caller-allocated output buffer. A shorter buffer stops
    ///   the copy at the last component that fits.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::BufferLengthMismatch`] (`CORE:BUFFER_LENGTH_MISMATCH`)
    /// before any read or write when `gens` differs in length from `slots`.
    /// The buffer name is
    /// `"gens"`, `expected` is the `slots` length, and `actual` is the `gens`
    /// length.
    ///
    /// # Returns
    /// `Ok(bytes)` written (always `≤ out_buf.len()`). Returns `Ok(0)` when
    /// `slots` is empty or `out_buf` is empty. The length check runs before
    /// that early return.
    ///
    /// Equal-length slices with an `out_buf` shorter than
    /// `slots.len() × component_size_bytes` stop the copy once the next
    /// component would pass the end of `out_buf`. That stop is output
    /// capacity, not [`CoreError::BufferLengthMismatch`].
    pub fn get_components_bulk(
        &self,
        slots: &[u32],
        gens: &[u32],
        component_type_id: u32,
        out_buf: &mut [u8],
    ) -> Result<u32, CoreError> {
        self.core
            .get_components_bulk(slots, gens, component_type_id, out_buf)
    }

    /// Writes component data for multiple entities in a single JS→WASM call.
    ///
    /// # Description
    /// The mirror of [`get_components_bulk`]: sends N entities' worth of
    /// component data across the boundary in one call, eliminating N separate
    /// [`add_component`] invocations.
    ///
    /// The input buffer must be packed:
    /// ```text
    /// [ entity_0_bytes | entity_1_bytes | … | entity_N_bytes ]
    /// ```
    /// `slots` and `gens` must have the same length. `data` must be exactly
    /// `slots.len() × row_bytes` for the registered layout.
    /// Dead or unknown entities are silently skipped.
    ///
    /// # Arguments
    /// * `slots` – Entity slot indices (same length as `gens`).
    /// * `gens`  – Per-slot generation counters for stale-reference detection.
    /// * `component_type_id` – Numeric component type ID returned by
    ///   [`register_component`].
    /// * `data` – Packed component data; total length must equal
    ///   `slots.len() × row_bytes`.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::BufferLengthMismatch`] before any write when
    /// `gens` differs in length from `slots`, or when `data` is not a whole
    /// number of rows and is not `slots.len() × row_bytes`. The message names
    /// the buffer, the expected length, and the actual length.
    /// Returns [`CoreError::ComponentLayoutInvalid`] with reason 3 before any
    /// write when the type was never registered.
    /// Returns [`CoreError::BufferLengthMismatch`] on `"data"` before any write
    /// when `data` is not `slots.len() × row_bytes`. No row changes.
    /// Dead entities are skipped.
    pub fn set_components_bulk(
        &mut self,
        slots: &[u32],
        gens: &[u32],
        component_type_id: u32,
        data: &[u8],
    ) -> Result<(), CoreError> {
        self.core
            .set_components_bulk(slots, gens, component_type_id, data)
    }

    // ─── Bulk query-read API (Tier 1) ─────────────────────────────────────────

    /// Query entities that have ALL given component types and bulk-read one component type.
    ///
    /// Combines an archetype-cached query and a bulk component read into a **single** WASM
    /// boundary crossing, eliminating N per-entity crossings that dominate frame budgets at
    /// scale. The match set is the awake rows of the chunk store, the same
    /// rows [`query_entities_to_buffer`] writes.
    ///
    /// # Arguments
    /// * `component_type_ids` – Entity must possess ALL of these component type IDs.
    ///   An empty slice returns `Ok(vec![0, 0])` when `out_slots` and `out_gens`
    ///   have the same length, and writes nothing. A length mismatch is an
    ///   error even when the type list is empty.
    /// * `read_type_id`       – The component type whose bytes are packed into `out_buf`.
    /// * `out_slots`          – Caller-provided buffer. Same length as `out_gens`.
    ///   Filled with matching entity slot indices on return.
    /// * `out_gens`           – Caller-provided buffer (same length as `out_slots`).
    ///   Filled with matching entity generation counters on return.
    /// * `out_buf`            – Caller-provided `Uint8Array` for packed component data.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::BufferLengthMismatch`] (`CORE:BUFFER_LENGTH_MISMATCH`)
    /// before the empty-type shortcut when `out_gens` differs in length from `out_slots`.
    /// Nothing is written.
    /// The buffer name is `"gens"`, `expected` is the `out_slots` length, and
    /// `actual` is the `out_gens` length.
    ///
    /// # Returns
    /// `Ok` of a two-element `Vec<u32>` `[entity_count, bytes_written]`.  After the call,
    /// `out_slots[0..entity_count]` and `out_gens[0..entity_count]` identify the matched
    /// entities, and `out_buf[0..bytes_written]` contains their packed component data.
    ///
    /// When the two output slices have the same length, `entity_count` is
    /// `min(matches, out_slots.len())`. A shorter equal-length pair truncates
    /// the result. A shorter `out_buf` stops the component copy. There is no
    /// fixed 10_000 cap.
    ///
    /// # Performance
    /// One WASM boundary crossing regardless of entity count.
    /// Query results are archetype-cached; subsequent frames with the same filter are fast.
    pub fn query_read_bulk(
        &mut self,
        component_type_ids: &[u32],
        read_type_id: u32,
        out_slots: &mut [u32],
        out_gens: &mut [u32],
        out_buf: &mut [u8],
    ) -> Result<Vec<u32>, CoreError> {
        self.core.query_read_bulk(
            component_type_ids,
            read_type_id,
            out_slots,
            out_gens,
            out_buf,
        )
    }

    /// Write back component data for a previously-queried entity set in one WASM call.
    ///
    /// Pass the `out_slots` and `out_gens` filled by [`query_read_bulk`] together with
    /// updated packed component bytes.  Dead entities (stale generation) are silently skipped.
    ///
    /// # Arguments
    /// * `slots`          – Entity slot indices (from a prior `query_read_bulk` call).
    /// * `gens`           – Per-slot generation counters (from a prior `query_read_bulk` call).
    /// * `write_type_id`  – Component type ID to write.
    /// * `data`           – Packed component bytes; total length must equal
    ///   `slots.len() × component_size_bytes`.
    ///
    /// # Errors
    ///
    /// Same as [`Engine::set_components_bulk`]: [`CoreError::BufferLengthMismatch`]
    /// when `gens` or `data` has the wrong length, before any write.
    ///
    /// # Performance
    /// One WASM boundary crossing regardless of entity count.
    pub fn query_write_bulk(
        &mut self,
        slots: &[u32],
        gens: &[u32],
        write_type_id: u32,
        data: &[u8],
    ) -> Result<(), CoreError> {
        self.core.query_write_bulk(slots, gens, write_type_id, data)
    }

    // ─── Bulk entity operations ────────────────────────────────────────────────

    /// Destroy multiple entities in a single call.
    ///
    /// # Arguments
    /// * `indices` - Flat array of entity indices to destroy (obtained from `create_entity`).
    ///
    /// # Description
    /// This method efficiently removes multiple entities from the engine in a single
    /// WASM boundary crossing. Entities that are already destroyed are silently skipped.
    /// This is useful for batch cleanup operations or clearing many entities at once.
    ///
    /// # Examples
    /// ```js
    /// engine.bulk_destroy(new Uint32Array([3, 7, 12]));
    /// ```
    #[wasm_bindgen]
    pub fn bulk_destroy(&mut self, indices: &[u32]) -> Result<(), CoreError> {
        self.core.bulk_destroy(indices)
    }

    /// Create N entities, each with a transform, and return their indices.
    ///
    /// # Arguments
    /// * `positions` - Flat `[x0, y0, x1, y1, ...]` array. Length must be exactly `2 * N`.
    /// * `rotations` - Flat `[r0, r1, ...]` array. Length must be exactly `N`.
    ///
    /// # Returns
    /// `Vec<u32>` (exposed as `Uint32Array` to JavaScript) of N entity indices in the same order as `positions`.
    /// Both slices empty (`N = 0`) returns an empty vec and creates nothing.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::BufferLengthMismatch`] (`CORE:BUFFER_LENGTH_MISMATCH`)
    /// before any entity is created when `positions` has an odd length (the
    /// message's expected value is the
    /// next even length) or when `rotations.len()` is not `N`.
    /// Returns [`CoreError::EntityLimitReached`] (`CORE:ENTITY_LIMIT_REACHED`)
    /// when N is greater than the remaining entity capacity. Nothing is created in that case.
    ///
    /// # Description
    /// This method spawns multiple entities with transforms in one call.
    /// Each entity gets a position `(x, y)`, the rotation at the same index, and scale `(1, 1)`.
    ///
    /// # Examples
    /// ```js
    /// const ids = engine.bulk_spawn_with_transforms(
    ///   new Float32Array([0, 0, 16, 0, 32, 0]),
    ///   new Float32Array([0, 0, 0]),
    /// );
    /// // Creates 3 entities at (0, 0), (16, 0), (32, 0) with rotations 0, 0, 0
    /// ```
    #[wasm_bindgen]
    pub fn bulk_spawn_with_transforms(
        &mut self,
        positions: &[f32],
        rotations: &[f32],
    ) -> Result<Vec<u32>, CoreError> {
        self.core.bulk_spawn_with_transforms(positions, rotations)
    }
}
