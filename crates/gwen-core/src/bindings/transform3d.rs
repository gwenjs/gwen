use super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    /// Inserts a root 3D node at the local pose.
    ///
    /// A zero or non-finite quaternion is stored as the identity. An existing
    /// node for this generation is kept. The first history commit snaps.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityNotAlive`] (`CORE:ENTITY_NOT_ALIVE`) when `index` has no
    /// live entity. No node is stored.
    #[wasm_bindgen]
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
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
        self.core
            .transform3d_add(index, x, y, z, qx, qy, qz, qw, sx, sy, sz)
    }

    /// Sets the local position. No 3D node: the call changes nothing.
    /// Cannot fail: a missing node skips the write; set_position stores the Vec3.
    #[wasm_bindgen]
    pub fn transform3d_set_position(&mut self, index: u32, x: f32, y: f32, z: f32) {
        self.core.transform3d_set_position(index, x, y, z)
    }

    /// Sets the local rotation. A zero or non-finite quaternion becomes the identity.
    ///
    /// No 3D node: the call changes nothing.
    /// Cannot fail: a missing node skips the write; set_rotation normalises.
    #[wasm_bindgen]
    pub fn transform3d_set_rotation(&mut self, index: u32, qx: f32, qy: f32, qz: f32, qw: f32) {
        self.core.transform3d_set_rotation(index, qx, qy, qz, qw)
    }

    /// Sets the local scale. No 3D node: the call changes nothing.
    /// Cannot fail: a missing node skips the write; set_scale stores the Vec3.
    #[wasm_bindgen]
    pub fn transform3d_set_scale(&mut self, index: u32, sx: f32, sy: f32, sz: f32) {
        self.core.transform3d_set_scale(index, sx, sy, sz)
    }

    /// Parents `child_index`, or detaches it when `parent_index` is `u32::MAX`.
    ///
    /// Local pose is kept. A missing node on either side returns `Ok` and changes
    /// nothing. Self-parent and a cycle return [`CoreError::InvalidParent`].
    ///
    /// # Errors
    ///
    /// [`CoreError::InvalidParent`] (`CORE:INVALID_PARENT`) when the parent is the child or
    /// one of its descendants.
    #[wasm_bindgen]
    pub fn transform3d_set_parent(
        &mut self,
        child_index: u32,
        parent_index: u32,
    ) -> Result<(), CoreError> {
        self.core.transform3d_set_parent(child_index, parent_index)
    }

    /// The next 3D history commit sets bit 2. No node: the call changes nothing.
    /// Cannot fail: get_entity_generation then mark_pending_snap; a missing node is a no-op.
    #[wasm_bindgen]
    pub fn transform3d_mark_teleport(&mut self, index: u32) {
        self.core.transform3d_mark_teleport(index)
    }

    /// Returns true if the entity has a 3D transform node. Never reads the 2D store.
    /// Cannot fail: get_entity_generation, then a HashMap get and is_some.
    #[wasm_bindgen]
    pub fn transform3d_has(&self, index: u32) -> bool {
        self.core.transform3d_has(index)
    }

    /// Writes 10 little-endian `f32` values at `ptr`: position xyz, quaternion xyzw, scale xyz.
    ///
    /// Propagates dirty 3D nodes first. `ptr` must be a live `alloc_shared_buffer`
    /// of at least 40 bytes. That check runs before the node lookup. No node:
    /// `Ok(false)` and the buffer is left unchanged.
    ///
    /// # Errors
    ///
    /// [`CoreError::InvalidSharedBuffer`] (`CORE:INVALID_SHARED_BUFFER`) when `ptr` is not a
    /// live buffer, or is shorter than 40 bytes.
    #[wasm_bindgen]
    pub fn transform3d_read_world(&mut self, index: u32, ptr: usize) -> Result<bool, CoreError> {
        self.core.transform3d_read_world(index, ptr)
    }

    /// Packs every 3D node into the buffer that was not written last.
    ///
    /// The first call allocates two zeroed buffers of `2 * max_entities * 48` bytes.
    /// When that product overflows, or `try_reserve_exact` fails, this returns
    /// [`CoreError::HistoryBuffersUnavailable`] and stores nothing.
    ///
    /// A successful call returns only `0` or `1`. Each slot is 48 bytes. Bit 0
    /// means the slot has a live node. Bit 2 is set for a node created, re-parented,
    /// or marked since the previous commit, and that mark clears once the slot is
    /// stored. A slot with no node is 48 zero bytes. `delete_entity` removes the
    /// node and zeroes the slot in both buffers at once, and a commit leaves it zero.
    /// The 2D history buffers are not touched. `update_transforms` does not commit
    /// this history.
    ///
    /// # Errors
    ///
    /// [`CoreError::HistoryBuffersUnavailable`] (`CORE:HISTORY_BUFFERS_UNAVAILABLE`) when the
    /// buffers cannot be allocated.
    #[wasm_bindgen]
    pub fn transform3d_history_commit(&mut self) -> Result<u32, CoreError> {
        self.core.transform3d_history_commit()
    }

    /// Returns whether the entity at `index` is alive and has a 3D node.
    ///
    /// From the first 3D commit on, it also writes the current world pose of the node into both
    /// 3D history buffers, bit 2 set, so a render before the next commit does not interpolate
    /// from an earlier pose.
    /// Cannot fail: before that commit, and when it returns false, nothing is written.
    #[wasm_bindgen]
    pub fn transform3d_history_snap(&mut self, index: u32) -> bool {
        self.core.transform3d_history_snap(index)
    }

    /// Byte address of 3D history buffer `0` or `1`.
    ///
    /// Returns `0` before the first successful 3D commit, and when `buffer` is greater than 1.
    /// Cannot fail: buffer greater than 1 or an empty buffer returns 0; a stored buffer returns as_ptr cast to usize.
    #[wasm_bindgen]
    pub fn transform3d_history_ptr(&self, buffer: u32) -> usize {
        self.core.transform3d_history_ptr(buffer)
    }
}
