/**
 * Number of bytes per collision event entry in the WASM ring buffer.
 * Matches the Rust `PhysicsCollisionEvent3D` #[repr(C)] layout (32 bytes):
 * [entity_a: u32][entity_b: u32][flags: u32][collider_a_id: u32][collider_b_id: u32]
 * [normal x: f32][normal y: f32][normal z: f32]
 * flags bit 0: 1 = contact started, 0 = contact ended
 */
export const EVENT_STRIDE_3D = 32;

/** Maximum events readable per frame. Matches Rust MAX_COLLISION_EVENTS_3D. */
export const MAX_EVENTS_3D = 1024;

/** Sentinel value indicating an absent collider id (u32::MAX). */
export const COLLIDER_ID_ABSENT = 0xffffffff;
