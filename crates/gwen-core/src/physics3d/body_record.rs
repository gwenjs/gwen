//! Layout of the 3D build buffer: the words of 2D at the same index, then the 3D words.

pub use crate::physics_common::body_record::*;

/// Words of one 3D body record; it shadows the 2D size.
pub const BODY_WORDS: usize = 22;
pub const BODY_Z: usize = 13;
pub const BODY_ROTATION_X: usize = 14;
pub const BODY_ROTATION_Y: usize = 15;
pub const BODY_ROTATION_Z: usize = 16;
pub const BODY_ROTATION_W: usize = 17;
pub const BODY_VZ: usize = 18;
pub const BODY_ANGULAR_X: usize = 19;
pub const BODY_ANGULAR_Y: usize = 20;
pub const BODY_ANGULAR_Z: usize = 21;
/// Words of one 3D collider record; it shadows the 2D size.
pub const COLLIDER_WORDS: usize = 13;
/// Third half size of a box.
pub const COLLIDER_C: usize = 11;
pub const COLLIDER_OFFSET_Z: usize = 12;
/// A capsule along X or along Z. No bit, or both, leave it along Y; a box or a ball reads neither.
pub const COLLIDER_FLAG_AXIS_X: u32 = 4;
pub const COLLIDER_FLAG_AXIS_Z: u32 = 8;
/// The collider was given no density: as a sensor, it weighs nothing beside a shape that weighs.
pub const COLLIDER_FLAG_DENSITY_LEFT_OUT: u32 = 16;
