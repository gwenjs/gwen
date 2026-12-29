//! 2D transform methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;
use crate::engine::history::{history_pair_bytes, write_history_slot};
use crate::transform::{Transform, TRANSFORM_STRIDE};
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

    /// Set the parent of `child_index`. `u32::MAX` detaches; `keep_world_pos` keeps the world pose.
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

    /// Get entity world scale x. 1 without a node.
    pub fn get_entity_world_scale_x(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.world_scale().x)
            .unwrap_or(1.0)
    }

    /// Get entity world scale y. 1 without a node.
    pub fn get_entity_world_scale_y(&self, index: u32) -> f32 {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system
            .get_transform(entity)
            .map(|t| t.world_scale().y)
            .unwrap_or(1.0)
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
    /// Then writes the world pose of each node created since the last commit or publication into
    /// both history buffers of its system, teleport bit set. Other slots are left as they are.
    pub fn update_transforms(&mut self) {
        self.transform_system.update();
        self.transform3d_system.update();
        let history = &mut self.transform_history;
        self.transform_system
            .publish_new(|index, packed| history.write_both(index, packed));
        let history = &mut self.transform3d_history;
        self.transform3d_system
            .publish_new(|index, packed| history.write_both(index, packed));
    }

    /// Marks the transform at `index` so the next history commit sets bit 2. No node: no change.
    pub fn mark_entity_teleport(&mut self, index: u32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform_system.mark_pending_snap(entity);
    }

    /// Writes the world pose of the node at `index` into both history buffers now, teleport bit
    /// set, so a render before the next commit reads this pose: it cannot interpolate from a pose
    /// the node had before (a pooled entity's previous life). The next commit keeps the bit.
    ///
    /// The node's ancestors and its whole subtree are recomputed, and the node and its subtree
    /// are written, so a child keeps the pose of its snapped parent; a sibling is left to the
    /// next update.
    ///
    /// Before the first commit the world pose is current, no buffer is written, and the call
    /// returns `false`. For a dead entity, and without a node, it returns `false` and changes
    /// nothing.
    pub fn transform_history_snap(&mut self, index: u32) -> bool {
        let generation = self.get_entity_generation(index);
        if !self.is_alive(index, generation) {
            return false;
        }
        let entity = EntityId::from_parts(index, generation);
        let buffers = &mut self.transform_history.buffers;
        self.transform_system.snap_subtree(entity, |node, packed| {
            let mut stored = true;
            for buffer in buffers.iter_mut() {
                stored &= write_history_slot(buffer, node.index(), packed);
            }
            stored
        })
    }

    /// Writes the world pose of every transform into the next history buffer.
    ///
    /// The first call allocates two zeroed buffers of `max_entities * 32` bytes each. Returns the
    /// buffer just written, `0` or `1`, and alternates. A slot with no node, or of a deleted
    /// entity, stays 32 zero bytes. The teleport mark clears once its slot is stored.
    ///
    /// Bit 2 is also set, for this commit only, on a node whose local scale changed sign on an
    /// axis since the previous commit, and on its subtree.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::HistoryBuffersUnavailable`] when the buffers cannot be allocated.
    /// The history state is unchanged.
    pub fn transform_history_commit(&mut self) -> Result<u32, CoreError> {
        let unallocated = self
            .transform_history
            .buffers
            .first()
            .is_none_or(|buffer| buffer.is_empty());
        if unallocated {
            let max_entities = self.entity_manager.max_entities();
            let unavailable = CoreError::HistoryBuffersUnavailable { max_entities };
            let Some(pair_bytes) = history_pair_bytes(max_entities) else {
                return Err(unavailable);
            };
            let Some(one) = pair_bytes.checked_div(2) else {
                return Err(unavailable);
            };
            let mut first = Vec::new();
            let mut second = Vec::new();
            if first.try_reserve_exact(one).is_err() || second.try_reserve_exact(one).is_err() {
                return Err(unavailable);
            }
            if first.capacity() < one || second.capacity() < one {
                return Err(unavailable);
            }
            first.resize(one, 0);
            second.resize(one, 0);
            self.transform_history.buffers = [first, second];
        }

        let write_at = match self.transform_history.current {
            Some(0) => 1u32,
            _ => 0,
        };
        let buffer_index = if write_at == 0 { 0usize } else { 1usize };
        let filled = self
            .transform_history
            .buffers
            .get_mut(buffer_index)
            .is_some_and(|buffer| {
                buffer.fill(0);
                true
            });
        if !filled {
            return Err(CoreError::HistoryBuffersUnavailable {
                max_entities: self.entity_manager.max_entities(),
            });
        }

        let max_entities = self.entity_manager.max_entities();
        for index in 0..max_entities {
            let generation = self.get_entity_generation(index);
            // A deleted wasm entity keeps its record, not its transform node, and
            // `delete_entity` zeroed its slot. A missing record is packed: the node
            // is keyed by this generation, which is u32::MAX until the slot exists.
            let wasm_record = self.entity_manager.get_generation(index).is_some();
            if wasm_record && !self.is_alive(index, generation) {
                continue;
            }
            let entity = EntityId::from_parts(index, generation);
            let mut packed = [0u8; TRANSFORM_STRIDE];
            if !self.transform_system.pack_history_slot(entity, &mut packed) {
                continue;
            }
            let stored = self
                .transform_history
                .buffers
                .get_mut(buffer_index)
                .is_some_and(|buffer| write_history_slot(buffer, index, &packed));
            if stored {
                self.transform_system.clear_pending_snap(entity);
            }
        }
        self.transform_system.forget_new();
        self.transform_history.current = Some(write_at);
        Ok(write_at)
    }

    /// Byte address of history buffer `0` or `1`; `0` before the first commit or for `buffer > 1`.
    pub fn transform_history_ptr(&self, buffer: u32) -> usize {
        if buffer > 1 {
            return 0;
        }
        let Ok(index) = usize::try_from(buffer) else {
            return 0;
        };
        let Some(bytes) = self.transform_history.buffers.get(index) else {
            return 0;
        };
        if bytes.is_empty() {
            return 0;
        }
        bytes.as_ptr() as usize
    }
}
