//! wasm-bindgen exports
//!
//! Exports for JavaScript interop via wasm-bindgen.
//!
//! # Stale-ID safety
//! All entity operations take both `index` and `generation` so that JS
//! cannot accidentally use a recycled slot (the classic stale-ID bug).
//! `create_entity` returns a `JsEntityId` struct exposing both fields,
//! or an error when the entity limit is reached.

mod js_error;
mod panic_hook;
mod query;
mod shared_buffer;
mod transform2d;
mod transform3d;

#[cfg(feature = "physics2d")]
mod physics2d;
#[cfg(feature = "physics3d")]
mod physics3d;

use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;
#[cfg(test)]
use crate::engine::history::history_pair_bytes;
use crate::engine::EngineCore;
use wasm_bindgen::prelude::*;

#[cfg(feature = "physics2d")]
use crate::link::Physics2DLink;
#[cfg(feature = "physics2d")]
use crate::physics2d::{ColliderOptions, Physics2DError, PhysicsWorld, QualityPreset};

#[cfg(feature = "physics3d")]
use crate::link::Physics3DLink;
#[cfg(feature = "physics3d")]
use crate::physics3d::{Physics3DError, PhysicsWorld3D};

#[allow(
    unused_imports,
    reason = "the stride use line is pinned by tests/module_direction.rs"
)]
use crate::transform::TRANSFORM_STRIDE;

/// Message when a query has more matches than this engine's result buffer.
#[cfg(test)]
const QUERY_EXCEEDED_BUFFER_CAPACITY: &str = "query exceeded the buffer capacity";

// ─── Opaque entity handle exposed to JS ──────────────────────────────────────

/// Entity handle returned to JavaScript.
/// Carries both `index` and `generation` so JS can pass them back and
/// the engine can detect stale (dangling) references.
#[wasm_bindgen]
pub struct JsEntityId {
    index: u32,
    generation: u32,
}

#[wasm_bindgen]
impl JsEntityId {
    /// Slot index (stable while entity lives and after slot is recycled)
    #[wasm_bindgen(getter)]
    pub fn index(&self) -> u32 {
        self.index
    }

    /// Generation counter – incremented every time the slot is reused.
    /// Use this to detect dangling references.
    #[wasm_bindgen(getter)]
    pub fn generation(&self) -> u32 {
        self.generation
    }
}

impl From<EntityId> for JsEntityId {
    fn from(id: EntityId) -> Self {
        JsEntityId {
            index: id.index(),
            generation: id.generation(),
        }
    }
}

// ─── Main Engine ─────────────────────────────────────────────────────────────

/// Main engine exported to JavaScript
#[wasm_bindgen]
pub struct Engine {
    /// Entity, component, transform and shared-buffer state. Never replaced after
    /// construction: four exports return addresses inside it.
    core: EngineCore,
    #[cfg(feature = "physics2d")]
    physics2d: Physics2DLink,
    #[cfg(feature = "physics3d")]
    physics3d: Physics3DLink,
}

impl std::ops::Deref for Engine {
    type Target = EngineCore;

    fn deref(&self) -> &EngineCore {
        &self.core
    }
}

impl std::ops::DerefMut for Engine {
    fn deref_mut(&mut self) -> &mut EngineCore {
        &mut self.core
    }
}

#[wasm_bindgen]
impl Engine {
    /// Create a new engine instance.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidMaxEntities`] when `max_entities` is outside
    /// `[1, 2_000_000]`. Nothing is allocated in that case.
    #[wasm_bindgen(constructor)]
    pub fn new(max_entities: u32) -> Result<Engine, CoreError> {
        panic_hook::install_panic_hook();
        Ok(Engine {
            core: EngineCore::new(max_entities)?,
            #[cfg(feature = "physics2d")]
            physics2d: Physics2DLink::new(),
            #[cfg(feature = "physics3d")]
            physics3d: Physics3DLink::new(),
        })
    }

    // ─── Constructor ──────────────────────────────────────────────────────────

    // ─── Entity lifecycle ─────────────────────────────────────────────────────

    /// Create a new entity. Returns a `JsEntityId` with both `index` and
    /// `generation` – keep the whole object, not just the index.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityLimitReached`] when the entity limit is reached.
    /// No entity is created.
    pub fn create_entity(&mut self) -> Result<JsEntityId, CoreError> {
        self.core.create_entity().map(Into::into)
    }

    /// Delete an entity. Requires the full `{index, generation}` pair so
    /// that stale handles are correctly rejected.
    pub fn delete_entity(&mut self, index: u32, generation: u32) -> Result<bool, CoreError> {
        self.core.delete_entity(index, generation)
    }

    /// Get count of live entities
    pub fn count_entities(&self) -> u32 {
        self.core.count_entities()
    }

    /// Check if entity is alive. Requires `{index, generation}` – returns
    /// `false` for any stale handle whose generation no longer matches.
    pub fn is_alive(&self, index: u32, generation: u32) -> bool {
        self.core.is_alive(index, generation)
    }

    // ─── Component registry ───────────────────────────────────────────────────

    /// Register a component layout and return its type id.
    ///
    /// Lane bytes are the `LaneKind` discriminants, in schema field order.
    /// `data` passed to [`Self::add_component`] must be exactly `rowBytes` long.
    ///
    /// # Errors
    ///
    /// [`CoreError::ComponentTypeLimitReached`] on the 129th layout with no
    /// released id.
    /// [`CoreError::ComponentLayoutInvalid`] when a lane byte is unknown, the
    /// list is longer than 64, or the row is wider than 512 bytes. The table
    /// is unchanged.
    pub fn register_component(&mut self, lane_kinds: &[u8]) -> Result<u32, CoreError> {
        self.core.register_component(lane_kinds)
    }

    /// Frees a component type id that no longer has rows.
    ///
    /// An unknown id, or an id that is already free, returns `Ok(())`.
    /// A type that still has rows, or that a live query lists, returns
    /// [`CoreError::ComponentTypeInUse`] and changes nothing. After a release
    /// the id reads as unregistered until `register_component` reuses it.
    ///
    /// # Errors
    ///
    /// [`CoreError::ComponentTypeInUse`] when a row of `type_id` is still
    /// stored or a live query lists it.
    pub fn release_component(&mut self, type_id: u32) -> Result<(), CoreError> {
        self.core.release_component(type_id)
    }

    /// Add or overwrite one component row.
    ///
    /// `false` is a dead or stale entity. A wrong length or an unregistered
    /// type is [`CoreError::ComponentLayoutInvalid`] and writes nothing.
    /// An in-place overwrite does not bump [`Self::storage_generation`].
    pub fn add_component(
        &mut self,
        index: u32,
        generation: u32,
        component_type_id: u32,
        data: &[u8],
    ) -> Result<bool, CoreError> {
        self.core
            .add_component(index, generation, component_type_id, data)
    }

    /// Remove a component from an entity.
    ///
    /// `false` is a dead entity, a stale generation, or a type the entity does
    /// not have. An archetype-table failure also returns `false` and leaves
    /// the row unchanged: the store checks the limit before it reserves a row.
    pub fn remove_component(
        &mut self,
        index: u32,
        generation: u32,
        component_type_id: u32,
    ) -> Result<bool, CoreError> {
        self.core
            .remove_component(index, generation, component_type_id)
    }

    /// Check if entity has component
    pub fn has_component(
        &self,
        index: u32,
        generation: u32,
        component_type_id: u32,
    ) -> Result<bool, CoreError> {
        self.core
            .has_component(index, generation, component_type_id)
    }

    /// Get raw component bytes for an entity (returns empty Vec if not found).
    /// On the TypeScript side, use a DataView over the returned Uint8Array.
    pub fn get_component_raw(
        &self,
        index: u32,
        generation: u32,
        component_type_id: u32,
    ) -> Result<Vec<u8>, CoreError> {
        self.core
            .get_component_raw(index, generation, component_type_id)
    }

    /// Storage generation. A lane write does not change it.
    pub fn storage_generation(&self) -> u32 {
        self.core.storage_generation()
    }

    /// Address of the 512-byte staging buffer.
    ///
    /// wasm32 returns the real address. A 64-bit host returns 0 when the
    /// address does not fit in `u32`. The buffer itself stays inside the engine.
    pub fn component_staging_ptr(&self) -> u32 {
        self.core.component_staging_ptr()
    }

    /// Upsert from `staging[0..rowBytes]`.
    ///
    /// `Ok(false)` is a dead or stale entity. The staging bytes stay as the
    /// caller left them.
    pub fn write_component_staged(
        &mut self,
        index: u32,
        generation: u32,
        type_id: u32,
    ) -> Result<bool, CoreError> {
        self.core.write_component_staged(index, generation, type_id)
    }

    /// Copy the row into the staging buffer.
    ///
    /// `false` is a dead entity, a stale generation, or a missing component.
    /// The staging bytes are then unchanged.
    pub fn read_component_staged(
        &mut self,
        index: u32,
        generation: u32,
        type_id: u32,
    ) -> Result<bool, CoreError> {
        self.core.read_component_staged(index, generation, type_id)
    }

    /// Swap the row across the awake boundary.
    ///
    /// `Ok(false)` is a dead or stale entity, or an entity with no component
    /// row. Dormancy lives on the row, so an entity with no components cannot
    /// be dormant and this call changes nothing. The same state again is
    /// `Ok(true)` and does not bump [`Self::storage_generation`].
    ///
    /// The return is `Result<bool, _>` rather than `Result<(), _>`: a stale
    /// entity has no `CoreError` of its own, and this call does not add one.
    pub fn set_entity_dormant(
        &mut self,
        index: u32,
        generation: u32,
        dormant: bool,
    ) -> Result<bool, CoreError> {
        self.core.set_entity_dormant(index, generation, dormant)
    }

    /// `true` when the live row is dormant.
    ///
    /// A dead entity, a stale generation, or an entity with no row is `false`.
    pub fn is_entity_dormant(&self, index: u32, generation: u32) -> Result<bool, CoreError> {
        self.core.is_entity_dormant(index, generation)
    }

    /// Record a chunk query. The handle is the index used by [`Self::query_chunks`].
    ///
    /// # Errors
    ///
    /// [`CoreError::QueryInvalid`] when `type_ids` is empty.
    /// [`CoreError::ComponentLayoutInvalid`] when a type id was never registered.
    /// Neither call stores a query.
    pub fn register_query(&mut self, type_ids: &[u32]) -> Result<u32, CoreError> {
        self.storage.register_query(type_ids)
    }

    /// Refresh the query table and return its byte address as `u32`.
    ///
    /// `count` in each entry is the chunk's awake prefix. Chunks with no awake
    /// row are omitted. A repeat call at the same storage generation rewrites
    /// those counts in the existing buffer.
    ///
    /// # Errors
    ///
    /// [`CoreError::QueryInvalid`] when `query` was never registered or was released.
    pub fn query_chunks(&mut self, query: u32) -> Result<u32, CoreError> {
        self.storage.query_chunks(query)
    }

    /// Drop a query. An unknown handle does nothing.
    pub fn release_query(&mut self, query: u32) {
        self.storage.release_query(query);
    }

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
    /// Returns [`CoreError::BufferLengthMismatch`] before any read or write
    /// when `gens` differs in length from `slots`. The buffer name is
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

    // ─── Engine stats ─────────────────────────────────────────────────────────

    /// Alive entity and transform-node counts: `{"entities":N,"transforms":M}`.
    ///
    /// `M` is [`TransformSystem::count`].
    pub fn stats(&self) -> String {
        format!(
            r#"{{"entities":{},"transforms":{}}}"#,
            self.entity_manager.count_entities(),
            self.transform_system.count()
        )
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
    /// Returns [`CoreError::BufferLengthMismatch`] before the empty-type
    /// shortcut when `out_gens` differs in length from `out_slots`.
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
    /// Returns [`CoreError::BufferLengthMismatch`] before any entity is created
    /// when `positions` has an odd length (the message's expected value is the
    /// next even length) or when `rotations.len()` is not `N`.
    /// Returns [`CoreError::EntityLimitReached`] when N is greater than the
    /// remaining entity capacity. Nothing is created in that case.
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

#[cfg(feature = "physics2d")]
impl Engine {
    /// Reads Rapier `is_enabled` for the body in `slot`.
    ///
    /// Not a `#[wasm_bindgen]` export. A missing world or slot is `false`.
    pub fn is_body_enabled(&self, slot: u32) -> bool {
        self.physics2d.is_body_enabled(slot)
    }
}

#[cfg(feature = "physics3d")]
impl Engine {
    /// Reads Rapier `is_enabled` for the body in `slot`.
    ///
    /// Not a `#[wasm_bindgen]` export. A missing world or slot is `false`.
    pub fn physics3d_is_body_enabled(&self, slot: u32) -> bool {
        let Ok(world) = self.world3d() else {
            return false;
        };
        world.is_body_enabled(slot)
    }
}

impl Engine {
    /// Shrink the query result buffer so tests can force
    /// [`CoreError::QueryCapacityExceeded`].
    ///
    /// Not a `#[wasm_bindgen]` export. Production code never resizes this buffer:
    /// its length is `max_entities`, so a normal query cannot exceed it.
    #[doc(hidden)]
    pub fn testing_shrink_query_buffer(&mut self, len: usize) {
        self.query_result_buffer.truncate(len);
    }
}

#[cfg(feature = "physics3d")]
impl Engine {
    /// Borrow the 3D world, or refuse when `physics3d_init` has not run.
    ///
    /// Not a `#[wasm_bindgen]` export.
    fn world3d(&self) -> Result<&PhysicsWorld3D, Physics3DError> {
        self.physics3d.world()
    }

    /// Check that `ptr` is the start of a live [`Self::alloc_shared_buffer`] allocation of this
    /// engine and that the allocation holds at least `count` `u32` slots.
    ///
    /// Not a `#[wasm_bindgen]` export. The overlap export uses the same registry lookup
    /// (`recorded`) before it writes. This method stays `pub` so a native test can drive that
    /// lookup with a full-width address, which the `u32` argument of the export cannot carry
    /// on a 64-bit host.
    ///
    /// # Errors
    /// Returns [`CoreError::InvalidSharedBuffer`] inside [`Physics3DError::Core`]. `len` is 0
    /// when `ptr` is null, is not the start of a live allocation, was freed, or belongs to
    /// another engine. `len` is the recorded byte length when the allocation is too short. The
    /// byte count is computed in `u64`, so `count * 4` cannot overflow.
    pub fn check_shared_u32_slots(&self, ptr: usize, count: u32) -> Result<(), Physics3DError> {
        self.physics3d
            .check_shared_u32_slots(ptr, count, &self.core.shared_buffers)
    }

    /// Floats of this world's path buffer. Not a wasm export.
    ///
    /// Exists for native tests. [`Self::physics3d_get_path_buffer_ptr_3d`] returns
    /// the address as `u32` (`bindings.rs:1881`), and that `u32` drops the high half
    /// on a 64-bit host. [`Self::check_shared_u32_slots`] stays public for the same
    /// reason (`bindings.rs:4333`).
    #[doc(hidden)]
    pub fn physics3d_path_buffer(&self) -> Result<&[f32], Physics3DError> {
        Ok(self.world3d()?.path_buffer())
    }

    /// Mutably borrow the 3D world, or refuse when `physics3d_init` has not run.
    ///
    /// Not a `#[wasm_bindgen]` export.
    fn world3d_mut(&mut self) -> Result<&mut PhysicsWorld3D, Physics3DError> {
        self.physics3d.world_mut()
    }
}

// ─── build-tools exports ──────────────────────────────────────────────────────

#[cfg(feature = "build-tools")]
#[wasm_bindgen]
pub fn build_bvh_buffer(vertices_flat: &[f32], indices_flat: &[u32]) -> Result<Vec<u8>, String> {
    crate::build_tools::build_bvh_buffer(vertices_flat, indices_flat)
}

#[cfg(feature = "build-tools")]
#[wasm_bindgen]
pub fn build_bvh_from_glb(glb_bytes: &[u8], mesh_name: Option<String>) -> Result<Vec<u8>, String> {
    crate::build_tools::build_bvh_from_glb(glb_bytes, mesh_name.as_deref())
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::unreachable,
        clippy::todo,
        clippy::unimplemented,
        reason = "test-only code"
    )]
    use super::*;
    use crate::ecs::error::CoreError;

    fn must_ok<T, E>(result: Result<T, E>) -> T {
        match result {
            Ok(value) => value,
            Err(_) => unreachable!(),
        }
    }

    #[test]
    fn test_query_entities_to_buffer() {
        let mut engine = Engine::new(100).expect("max entities");
        let t0 = must_ok(engine.register_component(&[0]));
        let t1 = must_ok(engine.register_component(&[0]));

        let e0 = engine.create_entity().expect("entity limit");
        let e1 = engine.create_entity().expect("entity limit");
        let e2 = engine.create_entity().expect("entity limit");

        // Add components to entities
        // e0 has t0 and t1
        engine
            .add_component(e0.index(), e0.generation(), t0, &[0u8; 4])
            .expect("component");
        engine
            .add_component(e0.index(), e0.generation(), t1, &[0u8; 4])
            .expect("component");
        // e1 has t0 only
        engine
            .add_component(e1.index(), e1.generation(), t0, &[0u8; 4])
            .expect("component");
        // e2 has t1 only
        engine
            .add_component(e2.index(), e2.generation(), t1, &[0u8; 4])
            .expect("component");

        // Query for t0
        let count = engine.query_entities_to_buffer(&[t0]).unwrap();
        assert_eq!(count, 2);
        assert_eq!(engine.get_query_result_capacity(), 100);

        let ptr = engine.get_query_result_ptr();
        // SAFETY: `ptr` is this engine's query buffer. `count` is what the query just wrote.
        unsafe {
            let slice = std::slice::from_raw_parts(ptr, count as usize);
            assert!(slice.contains(&e0.index()));
            assert!(slice.contains(&e1.index()));
            assert!(!slice.contains(&e2.index()));
        }

        // Query for both t0 and t1
        let count = engine.query_entities_to_buffer(&[t0, t1]).unwrap();
        assert_eq!(count, 1);
        // SAFETY: `ptr` is this engine's query buffer. `count` is what the query just wrote.
        unsafe {
            let slice = std::slice::from_raw_parts(ptr, count as usize);
            assert_eq!(slice[0], e0.index());
        }
    }

    #[test]
    fn test_query_entities_to_buffer_cap() {
        let max = 11_000u32;
        let mut engine = Engine::new(max).expect("max entities");
        assert_eq!(engine.get_query_result_capacity(), max);
        let t0 = must_ok(engine.register_component(&[0]));

        for _ in 0..max {
            let e = engine.create_entity().expect("entity limit");
            engine
                .add_component(e.index(), e.generation(), t0, &[0u8; 4])
                .expect("component");
        }

        let count = engine
            .query_entities_to_buffer(&[t0])
            .expect("11_000 matches fit in a buffer of max_entities");
        assert_eq!(count, max, "must not truncate at the old 10_000 cap");

        let ptr = engine.get_query_result_ptr();
        // SAFETY: `ptr` is this engine's query buffer. `count` is what the query just wrote.
        let slice = unsafe { std::slice::from_raw_parts(ptr, count as usize) };
        assert_eq!(slice[0], 0);
        assert_eq!(slice[max as usize - 1], max - 1);
    }

    #[test]
    fn test_query_result_buffer_is_per_engine() {
        let mut a = Engine::new(8).expect("max entities");
        let mut b = Engine::new(4).expect("max entities");
        assert_eq!(a.get_query_result_capacity(), 8);
        assert_eq!(b.get_query_result_capacity(), 4);
        assert_ne!(
            a.get_query_result_ptr(),
            b.get_query_result_ptr(),
            "two engines must not share the query buffer"
        );

        let ta = must_ok(a.register_component(&[0]));
        let tb = must_ok(b.register_component(&[0]));
        let ea = a.create_entity().expect("entity limit");
        a.add_component(ea.index(), ea.generation(), ta, &[1, 0, 0, 0])
            .expect("component");
        let eb = b.create_entity().expect("entity limit");
        b.add_component(eb.index(), eb.generation(), tb, &[2, 0, 0, 0])
            .expect("component");
        assert_eq!(a.query_entities_to_buffer(&[ta]).unwrap(), 1);
        let ptr_a = a.get_query_result_ptr();
        // SAFETY: `ptr_a` is engine A's query buffer. The query wrote one id there.
        let a_id = unsafe { *ptr_a };

        assert_eq!(b.query_entities_to_buffer(&[tb]).unwrap(), 1);
        // SAFETY: the pointer is engine B's query buffer. The query wrote one id there.
        let b_id = unsafe { *b.get_query_result_ptr() };

        assert_eq!(
            // SAFETY: `ptr_a` is still engine A's buffer. Engine B does not alias it.
            unsafe { *ptr_a },
            a_id,
            "engine B must not overwrite engine A"
        );
        assert_eq!(a_id, ea.index());
        assert_eq!(b_id, eb.index());
    }

    #[test]
    fn set_components_bulk_returns_a_typed_error_when_storage_rejects_the_write() {
        let made = Engine::new(4).and_then(|mut engine| {
            let e = engine.create_entity()?;
            Ok((engine, e))
        });
        let Ok((mut engine, e)) = made else {
            unreachable!("Engine::new(4) and one entity always succeed");
        };
        let type_id = must_ok(engine.register_component(&[0]));

        let result =
            engine.set_components_bulk(&[e.index()], &[e.generation()], type_id, &[9u8; 8]);

        assert_eq!(
            result,
            Err(CoreError::BufferLengthMismatch {
                buffer: "data",
                expected: 4,
                actual: 8
            })
        );
        assert_eq!(
            engine.get_component_raw(e.index(), e.generation(), type_id),
            Ok(Vec::<u8>::new())
        );
    }

    #[test]
    fn set_components_bulk_rejects_a_fixed_size_mismatch_before_writing_the_first_entity() {
        let made = Engine::new(4).and_then(|mut engine| {
            let first = engine.create_entity()?;
            let second = engine.create_entity()?;
            Ok((engine, first, second))
        });
        let Ok((mut engine, first, second)) = made else {
            unreachable!("Engine::new(4) and two entities always succeed");
        };
        let type_id = must_ok(engine.register_component(&[0]));
        let added_first =
            engine.add_component(first.index(), first.generation(), type_id, &[1, 2, 3, 4]);
        assert_eq!(added_first, Ok(true));

        let result = engine.set_components_bulk(
            &[first.index(), second.index()],
            &[first.generation(), second.generation()],
            type_id,
            &[9u8; 16],
        );

        assert_eq!(
            result,
            Err(CoreError::BufferLengthMismatch {
                buffer: "data",
                expected: 8,
                actual: 16
            })
        );
        assert_eq!(
            engine.get_component_raw(first.index(), first.generation(), type_id),
            Ok(vec![1, 2, 3, 4])
        );
        assert_eq!(
            engine.get_component_raw(second.index(), second.generation(), type_id),
            Ok(Vec::<u8>::new())
        );
    }

    #[test]
    fn set_components_bulk_keeps_written_rows_when_a_later_width_is_wrong() {
        let made = Engine::new(4).and_then(|mut engine| {
            let first = engine.create_entity()?;
            let second = engine.create_entity()?;
            Ok((engine, first, second))
        });
        let Ok((mut engine, first, second)) = made else {
            unreachable!("Engine::new(4) and two entities always succeed");
        };
        let type_id = must_ok(engine.register_component(&[0]));
        let written = engine.set_components_bulk(
            &[first.index(), second.index()],
            &[first.generation(), second.generation()],
            type_id,
            &[1, 2, 3, 4, 5, 6, 7, 8],
        );
        assert_eq!(written, Ok(()));

        let result = engine.set_components_bulk(
            &[first.index(), second.index()],
            &[first.generation(), second.generation()],
            type_id,
            &[9u8; 16],
        );

        assert_eq!(
            result,
            Err(CoreError::BufferLengthMismatch {
                buffer: "data",
                expected: 8,
                actual: 16
            })
        );
        assert_eq!(
            engine.get_component_raw(first.index(), first.generation(), type_id),
            Ok(vec![1, 2, 3, 4])
        );
        assert_eq!(
            engine.get_component_raw(second.index(), second.generation(), type_id),
            Ok(vec![5, 6, 7, 8])
        );
    }

    #[test]
    fn test_query_entities_to_buffer_exceeds_capacity() {
        assert_eq!(
            QUERY_EXCEEDED_BUFFER_CAPACITY,
            "query exceeded the buffer capacity"
        );

        let mut engine = Engine::new(4).expect("max entities");
        let t0 = must_ok(engine.register_component(&[0]));
        for _ in 0..4 {
            let e = engine.create_entity().expect("entity limit");
            engine
                .add_component(e.index(), e.generation(), t0, &[0u8; 4])
                .expect("component");
        }

        // Force a buffer shorter than the match set. Production code never resizes it.
        engine.testing_shrink_query_buffer(2);
        let before = engine.query_result_buffer.clone();

        let err = engine
            .query_entities_to_buffer(&[t0])
            .expect_err("must not return a short count");
        assert_eq!(err.code(), "CORE:QUERY_CAPACITY_EXCEEDED");
        assert!(
            err.to_string().contains(QUERY_EXCEEDED_BUFFER_CAPACITY),
            "message must say the query exceeded the buffer capacity, got {err}"
        );
        match err {
            CoreError::QueryCapacityExceeded { matches, capacity } => {
                assert_eq!(matches, 4);
                assert_eq!(capacity, 2);
            }
            other => panic!("unexpected {other:?}"),
        }

        assert_eq!(
            engine.query_result_buffer, before,
            "overflow must not write a partial result"
        );
    }

    #[cfg(feature = "physics3d")]
    #[test]
    fn test_physics3d_rebuild_mesh_collider_binding_happy_path() {
        let mut engine = Engine::new(64).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 64);
        assert_eq!(
            engine.physics3d_add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.0, 0.0),
            Ok(true)
        );

        let verts: Vec<f32> = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
        let idxs: Vec<u32> = vec![0, 1, 2];
        assert_eq!(
            engine.physics3d_add_mesh_collider(
                0,
                &verts,
                &idxs,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                42
            ),
            Ok(true)
        );

        let new_verts: Vec<f32> = vec![0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 3.0, 0.0];
        let new_idxs: Vec<u32> = vec![0, 1, 2];
        assert_eq!(
            engine.physics3d_rebuild_mesh_collider(
                0,
                42,
                &new_verts,
                &new_idxs,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF
            ),
            Ok(true)
        );
    }

    #[cfg(feature = "physics3d")]
    #[test]
    fn test_physics3d_rebuild_mesh_collider_binding_returns_not_initialized_when_no_world() {
        let mut engine = Engine::new(64).expect("max entities");
        // physics3d not initialised.
        let verts: Vec<f32> = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
        let idxs: Vec<u32> = vec![0, 1, 2];
        assert_eq!(
            engine.physics3d_rebuild_mesh_collider(
                0,
                1,
                &verts,
                &idxs,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF
            ),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    /// The registry stores alignment 8 for every live shared buffer.
    #[test]
    fn unsafe_site_u001_records_align_8() {
        let mut engine = Engine::new(1).unwrap_or_else(|err| {
            assert_eq!("", err.code());
            std::process::abort();
        });
        let lengths = [1usize, 3, 9, 8];
        let mut ptrs = [0usize; 4];
        for (index, length) in lengths.iter().copied().enumerate() {
            let ptr = engine.alloc_shared_buffer(length);
            assert_ne!(ptr, 0);
            assert_eq!(ptr % 8, 0);
            let Some((_, align)) = engine.shared_buffers.recorded(ptr) else {
                assert_eq!("", "missing shared buffer");
                return;
            };
            assert_eq!(align, 8);
            ptrs[index] = ptr;
        }
        for (index, length) in lengths.iter().copied().enumerate() {
            assert_eq!(engine.free_shared_buffer(ptrs[index], length), Ok(()));
        }
    }

    /// Allocation failure of `transform_history_commit` on a native host.
    /// A process-wide counter would count other lib tests. The flag is per thread.
    #[cfg(all(test, not(target_arch = "wasm32")))]
    mod history_commit_failure {
        use std::alloc::{GlobalAlloc, Layout, System};
        use std::cell::Cell;

        use super::super::*;

        thread_local! {
            static FAIL_LARGE: Cell<bool> = const { Cell::new(false) };
        }

        struct ResetFail;

        impl Drop for ResetFail {
            fn drop(&mut self) {
                FAIL_LARGE.with(|flag| flag.set(false));
            }
        }

        // SAFETY: forwards to the system allocator, except a large request made while
        // `FAIL_LARGE` is set on this thread, which returns null so `try_reserve_exact` fails.
        unsafe impl GlobalAlloc for FailLarge {
            unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
                let fail = FAIL_LARGE.with(Cell::get);
                if fail && layout.size() >= 1024 {
                    return std::ptr::null_mut();
                }
                // SAFETY: `layout` is the layout the caller passed to this allocator.
                unsafe { System.alloc(layout) }
            }

            unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
                // SAFETY: `ptr` and `layout` are the pair this allocator returned.
                unsafe { System.dealloc(ptr, layout) }
            }

            unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
                let fail = FAIL_LARGE.with(Cell::get);
                if fail && new_size >= 1024 {
                    return std::ptr::null_mut();
                }
                // SAFETY: `ptr` and `layout` are the pair this allocator returned.
                unsafe { System.realloc(ptr, layout, new_size) }
            }
        }

        struct FailLarge;

        #[global_allocator]
        static GLOBAL: FailLarge = FailLarge;

        #[test]
        fn history_pair_bytes_fits_67108864_entities_when_usize_is_64_bits() {
            assert_eq!(usize::BITS, 64);
            let smallest_wasm32_overflow = 67_108_864u32;
            let product = u64::from(smallest_wasm32_overflow) * 64;
            assert_eq!(product, 1u64 << 32);
            match history_pair_bytes(smallest_wasm32_overflow) {
                Some(bytes) => assert_eq!(bytes, product as usize),
                None => assert_eq!(0, 1),
            }
            match history_pair_bytes(u32::MAX) {
                Some(bytes) => assert_eq!(bytes, usize::try_from(u32::MAX).unwrap_or(0) * 64),
                None => assert_eq!(0, 1),
            }
        }

        #[test]
        fn history_commit_allocation_failure_stores_nothing_and_does_not_flip_parity() {
            let mut engine = match Engine::new(64) {
                Ok(engine) => engine,
                Err(err) => {
                    assert_eq!(err.code(), "");
                    return;
                }
            };
            FAIL_LARGE.with(|flag| flag.set(true));
            let _reset = ResetFail;
            let shown = format!("{:?}", engine.transform_history_commit());
            let ptr0 = engine.transform_history_ptr(0);
            let ptr1 = engine.transform_history_ptr(1);
            let parity = engine.transform_history.current;
            FAIL_LARGE.with(|flag| flag.set(false));
            let next = format!("{:?}", engine.transform_history_commit());
            assert_eq!(ptr0, 0);
            assert_eq!(ptr1, 0);
            assert_eq!(parity, None);
            assert_eq!(shown, "Err(HistoryBuffersUnavailable { max_entities: 64 })");
            assert_eq!(next, "Ok(0)");
        }
    }
}

/// Smallest `max_entities` whose history pair overflows a 32-bit `usize`.
#[cfg(all(test, target_arch = "wasm32"))]
mod history_commit_overflow {
    use super::*;
    use crate::ecs::entity::EntityManager;
    use wasm_bindgen_test::wasm_bindgen_test;

    const SMALLEST_OVERFLOW: u32 = 67_108_864;

    #[wasm_bindgen_test]
    fn smallest_wasm32_input_overflows_and_stores_nothing() {
        match history_pair_bytes(SMALLEST_OVERFLOW - 1) {
            Some(_) => {}
            None => assert_eq!(0, 1),
        }
        match history_pair_bytes(SMALLEST_OVERFLOW) {
            None => {}
            Some(bytes) => assert_eq!(bytes, 1),
        }
        let mut engine = match Engine::new(1) {
            Ok(engine) => engine,
            Err(err) => {
                assert_eq!(err.code(), "");
                return;
            }
        };
        engine.entity_manager = EntityManager::with_unreserved_limit(SMALLEST_OVERFLOW);
        let shown = format!("{:?}", engine.transform_history_commit());
        assert_eq!(engine.transform_history_ptr(0), 0);
        assert_eq!(engine.transform_history_ptr(1), 0);
        assert_eq!(engine.transform_history.current, None);
        assert_eq!(
            shown,
            "Err(HistoryBuffersUnavailable { max_entities: 67108864 })"
        );
    }
}

#[cfg(all(test, feature = "physics3d"))]
mod multi_engine_state;
