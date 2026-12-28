/** Layout of the buffer of `physics3d_build_bodies`: 32 bit words, the constants of
 * `crates/gwen-core/src/physics_common/body_record.rs`, then those of
 * `crates/gwen-core/src/physics3d/body_record.rs`. A body record is followed by its colliders.
 * A build writes nothing in the buffer: 3D calls take the entity slot. */
export const BODY_WORDS = 22;
export const BODY_SLOT = 0;
export const BODY_KIND = 1;
export const BODY_FLAGS = 2;
export const BODY_COLLIDERS = 3;
export const BODY_X = 4;
export const BODY_Y = 5;
export const BODY_MASS = 6;
export const BODY_GRAVITY_SCALE = 7;
export const BODY_LINEAR_DAMPING = 8;
export const BODY_ANGULAR_DAMPING = 9;
export const BODY_VX = 10;
export const BODY_VY = 11;
export const BODY_SOLVER_ITERATIONS = 12;
export const BODY_Z = 13;
export const BODY_ROTATION_X = 14;
export const BODY_ROTATION_Y = 15;
export const BODY_ROTATION_Z = 16;
export const BODY_ROTATION_W = 17;
export const BODY_VZ = 18;
export const BODY_ANGULAR_X = 19;
export const BODY_ANGULAR_Y = 20;
export const BODY_ANGULAR_Z = 21;
export const BODY_FLAG_POSE = 1;
export const BODY_FLAG_FIXED_ROTATION = 2;
export const BODY_FLAG_CCD_SET = 4;
export const BODY_FLAG_CCD_ON = 8;
export const COLLIDER_WORDS = 13;
export const COLLIDER_KIND = 0;
export const COLLIDER_FLAGS = 1;
export const COLLIDER_A = 2;
export const COLLIDER_B = 3;
export const COLLIDER_OFFSET_X = 4;
export const COLLIDER_OFFSET_Y = 5;
export const COLLIDER_FRICTION = 6;
export const COLLIDER_RESTITUTION = 7;
export const COLLIDER_DENSITY = 8;
export const COLLIDER_MEMBERSHIP = 9;
export const COLLIDER_FILTER = 10;
export const COLLIDER_C = 11;
export const COLLIDER_OFFSET_Z = 12;
export const COLLIDER_FLAG_SENSOR = 1;
export const COLLIDER_FLAG_ONE_WAY = 2;
/** A capsule along X or along Z. No bit, or both, leave it along Y. */
export const COLLIDER_FLAG_AXIS_X = 4;
export const COLLIDER_FLAG_AXIS_Z = 8;
/** The collider was given no density: as a sensor, it weighs nothing beside a shape that weighs. */
export const COLLIDER_FLAG_DENSITY_LEFT_OUT = 16;
