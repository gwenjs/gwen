use super::super::{Engine, Physics3DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 3D — Build from a buffer ─────────────────────────────────────

    /// Make the build buffer of this engine `words` 32 bit words long and return its address.
    ///
    /// A size already reserved keeps the address. `0` when the room cannot be made; the old
    /// buffer is kept. Take a new view of the memory after this call: it may have grown.
    ///
    /// Cannot fail: it returns `0` and keeps the old buffer when the room cannot be made.
    pub fn physics3d_reserve_body_buffer(&mut self, words: u32) -> *const u32 {
        self.physics3d.reserve_body_buffer(words)
    }

    /// Build the bodies and colliders written in the first `words` words of the build buffer.
    ///
    /// A `mass` above 0 is the total mass of a dynamic body in kg, whatever its colliders;
    /// with `0`, the density of each collider decides. All bodies are built, or none.
    /// The build writes nothing back in the buffer: 3D calls take the entity slot.
    ///
    /// `WorldNotInitialized` when `physics3d_init` has not run.
    /// `InvalidBodyRecord` for the first bad record.
    pub fn physics3d_build_bodies(&mut self, words: u32) -> Result<(), Physics3DError> {
        let core = &mut self.core;
        self.physics3d
            .build_bodies(words, &mut core.transform3d_system, &core.entity_manager)
    }
}
