//! Collision record shared by width.
//!
//! `CollisionEvent<u32>` matches the 2D wire: 44 bytes, collider ids at offsets 8 and 12,
//! `flags: u8` at offset 16, `side: u8` at offset 17, then `normal` at offsets 20 and 24,
//! `point` at 28 and 32, `velocity` at 36 and 40.
//! `CollisionEvent<u16>` is 40 bytes, with collider ids at offsets 8 and 10, `flags` at 12,
//! `side` at 13, `normal` at 16, `point` at 24 and `velocity` at 32.
//! That layout is not the 3D wire. 3D keeps `PhysicsCollisionEvent3D`
//! (`crates/gwen-core/src/physics3d/events.rs`): `flags: u32` at offset 8, `u32`
//! collider ids at offsets 12 and 16, `normal` at offsets 20, 24 and 28, `point` at 32,
//! `velocity` at 44, then `side` at 56 and `other_side` at 57: 60 bytes.

/// Bit 3 of `flags`, 2D and 3D: the pair is a sensor pair, for a start and for an end.
pub(crate) const SENSOR_PAIR: u8 = 8;

/// A collision event. `Id` is the collider-id width.
///
/// `Id::MAX` means the collider id is absent. The 2D value is `u32::MAX`
/// (`COLLIDER_ID_ABSENT`, `crates/gwen-core/src/physics2d/world.rs:18`).
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct CollisionEvent<Id> {
    /// First entity involved in the collision.
    pub entity_a: u32,
    /// Second entity involved in the collision.
    pub entity_b: u32,
    /// Stable id of the first collider. `Id::MAX` means absent.
    pub collider_a_id: Id,
    /// Stable id of the second collider. `Id::MAX` means absent.
    pub collider_b_id: Id,
    /// Bit 0 is 1 when the contact started and 0 when it stopped. 2D: bit 1 says the
    /// collider of side A was removed before the step, bit 2 the one of side B. Bit 3 says
    /// one of the two colliders is a sensor.
    pub flags: u8,
    /// The side of A that B is on: 1 top, 2 bottom, 3 left, 4 right. 0 for an end. With a
    /// negative `gravity.y` top is +Y, else -Y.
    pub side: u8,
    /// World normal `[x, y]`, unit length, from A to B. Read from the boxes for a sensor pair.
    /// Zero for an ended contact.
    pub normal: [f32; 2],
    /// Where they touch, in world units: on the shared face of a solid pair, between the boxes
    /// of a sensor pair. Zero for an ended contact.
    pub point: [f32; 2],
    /// Velocity of B minus that of A at `point`, world units per second. Zero for an end.
    pub velocity: [f32; 2],
}
