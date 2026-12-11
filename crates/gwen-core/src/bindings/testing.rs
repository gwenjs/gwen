use super::*;

#[cfg(feature = "physics2d")]
impl Engine {
    /// Reads Rapier `is_enabled` for the body in `slot`.
    ///
    /// Not a `#[wasm_bindgen]` export. A missing world or slot is `false`.
    pub fn is_body_enabled(&self, slot: u32) -> bool {
        self.physics2d.is_body_enabled(slot)
    }
}

#[cfg(feature = "physics3d")]
impl Engine {
    /// Reads Rapier `is_enabled` for the body in `slot`.
    ///
    /// Not a `#[wasm_bindgen]` export. A missing world or slot is `false`.
    pub fn physics3d_is_body_enabled(&self, slot: u32) -> bool {
        let Ok(world) = self.world3d() else {
            return false;
        };
        world.is_body_enabled(slot)
    }

    /// Check that `ptr` is the start of a live [`Self::alloc_shared_buffer`] allocation of this
    /// engine and that the allocation holds at least `count` `u32` slots.
    ///
    /// Not a `#[wasm_bindgen]` export. The overlap export uses the same registry lookup
    /// (`recorded`) before it writes. This method stays `pub` so a native test can drive that
    /// lookup with a full-width address, which the `u32` argument of the export cannot carry
    /// on a 64-bit host.
    ///
    /// # Errors
    /// Returns [`CoreError::InvalidSharedBuffer`] inside [`Physics3DError::Core`]. `len` is 0
    /// when `ptr` is null, is not the start of a live allocation, was freed, or belongs to
    /// another engine. `len` is the recorded byte length when the allocation is too short. The
    /// byte count is computed in `u64`, so `count * 4` cannot overflow.
    pub fn check_shared_u32_slots(&self, ptr: usize, count: u32) -> Result<(), Physics3DError> {
        self.physics3d
            .check_shared_u32_slots(ptr, count, &self.core.shared_buffers)
    }

    /// Floats of this world's path buffer. Not a wasm export.
    ///
    /// Exists for native tests. [`Self::physics3d_get_path_buffer_ptr_3d`] returns
    /// the address as `u32` (`bindings.rs:1881`), and that `u32` drops the high half
    /// on a 64-bit host. [`Self::check_shared_u32_slots`] stays public for the same
    /// reason (`bindings.rs:4333`).
    #[doc(hidden)]
    pub fn physics3d_path_buffer(&self) -> Result<&[f32], Physics3DError> {
        self.physics3d.path_buffer()
    }
}

impl Engine {
    /// Shrink the query result buffer so tests can force
    /// [`CoreError::QueryCapacityExceeded`].
    ///
    /// Not a `#[wasm_bindgen]` export. Production code never resizes this buffer:
    /// its length is `max_entities`, so a normal query cannot exceed it.
    #[doc(hidden)]
    pub fn testing_shrink_query_buffer(&mut self, len: usize) {
        self.query_result_buffer.truncate(len);
    }
}
