//! Layout of the 2D build buffer: the shared words, then what only 2D adds to them.
//! A build writes each raw body handle back in its `BODY_SLOT` word: write it again to reuse.
//!
//! A collider kind is 0 a box, 1 a ball, 2 a capsule, 3 a convex polygon (closed) or 4 a
//! polyline (open). For 3 and 4, `COLLIDER_A` is the index in the buffer of the first point word
//! and `COLLIDER_B` the number of points, both as `u32`. A point is two words, x then y, as
//! `f32` bits, from the body and moved by the offset. The points are in the reserved buffer,
//! after the words the build reads as records.

pub use crate::physics_common::body_record::*;

/// The record names a body that exists and only adds its colliders to it. Its `BODY_KIND` and
/// `BODY_MASS` say whether they weigh; its other body words change nothing.
pub const BODY_FLAG_ADD: u32 = 16;
/// The id of the first collider of an add record; the next ones follow, plus 1 each. It is the
/// word of `BODY_SOLVER_ITERATIONS`.
pub const BODY_FIRST_COLLIDER: usize = 12;
/// A bit of `COLLIDER_FLAGS`: no density was given, `COLLIDER_DENSITY` holds the default. It
/// decides what a sensor weighs (`world/mass.rs`).
pub const COLLIDER_FLAG_DENSITY_LEFT_OUT: u32 = 16;
