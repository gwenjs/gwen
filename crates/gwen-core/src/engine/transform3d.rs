//! 3D transform methods of [`EngineCore`].

use super::EngineCore;
use crate::ecs::entity::EntityId;
use crate::ecs::error::CoreError;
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
}
