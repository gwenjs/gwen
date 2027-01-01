use super::super::{Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Casts ───────────────────────────────────────────────────

    /// The address of the 17 words that the casts and the overlap share. Before a call,
    /// JavaScript writes its numbers there as `f32`, from word 0 on, in the order its export
    /// gives. A word not written since an answer still holds that answer, and is read as a
    /// number. One buffer per engine, at the same address for its life: a view on the linear
    /// memory is made again when the memory grows.
    ///
    /// Cannot fail: returns the address of a buffer the engine owns.
    pub fn physics_get_query_buffer_ptr(&mut self) -> *mut u32 {
        self.physics2d.query_buffer_ptr()
    }

    /// Closest hit of a ray from `(x, y)` along `(dx, dy)`, at most `max_dist` world units away.
    /// Reads words 0 to 4 of the query buffer: `x`, `y`, `dx`, `dy`, `max_dist`.
    ///
    /// Returns null on a miss, else the address of 7 words: slot, collider id (`u32::MAX` for
    /// none), then the `f32` bits of distance, normal x, normal y, point x, point y, in world
    /// space. They are in the query buffer: the next cast or overlap writes it again.
    ///
    /// A collider is seen when one of its membership bits is in `groups`, sensors included.
    /// `ignore` is an entity slot whose body is skipped; `u32::MAX` skips nothing.
    /// `solid` true: a ray that starts inside a shape hits it at distance 0. False: it hits the
    /// far side. A hit at distance 0 has normal `(0, 0)` and point `(x, y)`.
    /// The query sees the world of the last step, without what is disabled or removed since.
    ///
    /// `WorldNotInitialized` when `physics_init` has not run. `InvalidQuery` for a bad origin,
    /// direction or `max_dist`.
    pub fn physics_cast_ray(
        &mut self,
        groups: u32,
        ignore: u32,
        solid: bool,
    ) -> Result<*const u32, Physics2DError> {
        self.physics2d.cast_ray(groups, ignore, solid)
    }

    /// Closest hit of a shape that moves from `(x, y)`, turned by `angle`, along `(dx, dy)`, at
    /// most `max_dist` world units. `kind`, `a`, `b` are those of `physics_set_collider_shape`.
    /// Reads words 0 to 7 of the query buffer: `a`, `b`, `x`, `y`, `angle`, `dx`, `dy`,
    /// `max_dist`.
    ///
    /// Null on a miss, else the 7 words of `physics_cast_ray`, in the same buffer. The point and
    /// the unit normal are on the hit collider, in world space; the normal goes toward the shape.
    /// A shape that overlaps or touches a collider at the start hits it at distance 0, whatever
    /// the direction, with normal `(0, 0)` and point `(x, y)`. `physics_overlap_shape` lists it.
    ///
    /// `groups`, `ignore`, sensors, disabled, removed and `WorldNotInitialized` are as for the
    /// ray. `InvalidCollider`: bad kind or size. `InvalidQuery`: origin, angle, direction, reach.
    pub fn physics_cast_shape(
        &mut self,
        kind: u32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        self.physics2d.cast_shape(kind, groups, ignore)
    }

    /// The entities that a shape at `(x, y)`, turned by `angle`, overlaps or touches. `kind`,
    /// `a` and `b` are those of `physics_set_collider_shape`. Reads words 0 to 4 of the query
    /// buffer: `a`, `b`, `x`, `y`, `angle`.
    ///
    /// Never null: the address of 17 words in the buffer of the casts, the number of entities,
    /// then their slots, at most 16. An entity is listed once. A tilemap chunk is not an entity
    /// and takes no place. Which 16 are kept when there are more, and their order, are not
    /// specified. The words past the last slot hold nothing to read.
    ///
    /// `groups`, `ignore`, sensors, disabled, removed and `WorldNotInitialized` are as for the
    /// ray. `InvalidCollider`: bad kind or size. `InvalidQuery`: origin or angle.
    pub fn physics_overlap_shape(
        &mut self,
        kind: u32,
        groups: u32,
        ignore: u32,
    ) -> Result<*const u32, Physics2DError> {
        self.physics2d.overlap_shape(kind, groups, ignore)
    }

    /// Moves the kinematic body of `slot` as a character. Query words 0 to 6: `dx`, `dy`, `dt`,
    /// `slope_limit`, `step_height`, `snap`, `was_grounded`. Answers 6 words: grounded, ground
    /// slot, then the bits of the ground normal and of the real move.
    ///
    /// `was_grounded` is 0 to 7: bit value 1 is word 0 of the last answer, 2 asks for the list of
    /// the bodies met, 4 for the list of the pairs of colliders. With bit value 2, word 6 is the
    /// number of entries and word 7 the address of the list, at most 16 entries of 6 words: slot,
    /// collider id, own collider id, the `f32` bits of the unit normal x and y toward the hero,
    /// `touched`. One entry per entity, no sensor, no tilemap chunk. `touched` 1: within about 1.2
    /// gaps at the start of the move or where a cast stops it, hit by a cast of the move, or the
    /// ground. `touched` 0: within 13 gaps at its end. A one-way collider is listed only when the
    /// move lands on it or ends on it. The gap is 1% of the size of the hero. In order: at the
    /// start by slot, hit, then `touched` 0 by slot; over 16 the last are cut, never the ground.
    ///
    /// With bit value 4, word 8 is the number of pairs and word 9 their address: at most 32 of 11
    /// words, slot (bit 31: a tilemap chunk), collider id, own collider id, the `f32` bits of the
    /// unit normal x and y toward the hero, `touched`, the bits of the point x and y on the other
    /// one, of its velocity x and y minus `(dx, dy) / dt` (minus nothing when `dt` is 0), and the
    /// side of the hero it is on: 1 top, 2 bottom, 3 left, 4 right, top being +Y with a negative
    /// `gravity.y` and -Y else. One entry per pair, tiles included. First what touches at the
    /// start, then what the move hits, then `touched` 0: by slot in each of the three, so tiles are
    /// last in it. Over 32, those of the later casts are cut first, never the ground.
    ///
    /// Errors: `WorldNotInitialized`, `BodyNotFound`, `InvalidQuery`, `ColliderNotFound`.
    pub fn physics_move_character(&mut self, slot: u32) -> Result<*const u32, Physics2DError> {
        let core = &self.core;
        self.physics2d
            .move_character(slot, &core.transform_system, &core.entity_manager)
    }
}
