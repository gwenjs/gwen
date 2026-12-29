//! 3D transform methods of [`EngineCore`].

use super::history::{history_pair_bytes_3d, write_history_slot};
use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;
use crate::transform::TRANSFORM3D_STRIDE;
use crate::transform3d::{Quat, Transform3D, Vec3};

impl EngineCore {
    /// Inserts a root 3D node at the local pose.
    ///
    /// A zero or non-finite quaternion is stored as the identity. An existing
    /// node for this generation is kept. The first history commit snaps.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityNotAlive`] when `index` has no live entity. No node is stored.
    #[allow(
        clippy::too_many_arguments,
        reason = "flat argument list of the export"
    )]
    pub fn transform3d_add(
        &mut self,
        index: u32,
        x: f32,
        y: f32,
        z: f32,
        qx: f32,
        qy: f32,
        qz: f32,
        qw: f32,
        sx: f32,
        sy: f32,
        sz: f32,
    ) -> Result<(), CoreError> {
        let entity = self.live_entity(index)?;
        self.transform3d_system.add_transform(
            entity,
            Transform3D::new(
                Vec3::new(x, y, z),
                Quat::new(qx, qy, qz, qw),
                Vec3::new(sx, sy, sz),
            ),
        );
        Ok(())
    }

    /// Sets the local position. No 3D node: the call changes nothing.
    pub fn transform3d_set_position(&mut self, index: u32, x: f32, y: f32, z: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform3d_system.get_transform_mut(entity) {
            node.set_position(Vec3::new(x, y, z));
        }
    }

    /// Sets the local rotation. A zero or non-finite quaternion becomes the identity.
    ///
    /// No 3D node: the call changes nothing.
    pub fn transform3d_set_rotation(&mut self, index: u32, qx: f32, qy: f32, qz: f32, qw: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform3d_system.get_transform_mut(entity) {
            node.set_rotation(Quat::new(qx, qy, qz, qw));
        }
    }

    /// Sets the local scale. No 3D node: the call changes nothing.
    pub fn transform3d_set_scale(&mut self, index: u32, sx: f32, sy: f32, sz: f32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        if let Some(node) = self.transform3d_system.get_transform_mut(entity) {
            node.set_scale(Vec3::new(sx, sy, sz));
        }
    }

    /// Parents `child_index`, or detaches it when `parent_index` is `u32::MAX`.
    ///
    /// Local pose is kept. A missing node on either side returns `Ok` and changes
    /// nothing. Self-parent and a cycle return [`CoreError::InvalidParent`].
    ///
    /// # Errors
    ///
    /// [`CoreError::InvalidParent`] when the parent is the child or one of its descendants.
    pub fn transform3d_set_parent(
        &mut self,
        child_index: u32,
        parent_index: u32,
    ) -> Result<(), CoreError> {
        let child = EntityId::from_parts(child_index, self.get_entity_generation(child_index));
        if parent_index == u32::MAX {
            return self.transform3d_system.set_parent(child, None);
        }
        let parent = EntityId::from_parts(parent_index, self.get_entity_generation(parent_index));
        self.transform3d_system.set_parent(child, Some(parent))
    }

    /// The next 3D history commit sets bit 2. No node: the call changes nothing.
    pub fn transform3d_mark_teleport(&mut self, index: u32) {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform3d_system.mark_pending_snap(entity);
    }

    /// Returns true if the entity has a 3D transform node. Never reads the 2D store.
    pub fn transform3d_has(&self, index: u32) -> bool {
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        self.transform3d_system.get_transform(entity).is_some()
    }

    /// Writes 10 little-endian `f32` values at `ptr`: position xyz, quaternion xyzw, scale xyz.
    ///
    /// Propagates dirty 3D nodes first. `ptr` must be a live `alloc_shared_buffer`
    /// of at least 40 bytes. That check runs before the node lookup. No node:
    /// `Ok(false)` and the buffer is left unchanged.
    ///
    /// # Errors
    ///
    /// [`CoreError::InvalidSharedBuffer`] when `ptr` is not a live buffer, or is shorter than 40 bytes.
    pub fn transform3d_read_world(&mut self, index: u32, ptr: usize) -> Result<bool, CoreError> {
        self.shared_buffers.bytes_mut(ptr, 40)?;
        self.transform3d_system.update();
        let entity = EntityId::from_parts(index, self.get_entity_generation(index));
        let Some(node) = self.transform3d_system.get_transform(entity) else {
            return Ok(false);
        };
        let position = node.world_position();
        let rotation = node.world_rotation();
        let scale = node.world_scale();
        let words = [
            position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w,
            scale.x, scale.y, scale.z,
        ];
        let bytes = self.shared_buffers.bytes_mut(ptr, 40)?;
        let (chunks, _) = bytes.as_chunks_mut::<4>();
        for (chunk, value) in chunks.iter_mut().zip(words) {
            *chunk = value.to_le_bytes();
        }
        Ok(true)
    }

    /// Packs every 3D node into the buffer that was not written last.
    ///
    /// The first call allocates two zeroed buffers of `2 * max_entities * 48` bytes.
    /// A successful call returns only `0` or `1`. Each slot is 48 bytes. Bit 0
    /// means the slot has a live node. Bit 2 is set for a node created, re-parented,
    /// or marked since the previous commit, and that mark clears once the slot is
    /// stored. It is also set, for this commit only, on a node whose local scale changed
    /// sign on an axis since the previous commit, and on its subtree. A slot with no node,
    /// or of a deleted entity, is 48 zero bytes.
    /// The 2D history buffers are not touched.
    ///
    /// # Errors
    ///
    /// [`CoreError::HistoryBuffersUnavailable`] when the buffers cannot be allocated.
    pub fn transform3d_history_commit(&mut self) -> Result<u32, CoreError> {
        let unallocated = self
            .transform3d_history
            .buffers
            .first()
            .is_none_or(|buffer| buffer.is_empty());
        if unallocated {
            let max_entities = self.entity_manager.max_entities();
            let unavailable = CoreError::HistoryBuffersUnavailable { max_entities };
            let Some(pair_bytes) = history_pair_bytes_3d(max_entities) else {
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
            self.transform3d_history.buffers = [first, second];
        }

        let write_at = match self.transform3d_history.current {
            Some(0) => 1u32,
            _ => 0,
        };
        let buffer_index = if write_at == 0 { 0usize } else { 1usize };
        let filled = self
            .transform3d_history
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
            let wasm_record = self.entity_manager.get_generation(index).is_some();
            if wasm_record && !self.is_alive(index, generation) {
                continue;
            }
            let entity = EntityId::from_parts(index, generation);
            let mut packed = [0u8; TRANSFORM3D_STRIDE];
            if !self
                .transform3d_system
                .pack_history_slot(entity, &mut packed)
            {
                continue;
            }
            let stored = self
                .transform3d_history
                .buffers
                .get_mut(buffer_index)
                .is_some_and(|buffer| write_history_slot(buffer, index, &packed));
            if stored {
                self.transform3d_system.clear_pending_snap(entity);
            }
        }
        self.transform3d_system.forget_new();
        self.transform3d_history.current = Some(write_at);
        Ok(write_at)
    }

    /// Returns whether the entity at `index` is alive and has a 3D node.
    ///
    /// From the first 3D commit on, it also does what [`EngineCore::transform_history_snap`] does
    /// in 2D: both 3D history buffers take the world pose of the node now, teleport bit set, so a
    /// render before the next commit cannot interpolate from a pose the node had before. The
    /// node's ancestors and its whole subtree are recomputed and written, so a child keeps the
    /// pose of its snapped parent; a sibling is left to the next update. Before the first 3D
    /// commit, and when the answer is `false`, nothing is written.
    pub fn transform3d_history_snap(&mut self, index: u32) -> bool {
        let generation = self.get_entity_generation(index);
        if !self.is_alive(index, generation) {
            return false;
        }
        let entity = EntityId::from_parts(index, generation);
        if self.transform3d_system.get_transform(entity).is_none() {
            return false;
        }
        if self.transform3d_history.current.is_some() {
            let buffers = &mut self.transform3d_history.buffers;
            self.transform3d_system
                .snap_subtree(entity, |node, packed| {
                    let mut stored = true;
                    for buffer in buffers.iter_mut() {
                        stored &= write_history_slot(buffer, node.index(), packed);
                    }
                    stored
                });
        }
        true
    }

    /// Byte address of 3D history buffer `0` or `1`.
    ///
    /// Returns `0` before the first successful 3D commit, and when `buffer` is greater than 1.
    pub fn transform3d_history_ptr(&self, buffer: u32) -> usize {
        if buffer > 1 {
            return 0;
        }
        let Ok(index) = usize::try_from(buffer) else {
            return 0;
        };
        let Some(bytes) = self.transform3d_history.buffers.get(index) else {
            return 0;
        };
        if bytes.is_empty() {
            return 0;
        }
        bytes.as_ptr() as usize
    }
}
