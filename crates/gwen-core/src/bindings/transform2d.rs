use super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Transforms ───────────────────────────────────────────────────────────

    /// Register a transform for the given entity. Must be called after `create_entity`.
    ///
    /// # Arguments
    /// * `index` - Entity index returned by `create_entity`.
    /// * `x`, `y` - Initial local position.
    /// * `rotation` - Initial local rotation in radians.
    /// * `scale_x`, `scale_y` - Initial local scale.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::EntityNotAlive`] (`CORE:ENTITY_NOT_ALIVE`) when `index` has no
    /// live entity. No node is stored.
    #[wasm_bindgen]
    pub fn add_entity_transform(
        &mut self,
        index: u32,
        x: f32,
        y: f32,
        rotation: f32,
        scale_x: f32,
        scale_y: f32,
    ) -> Result<(), CoreError> {
        self.core
            .add_entity_transform(index, x, y, rotation, scale_x, scale_y)
    }

    /// Set the parent of `child_index` to `parent_index`.
    /// Pass `parent_index = u32::MAX` to detach from any parent.
    ///
    /// # Arguments
    /// * `child_index` - Entity to re-parent.
    /// * `parent_index` - New parent entity index, or `u32::MAX` to detach.
    /// * `keep_world_pos` - If true, recalculate local transform so world position is preserved.
    #[wasm_bindgen]
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidParent`] when `child_index == parent_index`
    /// or when the parent is a descendant of the child. The hierarchy is unchanged.
    /// `parent_index == u32::MAX` detaches.
    pub fn set_entity_parent(
        &mut self,
        child_index: u32,
        parent_index: u32,
        keep_world_pos: bool,
    ) -> Result<(), CoreError> {
        self.core
            .set_entity_parent(child_index, parent_index, keep_world_pos)
    }

    /// Translate entity's local position by (dx, dy). Marks transform dirty.
    /// Cannot fail: a missing transform is None and the call returns; the f32 add does not trap.
    #[wasm_bindgen]
    pub fn translate_entity(&mut self, index: u32, dx: f32, dy: f32) {
        self.core.translate_entity(index, dx, dy)
    }

    /// Set entity local position.
    /// Cannot fail: a missing transform is None and the call returns; set_position stores the Vec2.
    #[wasm_bindgen]
    pub fn set_entity_local_position(&mut self, index: u32, x: f32, y: f32) {
        self.core.set_entity_local_position(index, x, y)
    }

    /// Set entity local rotation in radians.
    /// Cannot fail: a missing transform is None and the call returns.
    #[wasm_bindgen]
    pub fn set_entity_local_rotation(&mut self, index: u32, rotation: f32) {
        self.core.set_entity_local_rotation(index, rotation)
    }

    /// Set entity local scale.
    /// Cannot fail: a missing transform is None and the call returns.
    #[wasm_bindgen]
    pub fn set_entity_local_scale(&mut self, index: u32, scale_x: f32, scale_y: f32) {
        self.core.set_entity_local_scale(index, scale_x, scale_y)
    }

    /// Get entity local position x.
    /// Cannot fail: HashMap get, then unwrap_or(0.0).
    #[wasm_bindgen]
    pub fn get_entity_local_x(&self, index: u32) -> f32 {
        self.core.get_entity_local_x(index)
    }

    /// Get entity local position y.
    /// Cannot fail: HashMap get, then unwrap_or(0.0).
    #[wasm_bindgen]
    pub fn get_entity_local_y(&self, index: u32) -> f32 {
        self.core.get_entity_local_y(index)
    }

    /// Get entity world position x (requires `update_transforms` to have been called this frame).
    /// Cannot fail: HashMap get, then unwrap_or(0.0).
    #[wasm_bindgen]
    pub fn get_entity_world_x(&self, index: u32) -> f32 {
        self.core.get_entity_world_x(index)
    }

    /// Get entity world position y.
    /// Cannot fail: HashMap get, then unwrap_or(0.0).
    #[wasm_bindgen]
    pub fn get_entity_world_y(&self, index: u32) -> f32 {
        self.core.get_entity_world_y(index)
    }

    /// Get entity world rotation.
    /// Cannot fail: HashMap get, then unwrap_or(0.0).
    #[wasm_bindgen]
    pub fn get_entity_world_rotation(&self, index: u32) -> f32 {
        self.core.get_entity_world_rotation(index)
    }

    /// Get entity world scale x. 1 without a node.
    /// Cannot fail: HashMap get, then unwrap_or(1.0).
    #[wasm_bindgen]
    pub fn get_entity_world_scale_x(&self, index: u32) -> f32 {
        self.core.get_entity_world_scale_x(index)
    }

    /// Get entity world scale y. 1 without a node.
    /// Cannot fail: HashMap get, then unwrap_or(1.0).
    #[wasm_bindgen]
    pub fn get_entity_world_scale_y(&self, index: u32) -> f32 {
        self.core.get_entity_world_scale_y(index)
    }

    /// Get entity local rotation in radians.
    /// Cannot fail: HashMap get, then unwrap_or(0.0).
    #[wasm_bindgen]
    pub fn get_entity_local_rotation(&self, index: u32) -> f32 {
        self.core.get_entity_local_rotation(index)
    }

    /// Returns true if the entity has a parent in the TransformSystem.
    /// Cannot fail: HashMap get, then unwrap_or(false).
    #[wasm_bindgen]
    pub fn has_entity_parent(&self, index: u32) -> bool {
        self.core.has_entity_parent(index)
    }

    /// Returns true if the entity has a 2D transform node. Never reads the 3D store.
    /// Cannot fail: get_entity_generation, then a HashMap get and is_some.
    #[wasm_bindgen]
    pub fn has_entity_transform(&self, index: u32) -> bool {
        self.core.has_entity_transform(index)
    }

    /// Propagate dirty transforms from roots to leaves. Call once per frame before rendering.
    ///
    /// After this call, `get_entity_world_x/y/rotation` return up-to-date world values.
    /// It writes the world pose of each new node into the history buffers that exist,
    /// teleport bit set.
    /// Cannot fail: update walks a cloned id list with HashMap gets; the hierarchy walk is a loop.
    #[wasm_bindgen]
    pub fn update_transforms(&mut self) {
        self.core.update_transforms()
    }

    /// Packs every transform node whose key matches the slot's current generation.
    ///
    /// The first call allocates two zeroed buffers. The byte count is
    /// `2 * max_entities * 32`, computed with `checked_mul`. When that product
    /// overflows, or `try_reserve_exact` fails, this returns
    /// [`CoreError::HistoryBuffersUnavailable`]. Nothing is stored and the
    /// written-buffer index is left as it was.
    ///
    /// A successful call returns only `0` or `1`, the buffer just written.
    ///
    /// Each slot is 32 bytes: world x, y, rotation, scale x, scale y, flags,
    /// then 8 zero bytes. Bit 0 means the slot has a live transform. Bit 2
    /// ([`crate::transform::FLAG_TELEPORT`]) is set for a node created,
    /// re-parented, or marked since the previous commit, and that mark clears
    /// once the slot is stored. A slot with no transform node is 32 zero bytes.
    /// `delete_entity` removes the node and zeroes the slot in both buffers at
    /// once, and a commit leaves it zero. A slot that was never created in the wasm entity
    /// manager has no record. `add_entity_transform` keys that node by
    /// `u32::MAX`, and the commit packs it.
    ///
    /// A TypeScript `createEntity` allocates a wasm entity. `destroyEntity`
    /// calls `delete_entity` and emits `entity:destroy`, so a history read
    /// returns false. Renderers must drop an entity on `entity:destroy`.
    ///
    /// Bit 2 exists only in these two buffers. No plugin module receives their
    /// address, so the bit is not part of the plugin ABI and the plugin ABI
    /// number stays unchanged.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::HistoryBuffersUnavailable`] when the buffers cannot
    /// be allocated. The history state is unchanged.
    #[wasm_bindgen]
    pub fn transform_history_commit(&mut self) -> Result<u32, CoreError> {
        self.core.transform_history_commit()
    }

    /// Byte address of history buffer `0` or `1`.
    ///
    /// Returns `0` before the first successful commit, and when `buffer` is
    /// greater than 1. The address stays valid until the engine is dropped.
    /// The buffers are not reallocated after the first successful commit.
    /// Cannot fail: buffer greater than 1 or an empty buffer returns 0; a stored buffer returns as_ptr cast to usize.
    #[wasm_bindgen]
    pub fn transform_history_ptr(&self, buffer: u32) -> usize {
        self.core.transform_history_ptr(buffer)
    }

    /// Writes the current world pose of the node at `index` into both history buffers, bit 2
    /// set, so a render before the next commit does not interpolate from an earlier pose.
    ///
    /// Before the first commit the world pose of the node is current, no buffer is written, and
    /// the call returns false. For a dead entity, and without a node, it returns false and
    /// changes nothing.
    /// Cannot fail: a refusal returns false and writes no buffer.
    #[wasm_bindgen]
    pub fn transform_history_snap(&mut self, index: u32) -> bool {
        self.core.transform_history_snap(index)
    }

    /// Marks the transform at `index` so the next history commit sets bit 2.
    ///
    /// No transform for the current generation: the call changes nothing.
    /// Cannot fail: get_entity_generation then mark_pending_snap; a missing node is a no-op.
    #[wasm_bindgen]
    pub fn mark_entity_teleport(&mut self, index: u32) {
        self.core.mark_entity_teleport(index)
    }
}
