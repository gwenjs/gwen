//! Collision record shared by width.
//!
//! `CollisionEvent<u32>` matches the 2D wire: 28 bytes, collider ids at
//! offsets 8 and 12, `flags: u8` at offset 16, `normal` at offsets 20 and 24.
//! `CollisionEvent<u16>` is 24 bytes, with collider ids at offsets 8 and 10,
//! `flags: u8` at offset 12 and `normal` at offsets 16 and 20.
//! That layout is not the 3D wire. 3D keeps `PhysicsCollisionEvent3D`
//! (`crates/gwen-core/src/physics3d/events.rs`): `flags: u32` at offset 8, `u32`
//! collider ids at offsets 12 and 16, and `normal` at offsets 20, 24 and 28.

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
    /// World normal `[x, y]`, unit length, from A to B. Zero for a sensor pair and for an
    /// ended contact.
    pub normal: [f32; 2],
}
