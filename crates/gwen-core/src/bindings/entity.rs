use super::{CoreError, Engine, JsEntityId};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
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
    /// Cannot fail: returns the stored live count; no argument.
    pub fn count_entities(&self) -> u32 {
        self.core.count_entities()
    }

    /// Check if entity is alive. Requires `{index, generation}` – returns
    /// `false` for any stale handle whose generation no longer matches.
    /// Cannot fail: an index past records returns false.
    pub fn is_alive(&self, index: u32, generation: u32) -> bool {
        self.core.is_alive(index, generation)
    }
}
