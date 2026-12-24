//! Layout of the 2D build buffer: 32 bit words, floats as bits; a body, then its colliders.
//! A build writes each raw body handle back in its `BODY_SLOT` word: write it again to reuse.

pub const BODY_WORDS: usize = 13;
pub const BODY_SLOT: usize = 0;
pub const BODY_KIND: usize = 1;
pub const BODY_FLAGS: usize = 2;
pub const BODY_COLLIDERS: usize = 3;
pub const BODY_X: usize = 4;
pub const BODY_Y: usize = 5;
pub const BODY_MASS: usize = 6;
pub const BODY_GRAVITY_SCALE: usize = 7;
pub const BODY_LINEAR_DAMPING: usize = 8;
pub const BODY_ANGULAR_DAMPING: usize = 9;
pub const BODY_VX: usize = 10;
pub const BODY_VY: usize = 11;
pub const BODY_SOLVER_ITERATIONS: usize = 12;
pub const BODY_FLAG_POSE: u32 = 1;
pub const BODY_FLAG_FIXED_ROTATION: u32 = 2;
pub const BODY_FLAG_CCD_SET: u32 = 4;
pub const BODY_FLAG_CCD_ON: u32 = 8;
pub const COLLIDER_WORDS: usize = 11;
pub const COLLIDER_KIND: usize = 0;
pub const COLLIDER_FLAGS: usize = 1;
pub const COLLIDER_A: usize = 2;
pub const COLLIDER_B: usize = 3;
pub const COLLIDER_OFFSET_X: usize = 4;
pub const COLLIDER_OFFSET_Y: usize = 5;
pub const COLLIDER_FRICTION: usize = 6;
pub const COLLIDER_RESTITUTION: usize = 7;
pub const COLLIDER_DENSITY: usize = 8;
pub const COLLIDER_MEMBERSHIP: usize = 9;
pub const COLLIDER_FILTER: usize = 10;
pub const COLLIDER_FLAG_SENSOR: u32 = 1;
pub const COLLIDER_FLAG_ONE_WAY: u32 = 2;
