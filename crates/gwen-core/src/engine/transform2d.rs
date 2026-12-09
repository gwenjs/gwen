//! 2D transform methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;
use crate::transform::Transform;
use crate::transform_math::Vec2;

impl EngineCore {
    /// Register a transform for the given entity. Must be called after `create_entity`.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityNotAlive`] when `index` has no live entity. No node is stored.
    pub fn add_entity_transform(
        &mut self,
        index: u32,
        x: f32,
        y: f32,
        rotation: f32,
        scale_x: f32,
        scale_y: f32,
    ) -> Result<(), CoreError> {
        let entity = self.live_entity(index)?;
        self.transform_system.add_transform(
            entity,
            Transform {
                position: Vec2::new(x, y),
                rotation,
                scale: Vec2::new(scale_x, scale_y),
            },
        );
        Ok(())
    }

    /// Set the parent of `child_index` to `parent_index`.
    /// `parent_index == u32::MAX` detaches. With `keep_world_pos`, a detach keeps the
    /// world position and rotation of the child.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidParent`] when `child_index == parent_index`
    /// or when the parent is a descendant of the child. The hierarchy is unchanged.
    pub fn set_entity_parent(
        &mut self,
        child_index: u32,
        parent_index: u32,
        keep_world_pos: bool,
    ) -> Result<(), CoreError> {
        if parent_index != u32::MAX && child_index == parent_index {
            return Err(CoreError::InvalidParent {
                child: child_index,
                parent: parent_index,
            });
        }

        let child_gen = self.get_entity_generation(child_index);
        let child = EntityId::from_parts(child_index, child_gen);

        let parent = if parent_index == u32::MAX {
            None
        } else {
            let parent_gen = self.get_entity_generation(parent_index);
            Some(EntityId::from_parts(parent_index, parent_gen))
        };

        if keep_world_pos {
            let world_pos = self
                .transform_system
                .get_transform(child)
                .map(|t| t.world_position())
                .unwrap_or(Vec2::zero());
            let world_rot = self
                .transform_system
                .get_transform(child)
                .map(|t| t.world_rotation())
                .unwrap_or(0.0);

            self.transform_system.set_parent(child, parent)?;

            if let Some(node) = self.transform_system.get_transform_mut(child) {
                if parent.is_none() {
                    node.set_position(world_pos);
                    node.set_rotation(world_rot);
                }
            }
        } else {
            self.transform_system.set_parent(child, parent)?;
        }
        Ok(())
    }

    /// Translate entity's local position by (dx, dy). Marks transform dirty.
    pub fn translate_entity(&mut self, index: u32, dx: f32, dy: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform_system.get_transform_mut(entity) {
            let pos = node.position();
            node.set_position(Vec2::new(pos.x + dx, pos.y + dy));
        }
    }

    /// Set entity local position.
    pub fn set_entity_local_position(&mut self, index: u32, x: f32, y: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform_system.get_transform_mut(entity) {
            node.set_position(Vec2::new(x, y));
        }
    }

    /// Set entity local rotation in radians.
    pub fn set_entity_local_rotation(&mut self, index: u32, rotation: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform_system.get_transform_mut(entity) {
            node.set_rotation(rotation);
        }
    }

    /// Set entity local scale.
    pub fn set_entity_local_scale(&mut self, index: u32, scale_x: f32, scale_y: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform_system.get_transform_mut(entity) {
            node.set_scale(Vec2::new(scale_x, scale_y));
        }
    }

    /// Get entity local position x.
    pub fn get_entity_local_x(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.position().x)
            .unwrap_or(0.0)
    }

    /// Get entity local position y.
    pub fn get_entity_local_y(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.position().y)
            .unwrap_or(0.0)
    }

    /// Get entity world position x (requires `update_transforms` to have been called this frame).
    pub fn get_entity_world_x(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.world_position().x)
            .unwrap_or(0.0)
    }

    /// Get entity world position y.
    pub fn get_entity_world_y(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.world_position().y)
            .unwrap_or(0.0)
    }

    /// Get entity world rotation.
    pub fn get_entity_world_rotation(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.world_rotation())
            .unwrap_or(0.0)
    }

    /// Get entity local rotation in radians.
    pub fn get_entity_local_rotation(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.rotation())
            .unwrap_or(0.0)
    }

    /// Returns true if the entity has a parent in the TransformSystem.
    pub fn has_entity_parent(&self, index: u32) -> bool {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.parent().is_some())
            .unwrap_or(false)
    }

    /// Returns true if the entity has a 2D transform node. Never reads the 3D store.
    pub fn has_entity_transform(&self, index: u32) -> bool {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system.get_transform(entity).is_some()
    }

    /// Propagate dirty transforms from roots to leaves, in 2D and in 3D.
    ///
    /// After this call, the world readers return up-to-date values.
    pub fn update_transforms(&mut self) {
        self.transform_system.update();
        self.transform3d_system.update();
    }

    /// Marks the transform at `index` so the next history commit sets bit 2.
    ///
    /// No transform for the current generation: the call changes nothing.
    pub fn mark_entity_teleport(&mut self, index: u32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system.mark_pending_snap(entity);
    }
}
