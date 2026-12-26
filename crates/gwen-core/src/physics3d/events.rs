//! Per-world collision event buffer for the 3D physics pipeline.
//!
//! Each `PhysicsWorld3D` owns one buffer. The free functions are ABI shims.

use crate::physics_common::event_merge::EventMerge;
use rapier3d::geometry::{ColliderHandle, ColliderSet};
use rustc_hash::FxHashMap;

/// Maximum number of 3D collision events stored per world per step.
pub const MAX_COLLISION_EVENTS_3D: usize = 1024;

/// A single 3D collision event.
///
/// Memory layout is exactly 32 bytes (`#[repr(C)]`), matching the TypeScript
/// `EVENT_STRIDE_3D = 32` constant used to walk the buffer from JS.
///
/// | Offset | Type | Field          |
/// |--------|------|----------------|
/// | 0      | u32  | entity_a       |
/// | 4      | u32  | entity_b       |
/// | 8      | u32  | flags          |
/// | 12     | u32  | collider_a_id  |
/// | 16     | u32  | collider_b_id  |
/// | 20     | f32  | normal x       |
/// | 24     | f32  | normal y       |
/// | 28     | f32  | normal z       |
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct PhysicsCollisionEvent3D {
    /// First entity involved in the collision.
    pub entity_a: u32,
    /// Second entity involved in the collision.
    pub entity_b: u32,
    /// Bit 0 is 1 when the contact started and 0 when it stopped. Bit 1 says the collider of
    /// side A was removed before the step, bit 2 the one of side B. Bit 3 says one of the two
    /// colliders is a sensor.
    pub flags: u32,
    /// Stable ID of the first collider (`u32::MAX` if absent).
    pub collider_a_id: u32,
    /// Stable ID of the second collider (`u32::MAX` if absent).
    pub collider_b_id: u32,
    /// World normal `[x, y, z]`, unit length, from A to B. Zero for a sensor pair and for an
    /// ended contact.
    pub normal: [f32; 3],
}

/// Collision events for one 3D physics world.
///
/// `repr(C)`: JavaScript reads `dropped` right after `events`, from the events pointer.
#[repr(C)]
pub struct CollisionEventBuffer3D {
    pub(crate) events: [PhysicsCollisionEvent3D; MAX_COLLISION_EVENTS_3D],
    /// Events a full buffer refused since the last `clear`.
    pub(crate) dropped: u32,
    count: usize,
    /// User data of the colliders removed since the last step, for their `Stopped` events.
    pub(crate) removed: FxHashMap<ColliderHandle, u128>,
    /// See `PhysicsWorld3D::set_event_coalescing`.
    pub(crate) merge: EventMerge<PhysicsCollisionEvent3D>,
}

impl Default for CollisionEventBuffer3D {
    fn default() -> Self {
        Self::new()
    }
}

impl CollisionEventBuffer3D {
    pub fn new() -> Self {
        Self {
            events: [PhysicsCollisionEvent3D::default(); MAX_COLLISION_EVENTS_3D],
            count: 0,
            dropped: 0,
            removed: FxHashMap::default(),
            merge: EventMerge::default(),
        }
    }

    pub fn clear(&mut self) {
        self.count = 0;
        self.dropped = 0;
        self.merge.clear();
    }

    pub fn push(&mut self, event: PhysicsCollisionEvent3D) {
        if self.count < MAX_COLLISION_EVENTS_3D {
            self.events[self.count] = event;
            self.count += 1;
        } else {
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    /// [`Self::push`] for an event of the colliders `a` and `b`, by the merge when it is on.
    pub(crate) fn push_of(
        &mut self,
        a: ColliderHandle,
        b: ColliderHandle,
        event: PhysicsCollisionEvent3D,
    ) {
        if !self.merge.is_on() {
            return self.push(event);
        }
        self.merge.push(
            [a.into_raw_parts(), b.into_raw_parts()],
            event.flags & 1 == 1,
            event,
            &mut self.events,
            &mut self.count,
            &mut self.dropped,
        );
    }

    /// Closes the places a merge freed. The events are read only after it.
    pub(crate) fn close_merged(&mut self) {
        self.merge.close(&mut self.events, self.count);
    }

    /// Call before a collider is removed: its `Stopped` needs its user data.
    pub(crate) fn remember_removed(&mut self, colliders: &ColliderSet, handle: ColliderHandle) {
        if let Some(gone) = colliders.get(handle) {
            self.removed.insert(handle, gone.user_data);
        }
    }

    pub fn as_ptr(&self) -> *const PhysicsCollisionEvent3D {
        self.events.as_ptr()
    }

    pub fn get(&self, index: usize) -> PhysicsCollisionEvent3D {
        self.events[index]
    }

    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }
}

/// ABI shim. The live buffer is on each `PhysicsWorld3D`.
pub fn get_collision_events_ptr_3d() -> *const PhysicsCollisionEvent3D {
    std::ptr::null()
}

/// ABI shim. The live count is on each `PhysicsWorld3D`.
pub fn get_collision_event_count_3d() -> usize {
    0
}
