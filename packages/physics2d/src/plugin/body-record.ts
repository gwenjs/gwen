/** Layout of the buffer of `physics_build_bodies`: 32 bit words, the constants of
 * `crates/gwen-core/src/physics_common/body_record.rs`. A body record is followed by its colliders.
 * A build writes each raw body handle back in the `BODY_SLOT` word of its record. */
export const BODY_WORDS = 13;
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
export const BODY_FLAG_POSE = 1;
export const BODY_FLAG_FIXED_ROTATION = 2;
export const BODY_FLAG_CCD_SET = 4;
export const BODY_FLAG_CCD_ON = 8;
export const COLLIDER_WORDS = 11;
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
export const COLLIDER_FLAG_SENSOR = 1;
export const COLLIDER_FLAG_ONE_WAY = 2;
