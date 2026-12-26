//! Per-world collision event buffer.
//!
//! Each `PhysicsWorld` owns one buffer. Read it through
//! `Engine::physics_get_collision_events_ptr`.

use crate::physics_common::events::CollisionEvent;
use rapier2d::geometry::ColliderHandle;
use rustc_hash::FxHashMap;

/// Maximum number of collision events stored per world per step.
pub const MAX_COLLISION_EVENTS: usize = 1024;

/// 2D collision event. `u32` ids, 28 bytes.
pub type PhysicsCollisionEvent = CollisionEvent<u32>;

/// Collision events for one physics world.
pub struct CollisionEventBuffer {
    events: [PhysicsCollisionEvent; MAX_COLLISION_EVENTS],
    count: usize,
    /// Events a full buffer refused since [`Self::take_dropped`]. `clear` keeps it.
    dropped: u32,
    /// The value of `PhysicsWorld::set_event_coalescing`.
    pub(crate) coalescing: bool,
    /// User data of the colliders removed since the last step, for their `Stopped` events.
    pub(crate) removed: FxHashMap<ColliderHandle, u128>,
}

impl Default for CollisionEventBuffer {
    fn default() -> Self {
        Self::new()
    }
}

impl CollisionEventBuffer {
    pub fn new() -> Self {
        Self {
            events: [PhysicsCollisionEvent::default(); MAX_COLLISION_EVENTS],
            count: 0,
            dropped: 0,
            coalescing: false,
            removed: FxHashMap::default(),
        }
    }

    pub fn clear(&mut self) {
        self.count = 0;
    }

    pub fn push(&mut self, event: PhysicsCollisionEvent) {
        if self.count < MAX_COLLISION_EVENTS {
            self.events[self.count] = event;
            self.count += 1;
        } else {
            self.dropped = self.dropped.saturating_add(1);
        }
    }

    /// The number of refused events, then back to zero.
    pub(crate) fn take_dropped(&mut self) -> u32 {
        std::mem::take(&mut self.dropped)
    }

    pub fn as_ptr(&self) -> *const PhysicsCollisionEvent {
        self.events.as_ptr()
    }

    pub fn len(&self) -> usize {
        self.count
    }

    pub fn is_empty(&self) -> bool {
        self.count == 0
    }
}
