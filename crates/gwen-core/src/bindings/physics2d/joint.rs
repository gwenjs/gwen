use super::super::{Engine, Physics2DError};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    // ─── Physics 2D — Joints ──────────────────────────────────────────────────

    /// Joins the bodies of `slot_a` and `slot_b`, which still touch each other, and returns the
    /// joint's id. Query words 0 to 3 are the anchor on `a`, then on `b`, each local to its body.
    /// The next words are the numbers of `kind`:
    ///
    /// - 0 fixed: none. `b` takes the angle of `a`.
    /// - 1 revolute: `min`, `max`, the angle of `b` minus that of `a`, in radians. A range of a
    ///   full turn or more, or with one infinite side, is free.
    /// - 2 prismatic: `axis_x`, `axis_y` local to `a`, `min`, `max`. `b` takes the angle of `a`.
    /// - 3 distance: the largest length, of a rope.
    /// - 4 spring: rest `length`, `stiffness`, `damping` (both 0: no force).
    ///
    /// An infinite `min` or `max` is no limit. The joint goes with either body. Errors:
    /// `WorldNotInitialized`; `InvalidQuery` `kind`; `BodyNotFound` for `a`, then `b`;
    /// `InvalidQuery` `slot_b` for twice the same body, then for a number.
    pub fn physics_add_joint(
        &mut self,
        kind: u32,
        slot_a: u32,
        slot_b: u32,
    ) -> Result<u32, Physics2DError> {
        self.physics2d.add_joint(kind, slot_a, slot_b)
    }

    /// Changes the joint `id`: `change` 0 removes it, 1 enables it, 2 disables it, 3 drives its
    /// motor at a speed (words `velocity`, `max_force`), 4 to a position (words `target`,
    /// `stiffness`, `damping`; both 0: no force). Only a revolute and a prismatic have a motor.
    /// A revolute `target` is taken modulo a full turn. A motor that pushes keeps its bodies awake.
    ///
    /// `false` when the joint is gone, removed or with a body. Errors: `WorldNotInitialized`;
    /// `InvalidQuery` `change`, then, for a joint that is there, a number.
    pub fn physics_change_joint(&mut self, id: u32, change: u32) -> Result<bool, Physics2DError> {
        self.physics2d.change_joint(id, change)
    }
}
