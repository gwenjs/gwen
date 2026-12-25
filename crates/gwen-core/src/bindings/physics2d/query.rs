use super::super::{Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Casts ───────────────────────────────────────────────────

    /// Closest hit of a ray from `(x, y)` along `(dx, dy)`, at most `max_dist` world units away.
    ///
    /// Returns null on a miss, else the address of 7 words: slot, collider id (`u32::MAX` for
    /// none), then the `f32` bits of distance, normal x, normal y, point x, point y, in world
    /// space. The buffer is one per engine: the next cast or overlap writes it again.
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

    /// Closest hit of a shape that moves from `(x, y)`, turned by `angle`, along `(dx, dy)`, at
    /// most `max_dist` world units. `kind`, `a`, `b` are those of `physics_set_collider_shape`.
    ///
    /// Null on a miss, else the 7 words of `physics_cast_ray`, in the same buffer. The point and
    /// the unit normal are on the hit collider, in world space; the normal goes toward the shape.
    /// A shape that overlaps or touches a collider at the start hits it at distance 0, whatever
    /// the direction, with normal `(0, 0)` and point `(x, y)`. `physics_overlap_shape` lists it.
    ///
    /// `groups`, `ignore`, sensors, disabled, removed and `WorldNotInitialized` are as for the
    /// ray. `InvalidCollider`: bad kind or size. `InvalidQuery`: origin, angle, direction, reach.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_cast_shape(
        &mut self,
        kind: u32,
        a: f32,
        b: f32,
        x: f32,
        y: f32,
        angle: f32,
        dx: f32,
        dy: f32,
        max_dist: f32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        self.physics2d
            .cast_shape(kind, a, b, x, y, angle, dx, dy, max_dist, groups, ignore)
    }

    /// The entities that a shape at `(x, y)`, turned by `angle`, overlaps or touches. `kind`,
    /// `a` and `b` are those of `physics_set_collider_shape`.
    ///
    /// Never null: the address of 17 words in the buffer of the casts, the number of entities,
    /// then their slots, at most 16. An entity is listed once. A tilemap chunk is not an entity
    /// and takes no place. Which 16 are kept when there are more, and their order, are not
    /// specified. The words past the last slot hold nothing to read.
    ///
    /// `groups`, `ignore`, sensors, disabled, removed and `WorldNotInitialized` are as for the
    /// ray. `InvalidCollider`: bad kind or size. `InvalidQuery`: origin or angle.
    #[allow(clippy::too_many_arguments, reason = "flat wasm-bindgen ABI")]
    pub fn physics_overlap_shape(
        &mut self,
        kind: u32,
        a: f32,
        b: f32,
        x: f32,
        y: f32,
        angle: f32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        self.physics2d
            .overlap_shape(kind, a, b, x, y, angle, groups, ignore)
    }
}
