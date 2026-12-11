use super::super::{Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Pathfinding (2D) ──────────────────────────────────────────────────────

    /// Find a 2D path and write it into this engine's path buffer.
    ///
    /// `cell_size` is world units per grid cell; `None` means 1.
    ///
    /// # Errors
    /// Returns [`Physics2DError::InvalidPathRequest`] (`PHYSICS2D:INVALID_PATH_REQUEST`) when the cell size is not
    /// finite or not above 0, a coordinate is not finite, a coordinate's cell is
    /// outside the accepted bound, or the Manhattan distance in cells is past
    /// the accepted bound. A refusal does not write the path buffer.
    pub fn path_find_2d(
        &mut self,
        from_x: f32,
        from_y: f32,
        to_x: f32,
        to_y: f32,
        cell_size: Option<f32>,
    ) -> Result<u32, Physics2DError> {
        self.physics2d
            .path_find(from_x, from_y, to_x, to_y, cell_size)
    }

    /// Pointer to this engine's 2D path buffer.
    ///
    /// The buffer is allocated once in [`Engine::new`]. Each node is two `f32`
    /// values `(x, y)`.
    /// Cannot fail: returns the address of this engine's path buffer, allocated once in Engine::new.
    pub fn path_get_result_ptr(&self) -> *const f32 {
        self.physics2d.path_result_ptr()
    }
}
