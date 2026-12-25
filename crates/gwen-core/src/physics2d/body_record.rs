//! Layout of the 2D build buffer: the shared words, then what only 2D adds to them.
//! A build writes each raw body handle back in its `BODY_SLOT` word: write it again to reuse.

pub use crate::physics_common::body_record::*;

/// The record names a body that exists and only adds its colliders to it. Its `BODY_KIND` and
/// `BODY_MASS` say whether they weigh; its other body words change nothing.
pub const BODY_FLAG_ADD: u32 = 16;
/// The id of the first collider of an add record; the next ones follow, plus 1 each. It is the
/// word of `BODY_SOLVER_ITERATIONS`.
pub const BODY_FIRST_COLLIDER: usize = 12;
