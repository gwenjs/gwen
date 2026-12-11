use super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Component queries ────────────────────────────────────────────────────
    // Note: query_entities(&mut self) and query_entities_to_buffer(&mut self)
    // take `&mut self` because filling a chunk query rewrites its table.

    /// Update the archetype of an entity after component changes.
    /// Pass the full list of component type IDs currently on the entity.
    /// Cannot fail: both parameters are unused; the body is empty.
    pub fn update_entity_archetype(&mut self, _index: u32, _component_type_ids: &[u32]) {
        // No-op in archetype-based storage as it's handled automatically
        // in add_component/remove_component.
    }

    /// Remove an entity from the query system cache.
    /// Must be called after delete_entity so the query system stops returning
    /// the destroyed entity in subsequent queries.
    /// Cannot fail: the body ignores the index; deleting the entity drops its row.
    pub fn remove_entity_from_query(&mut self, _index: u32) {
        // Chunk queries read the store. Deleting the entity drops its row.
    }

    /// Get the current generation for a slot index.
    /// Returns u32::MAX if the index is out of bounds.
    /// Used by the TS bridge to reconstruct packed EntityIds from query results.
    /// Cannot fail: records.get, then unwrap_or(u32::MAX).
    pub fn get_entity_generation(&self, index: u32) -> u32 {
        self.core.get_entity_generation(index)
    }

    /// Query entities that have ALL the listed component types.
    /// Returns a flat `Uint32Array` of entity indices.
    pub fn query_entities(&mut self, component_type_ids: &[u32]) -> Result<Vec<u32>, CoreError> {
        let matches = self.storage.count_awake(component_type_ids)?;
        let mut slots = vec![0u32; matches];
        let mut gens = vec![0u32; matches];
        let written = self
            .storage
            .write_awake(component_type_ids, &mut slots, &mut gens)?;
        slots.truncate(written);
        Ok(slots)
    }

    /// Query entities and copy every match into this engine's result buffer.
    ///
    /// The buffer length is fixed at construction (`max_entities`). Read it
    /// with [`Self::get_query_result_capacity`] and the pointer with
    /// [`Self::get_query_result_ptr`]. This avoids allocating a new result `Vec`.
    ///
    /// # Errors
    ///
    /// Returns an error when the number of matches exceeds the buffer capacity.
    /// The buffer is left unchanged. The call does not report a truncated count.
    ///
    /// # Example
    /// ```rust
    /// # use gwen_core::bindings::Engine;
    /// # let mut engine = Engine::new(100).expect("max entities");
    /// let count = engine.query_entities_to_buffer(&[0, 1]).unwrap();
    /// let ptr = engine.get_query_result_ptr();
    /// // Read `count` entity ids from `ptr` in JS. The view length is
    /// // `engine.get_query_result_capacity()`, not a fixed 10_000.
    /// let _ = (count, ptr);
    /// ```
    pub fn query_entities_to_buffer(
        &mut self,
        component_type_ids: &[u32],
    ) -> Result<u32, CoreError> {
        let matches = self.storage.count_awake(component_type_ids)?;
        if matches > self.query_result_buffer.len() {
            return Err(CoreError::QueryCapacityExceeded {
                matches: matches as u32,
                capacity: self.query_result_buffer.len() as u32,
            });
        }
        let mut gens = vec![0u32; matches];
        let core = &mut self.core;
        let written = core.storage.write_awake(
            component_type_ids,
            &mut core.query_result_buffer[..matches],
            &mut gens,
        )?;
        Ok(written as u32)
    }

    /// Pointer to this engine's query result buffer.
    ///
    /// Use this to read the results of the last successful
    /// `query_entities_to_buffer` call from JavaScript without allocations.
    /// Each `Engine` owns its buffer. The pointer stays valid for the life of
    /// this engine because the buffer is never reallocated.
    /// Cannot fail: returns Vec::as_ptr; no index.
    pub fn get_query_result_ptr(&self) -> *const u32 {
        self.query_result_buffer.as_ptr()
    }

    /// Number of entity ids this engine's query result buffer can hold.
    ///
    /// This is the length allocated in [`Engine::new`] from `max_entities`.
    /// JavaScript must use this value as the view length. It does not change,
    /// and it is not inferred from the configured `maxEntities` on the JS side.
    /// Cannot fail: returns the buffer length cast to u32; the cast truncates.
    pub fn get_query_result_capacity(&self) -> u32 {
        self.query_result_buffer.len() as u32
    }
}
