//! The collision events of a step, and what a contact says: its side, normal, point and velocity.

use super::*;
use crate::physics_common::events::SENSOR_PAIR;
use rapier2d::parry::bounding_volume::Aabb;

/// The side that `toward` leans to: 1 top, 2 bottom, 3 left, 4 right, a vertical one on a tie.
/// `top` is the y of the top side, [`PhysicsWorld::top`].
pub(super) fn side_of(toward: Vector, top: f32) -> u8 {
    if toward.x.abs() > toward.y.abs() {
        if toward.x < 0.0 {
            3
        } else {
            4
        }
    } else if toward.y * top > 0.0 {
        1
    } else {
        2
    }
}

/// The velocity of the body of `collider` at `at`, zero with no body.
pub(super) fn velocity_at(bodies: &RigidBodySet, collider: &Collider, at: Vector) -> Vector {
    let body = collider.parent().and_then(|handle| bodies.get(handle));
    body.map_or(Vector::ZERO, |body| body.velocity_at_point(at))
}

/// The way from `first` to `second` by their boxes: along the axis on which neither holds the
/// other, else the one on which the middles are farther apart for their size, or, with level
/// middles on both, the one of the larger `velocity`, vertical on a tie. With level middles on
/// that axis, the side `second` comes from by `velocity`, its own minus that of `first`, then top.
/// The shortest way out would call a target in the middle of a long thin box "under" it.
///
/// The side of a sensor pair is read from the boxes of the step that starts it: with one box
/// that holds the other on each axis, it depends on the frame.
fn way_between(first: &Aabb, second: &Aabb, velocity: Vector, top: f32) -> Vector {
    let apart = second.center() - first.center();
    let reach = first.half_extents() + second.half_extents();
    let within = |axis: usize| {
        let holds = |outer: &Aabb, inner: &Aabb| {
            outer.mins[axis] <= inner.mins[axis] && inner.maxs[axis] <= outer.maxs[axis]
        };
        holds(first, second) || holds(second, first)
    };
    let sideways = match (within(0), within(1)) {
        (false, true) => true,
        (true, false) => false,
        _ if apart == Vector::ZERO => velocity.x.abs() > velocity.y.abs(),
        _ => apart.x.abs() / reach.x > apart.y.abs() / reach.y,
    };
    let axis = if sideways { Vector::X } else { Vector::Y };
    let along = match apart.dot(axis) {
        0.0 => -velocity.dot(axis),
        along => along,
    };
    if along == 0.0 {
        Vector::Y * top
    } else {
        axis * along.signum()
    }
}

/// The normal from `first` to `second`, the point and the velocity of `second` minus that of
/// `first` of a contact that starts. A solid pair gives the manifold of its deepest contact,
/// else the first one: a compound pair can have an empty first manifold. A sensor pair has
/// none: its normal is read from the boxes, and its point is on each axis the middle between
/// the larger mins and the smaller maxs, which is between them when a fast body crossed.
fn touch_of(
    bodies: &RigidBodySet,
    (first, second): (&Collider, &Collider),
    pair: Option<&ContactPair>,
    top: f32,
) -> (Vector, Vector, Vector) {
    let manifold = pair.and_then(|pair| {
        let deepest = pair.find_deepest_contact().map(|(manifold, _)| manifold);
        deepest.or_else(|| pair.manifolds().first())
    });
    let mut sum = Vector::ZERO;
    let mut count = 0.0;
    if let Some(manifold) = manifold {
        for point in &manifold.points {
            // A point of a polyline or a polygon is local to a part of it.
            let on_first = manifold.subshape_pos1();
            let on_first = on_first.map_or(point.local_p1, |&part| part * point.local_p1);
            let on_second = manifold.subshape_pos2();
            let on_second = on_second.map_or(point.local_p2, |&part| part * point.local_p2);
            sum += *first.position() * on_first + *second.position() * on_second;
            count += 2.0;
        }
    }
    let (one, two) = (first.compute_aabb(), second.compute_aabb());
    let point = if count > 0.0 {
        sum / count
    } else {
        (one.mins.max(two.mins) + one.maxs.min(two.maxs)) * 0.5
    };
    let velocity = velocity_at(bodies, second, point) - velocity_at(bodies, first, point);
    let normal = manifold
        .map(|manifold| manifold.data.normal)
        .filter(|&normal| normal != Vector::ZERO)
        .unwrap_or_else(|| way_between(&one, &two, velocity, top));
    (normal, point, velocity)
}

/// The event the handler stores, or `None` when a collider is unknown or its entity is `u32::MAX`.
/// A collider in `buffer.removed` sets `flags` bit 1 (value 2) for side A, bit 2 (value 4) for
/// side B. A sensor pair sets [`SENSOR_PAIR`]. An end keeps its side, normal, point and velocity
/// at zero, so nothing is left over from an old step.
fn collision_record(
    bodies: &RigidBodySet,
    colliders: &ColliderSet,
    buffer: &CollisionEventBuffer,
    event: CollisionEvent,
    contact_pair: Option<&ContactPair>,
) -> Option<StaticCollisionEvent> {
    let mut flags = u8::from(event.started());
    if event.sensor() {
        flags |= SENSOR_PAIR;
    }
    let mut side = |handle: ColliderHandle, bit: u8| {
        let data = colliders.get(handle).map(|c| c.user_data).or_else(|| {
            buffer.removed.get(&handle).map(|&data| {
                flags |= bit;
                data
            })
        });
        data.map_or((u32::MAX, None), unpack_collider_user_data)
    };
    let (ea, ca) = side(event.collider1(), 2);
    let (eb, cb) = side(event.collider2(), 4);
    if ea == u32::MAX || eb == u32::MAX {
        return None;
    }
    let mut record = StaticCollisionEvent {
        entity_a: ea,
        entity_b: eb,
        collider_a_id: ca.unwrap_or(u32::MAX),
        collider_b_id: cb.unwrap_or(u32::MAX),
        flags,
        ..StaticCollisionEvent::default()
    };
    let pair = colliders
        .get(event.collider1())
        .zip(colliders.get(event.collider2()));
    if let Some(pair) = pair.filter(|_| event.started()) {
        let (normal, point, velocity) = touch_of(bodies, pair, contact_pair, buffer.top);
        record.side = side_of(normal, buffer.top);
        record.normal = normal.into();
        record.point = point.into();
        record.velocity = velocity.into();
    }
    Some(record)
}

impl EventHandler for EventCollector<'_> {
    fn handle_collision_event(
        &self,
        bodies: &RigidBodySet,
        colliders: &ColliderSet,
        event: CollisionEvent,
        contact_pair: Option<&ContactPair>,
    ) {
        let mut guard = self.buf.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(record) = collision_record(bodies, colliders, &guard, event, contact_pair) {
            guard.push_of(event.collider1(), event.collider2(), record);
        }
    }

    fn handle_contact_force_event(
        &self,
        _dt: f32,
        _bodies: &RigidBodySet,
        _colliders: &ColliderSet,
        _contact_pair: &ContactPair,
        _total_force_magnitude: f32,
    ) {
    }

    fn handle_soft_body_tear_event(&self, _soft_bodies: &SoftBodySet, _event: &SoftBodyTearEvent) {}
}

impl PhysicsWorld {
    /// The y of the top side of a contact: the side gravity pulls away from, -Y with no gravity.
    /// Not [`Self::up`], which is +Y then.
    pub(super) fn top(&self) -> f32 {
        if self.gravity.y < 0.0 {
            1.0
        } else {
            -1.0
        }
    }
}
