//! Entity methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;
use crate::transform::{TRANSFORM3D_STRIDE, TRANSFORM_STRIDE};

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
    /// The 2D and the 3D node of the entity go with it, and its slot of each history buffer is
    /// zeroed at once: the next entity of the slot never reads this pose.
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
            self.transform_history
                .write_both(index, &[0u8; TRANSFORM_STRIDE]);
            self.transform3d_history
                .write_both(index, &[0u8; TRANSFORM3D_STRIDE]);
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
        self.storage.register(lane_kinds)
    }

    /// Frees a component type id that no longer has rows.
    ///
    /// An unknown id, or an id that is already free, returns `Ok(())`.
    ///
    /// # Errors
    ///
    /// [`CoreError::ComponentTypeInUse`] when a row of `type_id` is still
    /// stored or a live query lists it. Nothing changes.
    pub fn release_component(&mut self, type_id: u32) -> Result<(), CoreError> {
        self.storage.release(type_id)
    }

    /// Add or overwrite one component row.
    ///
    /// `Ok(false)` is a dead or stale entity. A wrong length or an unregistered
    /// type is [`CoreError::ComponentLayoutInvalid`] and writes nothing.
    /// An in-place overwrite does not bump [`Self::storage_generation`].
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn add_component(
        &mut self,
        index: u32,
        generation: u32,
        component_type_id: u32,
        data: &[u8],
    ) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        self.storage.add(index, generation, component_type_id, data)
    }

    /// Remove a component from an entity.
    ///
    /// `Ok(false)` is a dead entity, a stale generation, or a type the entity
    /// does not have.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn remove_component(
        &mut self,
        index: u32,
        generation: u32,
        component_type_id: u32,
    ) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        self.storage.remove(index, generation, component_type_id)
    }

    /// Check if an entity has a component. A dead or stale entity has none.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn has_component(
        &self,
        index: u32,
        generation: u32,
        component_type_id: u32,
    ) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        self.storage.has(index, generation, component_type_id)
    }

    /// Get raw component bytes for an entity (an empty `Vec` if not found).
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn get_component_raw(
        &self,
        index: u32,
        generation: u32,
        component_type_id: u32,
    ) -> Result<Vec<u8>, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(Vec::new());
        }
        let width = self
            .storage
            .layout(component_type_id)
            .map(|layout| usize::from(layout.row_bytes))
            .unwrap_or(0);
        if width == 0 {
            return Ok(Vec::new());
        }
        let mut bytes = vec![0u8; width];
        if self
            .storage
            .copy_row(index, generation, component_type_id, &mut bytes)?
        {
            Ok(bytes)
        } else {
            Ok(Vec::new())
        }
    }

    /// Storage generation. A lane write does not change it.
    pub fn storage_generation(&self) -> u32 {
        self.storage.generation()
    }

    /// Address of the 512-byte staging buffer.
    ///
    /// wasm32 returns the real address. A 64-bit host returns 0 when the
    /// address does not fit in `u32`.
    pub fn component_staging_ptr(&self) -> u32 {
        u32::try_from(self.storage.staging().as_ptr() as usize).unwrap_or(0)
    }

    /// Upsert from `staging[0..rowBytes]`.
    ///
    /// `Ok(false)` is a dead or stale entity. The staging bytes stay as the
    /// caller left them.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn write_component_staged(
        &mut self,
        index: u32,
        generation: u32,
        type_id: u32,
    ) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        self.storage.write_staged(index, generation, type_id)
    }

    /// Copy the row into the staging buffer.
    ///
    /// `Ok(false)` is a dead entity, a stale generation, or a missing component.
    /// The staging bytes are then unchanged.
    ///
    /// # Errors
    ///
    /// Returns the [`CoreError`] of the store.
    pub fn read_component_staged(
        &mut self,
        index: u32,
        generation: u32,
        type_id: u32,
    ) -> Result<bool, CoreError> {
        if !self
            .entity_manager
            .is_alive(EntityId::from_parts(index, generation))
        {
            return Ok(false);
        }
        self.storage.read_staged(index, generation, type_id)
    }
}
