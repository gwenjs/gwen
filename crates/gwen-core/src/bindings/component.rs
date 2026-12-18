use super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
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
    /// [`CoreError::ComponentTypeInUse`] (`CORE:COMPONENT_TYPE_IN_USE`) when a
    /// row of `type_id` is still stored or a live query lists it.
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
    /// Cannot fail: returns the stored generation; a lane write does not change it.
    pub fn storage_generation(&self) -> u32 {
        self.core.storage_generation()
    }

    /// Address of the 512-byte staging buffer.
    ///
    /// wasm32 returns the real address. A 64-bit host returns 0 when the
    /// address does not fit in `u32`. The buffer itself stays inside the engine.
    /// Cannot fail: returns the staging address as u32, or 0 when it does not fit.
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
        let accepted = self.core.set_entity_dormant(index, generation, dormant)?;
        self.follow_dormant(index, dormant, accepted);
        Ok(accepted)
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
    /// [`CoreError::QueryInvalid`] (`CORE:QUERY_INVALID`) when `type_ids` is empty.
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
    /// Cannot fail: forwards the handle; an unknown handle does nothing.
    pub fn release_query(&mut self, query: u32) {
        self.storage.release_query(query);
    }
}
