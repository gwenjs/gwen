//! Per-world collision event buffer.
//!
//! Each `PhysicsWorld` owns one buffer. Read it through
//! `Engine::physics_get_collision_events_ptr`.

use crate::physics_common::event_merge::EventMerge;
use crate::physics_common::events::CollisionEvent;
use rapier2d::geometry::ColliderHandle;
use rustc_hash::FxHashMap;

/// Maximum number of collision events stored per world per step.
pub const MAX_COLLISION_EVENTS: usize = 1024;

/// 2D collision event. `u32` ids, 44 bytes.
pub type PhysicsCollisionEvent = CollisionEvent<u32>;

/// Collision events for one physics world.
pub struct CollisionEventBuffer {
    /// [`MAX_COLLISION_EVENTS`] places, on the heap: they are most of a stack frame.
    events: Box<[PhysicsCollisionEvent]>,
    count: usize,
    /// Events a full buffer refused since [`Self::take_dropped`]. `clear` keeps it.
    dropped: u32,
    /// See `PhysicsWorld::set_event_coalescing`.
    pub(crate) merge: EventMerge<PhysicsCollisionEvent>,
    /// User data of the colliders removed since the last step, for their `Stopped` events.
    pub(crate) removed: FxHashMap<ColliderHandle, u128>,
    /// The y of the top side of a contact, for the step that is read.
    pub(crate) top: f32,
}

impl Default for CollisionEventBuffer {
    fn default() -> Self {
        Self::new()
    }
}

impl CollisionEventBuffer {
    pub fn new() -> Self {
        Self {
            events: vec![PhysicsCollisionEvent::default(); MAX_COLLISION_EVENTS].into_boxed_slice(),
            count: 0,
            dropped: 0,
            merge: EventMerge::default(),
            removed: FxHashMap::default(),
            top: -1.0,
        }
    }

    pub fn clear(&mut self) {
        self.count = 0;
        self.merge.clear();
    }

    pub fn push(&mut self, event: PhysicsCollisionEvent) {
        if self.count < MAX_COLLISION_EVENTS {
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
        event: PhysicsCollisionEvent,
    ) {
        if !self.merge.is_on() {
            return self.push(event);
        }
        // Always there: the slice has that many places.
        if let Some(events) = self.events.first_chunk_mut() {
            self.merge.push(
                [a.into_raw_parts(), b.into_raw_parts()],
                event.flags & 1 == 1,
                event,
                events,
                &mut self.count,
                &mut self.dropped,
            );
        }
    }

    /// Closes the places a merge freed. The events are read only after it.
    pub(crate) fn close_merged(&mut self) {
        if let Some(events) = self.events.first_chunk_mut() {
            self.merge.close(events, self.count);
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
