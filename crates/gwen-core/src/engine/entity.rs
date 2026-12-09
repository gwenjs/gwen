//! Entity methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;

impl EngineCore {
    /// Create a new entity and return its id.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityLimitReached`] when the entity limit is reached.
    /// No entity is created.
    pub fn create_entity(&mut self) -> Result<EntityId, CoreError> {
        self.entity_manager.create_entity().map_err(CoreError::from)
    }

    /// Delete an entity. Requires the full `{index, generation}` pair so
    /// that stale handles are correctly rejected.
    ///
    /// `Ok(false)` is a dead or stale id, or an entity the store does not hold.
    /// The 2D and the 3D node of the entity go with it.
    pub fn delete_entity(&mut self, index: u32, generation: u32) -> Result<bool, CoreError> {
        let id = EntityId::from_parts(index, generation);
        if !self.entity_manager.is_alive(id) {
            return Ok(false);
        }
        // The store bumps its slot generation here. The entity manager bumps
        // the same slot on the next reuse, so the two counters meet again.
        if !self.storage.delete_entity(index, generation)? {
            return Ok(false);
        }
        let deleted = self.entity_manager.delete_entity(id);
        if deleted {
            self.transform_system.remove_transform(id);
            self.transform3d_system.remove_transform(id);
        }
        Ok(deleted)
    }

    /// Get count of live entities.
    pub fn count_entities(&self) -> u32 {
        self.entity_manager.count_entities()
    }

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

    /// Set or clear the dormant flag of the row of a live entity.
    ///
    /// `Ok(false)` is a dead or stale entity, or an entity with no component
    /// row. Dormancy lives on the row, so an entity with no components cannot
    /// be dormant and this call changes nothing. The same state again is
    /// `Ok(true)` and does not bump the storage generation.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn set_entity_dormant(
        &mut self,
        index: u32,
        generation: u32,
        dormant: bool,
    ) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        self.storage.set_dormant(index, generation, dormant)
    }

    /// `true` when the live row is dormant.
    ///
    /// A dead entity, a stale generation, or an entity with no row is `false`.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn is_entity_dormant(&self, index: u32, generation: u32) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        match self.storage.is_dormant(index, generation)? {
            Some(dormant) => Ok(dormant),
            None => Ok(false),
        }
    }
}
