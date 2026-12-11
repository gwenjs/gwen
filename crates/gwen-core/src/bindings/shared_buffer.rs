use super::{CoreError, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Shared memory buffers (plugin bridge) ────────────────────────────────

    /// Allocates `byte_length` bytes in the WASM linear memory and returns
    /// the raw pointer (as usize) to that region.
    ///
    /// Called once by `SharedMemoryManager.create()` in TypeScript.
    /// The host fills this buffer and copies it into community module regions.
    /// Those modules do not receive this address.
    ///
    /// Layout contract (stride = 32 bytes per entity slot):
    ///   offset +  0 : pos_x    (f32)
    ///   offset +  4 : pos_y    (f32)
    ///   offset +  8 : rotation (f32)
    ///   offset + 12 : scale_x  (f32)
    ///   offset + 16 : scale_y  (f32)
    ///   offset + 20 : flags    (u32)  — bit 0: slot has a transform; every other bit is 0
    ///   offset + 24 : reserved (8 bytes)
    ///
    /// # Safety
    /// The returned pointer stays valid until [`Self::free_shared_buffer`] frees it.
    /// Dropping the engine frees every live shared buffer.
    /// TypeScript must not access it after the engine is destroyed.
    /// Allocates a zeroed buffer of `byte_length` bytes with 8-byte alignment.
    ///
    /// # Arguments
    /// * `byte_length` — number of bytes to allocate. Must be > 0.
    ///
    /// # Returns
    /// The pointer as `usize`, or **0** on failure (zero-size request or OOM).
    /// The TypeScript caller must check for 0 before using the pointer.
    ///
    /// # Safety & Error Handling
    /// - If `byte_length == 0`, returns 0 immediately without allocating.
    /// - If layout construction fails, returns 0.
    /// - If allocation fails (OOM), returns 0 instead of panicking.
    /// - Callers must check the return value for 0 and handle gracefully.
    ///
    /// Cannot fail: a zero length, a rejected layout, or a null alloc_zeroed each return 0.
    pub fn alloc_shared_buffer(&mut self, byte_length: usize) -> usize {
        self.core.alloc_shared_buffer(byte_length)
    }

    /// Release a buffer previously allocated by `alloc_shared_buffer`.
    ///
    /// `ptr == 0` or `byte_length == 0` does nothing. Any other call must name
    /// a live allocation and the length recorded for it.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidSharedBuffer`] (`CORE:INVALID_SHARED_BUFFER`) when `ptr`
    /// is unknown, already freed, or `byte_length` is not the recorded length. Those cases
    /// do not deallocate and leave the registry unchanged.
    pub fn free_shared_buffer(&mut self, ptr: usize, byte_length: usize) -> Result<(), CoreError> {
        self.core.free_shared_buffer(ptr, byte_length)
    }

    /// Copies world transforms from the hierarchy into a live shared buffer.
    ///
    /// `ptr` must be the start of a live [`Self::alloc_shared_buffer`] allocation
    /// whose length is at least `max_entities * 32`. Dirty transforms are
    /// propagated first. Each slot is 32 bytes: world x, y, rotation, scale x,
    /// scale y, then flags (bit 0 = the slot has a transform, every other bit 0)
    /// and 8 reserved zero bytes. A slot with no transform is 32 zero bytes.
    ///
    /// # Errors
    ///
    /// Returns [`CoreError::InvalidMaxEntities`] when `max_entities` is above
    /// this engine's capacity, or [`CoreError::InvalidSharedBuffer`] when `ptr`
    /// is unknown or the allocation is too short. Neither case writes a slot.
    pub fn sync_transforms_to_buffer(
        &mut self,
        ptr: usize,
        max_entities: u32,
    ) -> Result<(), CoreError> {
        self.core.sync_transforms_to_buffer(ptr, max_entities)
    }
}
