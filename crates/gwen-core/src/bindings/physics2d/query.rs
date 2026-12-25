use super::super::{Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Casts ───────────────────────────────────────────────────

    /// Closest hit of a ray from `(x, y)` along `(dx, dy)`, at most `max_dist` world units away.
    ///
    /// Returns null on a miss, else the address of 7 words: slot, collider id (`u32::MAX` for
    /// none), then the `f32` bits of distance, normal x, normal y, point x, point y, in world
    /// space. The buffer is one per engine: the next cast writes it again.
    ///
    /// A collider is seen when one of its membership bits is in `groups`, sensors included.
    /// `ignore` is an entity slot whose body is skipped; `u32::MAX` skips nothing.
    /// `solid` true: a ray that starts inside a shape hits it at distance 0. False: it hits the
    /// far side. A hit at distance 0 has normal `(0, 0)` and point `(x, y)`.
    /// The query sees the world of the last step, without what is disabled or removed since.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run. `InvalidQuery` for a bad origin,
    /// direction or `max_dist`.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_cast_ray(
        &mut self,
        x: f32,
        y: f32,
        dx: f32,
        dy: f32,
        max_dist: f32,
        groups: u32,
        ignore: u32,
        solid: bool,
    ) -> Result<*const u32, Physics2DError> {
        self.physics2d
            .cast_ray(x, y, dx, dy, max_dist, groups, ignore, solid)
    }
}
