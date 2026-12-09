//! Entity methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;

impl EngineCore {
    /// Check if an entity is alive. Requires `{index, generation}`: returns `false`
    /// for any stale handle whose generation no longer matches.
    pub fn is_alive(&self, index: u32, generation: u32) -> bool {
        self.entity_manager
            .is_alive(EntityId::from_parts(index, generation))
    }

    /// The current generation of slot `index`, or `u32::MAX` when it is out of bounds.
    pub fn get_entity_generation(&self, index: u32) -> u32 {
        self.entity_manager
            .get_generation(index)
            .unwrap_or(u32::MAX)
    }

    /// The live entity at slot `index`.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityNotAlive`] when the slot holds no live entity.
    pub fn live_entity(&self, index: u32) -> Result<EntityId, CoreError> {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if self.entity_manager.is_alive(entity) {
            Ok(entity)
        } else {
            Err(CoreError::EntityNotAlive { index })
        }
    }
}
