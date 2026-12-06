//! `[vx, vy]` of a physics2d body through the engine's read scratch.
//!
//! Not a test target: Cargo builds only `tests/*.rs` and `tests/*/main.rs`.
//! A test file includes this with `#[path = "support/velocity.rs"] mod velocity;`.
//! `support/pose.rs` is the twin, one file per read so that a test that
//! uses one of them has no unused function.

use gwen_core::bindings::Engine;
use gwen_core::physics2d::Physics2DError;

/// The linear velocity of the body in `slot`, empty without one.
pub fn of(e: &mut Engine, slot: u32) -> Result<Vec<f32>, Physics2DError> {
    if !e.physics_read_linear_velocity(slot)? {
        return Ok(Vec::new());
    }
    // SAFETY: the pointer is this engine's read scratch, three `f32` allocated in `Engine::new`.
    // A velocity read fills the first two.
    let cells = unsafe { std::slice::from_raw_parts(e.physics_get_read_scratch_ptr(), 2) };
    Ok(cells.to_vec())
}
