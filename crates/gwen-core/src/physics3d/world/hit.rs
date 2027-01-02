//! The collision events of a step, and what a contact says: its sides, normal, point and
//! velocity.

use super::*;
use crate::physics_common::events::SENSOR_PAIR;
use crate::physics_common::sides::way_between;
use rapier3d::parry::query;

/// [`SENSOR_PAIR`] in the `u32` flags of a 3D record.
pub(super) const SENSOR_BIT: u32 = SENSOR_PAIR as u32;

/// The axes by rank on a tie of two sides: top or bottom, then front or back.
const ORDER: [usize; 3] = [1, 2, 0];

/// The side on `axis`: 1 top (+Y), 2 bottom, 3 left (+X), 4 right, 5 front (+Z), 6 back.
fn side_on(axis: usize, sign: f32) -> u8 {
    let plus = [3, 1, 5][axis];
    if sign > 0.0 {
        plus
    } else {
        plus + 1
    }
}

/// The side of a body turned by `turn` that the world direction `toward` leans to: the largest
/// part of `turn⁻¹ · toward` wins.
fn side_of(toward: Vector, turn: Rotation) -> u8 {
    let local = turn.inverse() * toward;
    let mut axis = ORDER[0];
    for next in ORDER {
        if local[next].abs() > local[axis].abs() {
            axis = next;
        }
    }
    side_on(axis, local[axis])
}

/// The turn of the body of `collider`, else the one of the collider.
fn turn_of(bodies: &RigidBodySet, collider: &Collider) -> Rotation {
    let body = collider.parent().and_then(|handle| bodies.get(handle));
    body.map_or(collider.position().rotation, |body| {
        body.position().rotation
    })
}

/// The velocity of the body of `collider` at `at`, zero with no body.
fn velocity_at(bodies: &RigidBodySet, collider: &Collider, at: Vector) -> Vector {
    let body = collider.parent().and_then(|handle| bodies.get(handle));
    body.map_or(Vector::ZERO, |body| body.velocity_at_point(at))
}

/// The box of the shape of `collider` in the frame turned by `turn`: `[mins, maxs]`.
fn box_in(collider: &Collider, turn: Rotation) -> [[f32; 3]; 2] {
    let back = turn.inverse();
    let at = collider.position();
    let local = Pose::from_parts(back * at.translation, back * at.rotation);
    let aabb = collider.shape().compute_aabb(&local);
    [aabb.mins.into(), aabb.maxs.into()]
}

/// The rounding of two boxes read in a turned frame: some last bits of their largest
/// coordinate, which is never under their half size, so it follows both the sizes and the
/// place. Without it, level faces and middles would differ, and the side of a sensor pair
/// would change with its place in the world.
fn rounding(boxes: [[[f32; 3]; 2]; 2]) -> f32 {
    let bounds = boxes.as_flattened().as_flattened().iter();
    16.0 * f32::EPSILON * bounds.fold(0.0, |most: f32, bound| most.max(bound.abs()))
}

/// What a started contact says.
struct Touch {
    normal: Vector,
    point: Vector,
    velocity: Vector,
    side: u8,
    other_side: u8,
}

/// The normal and point of the manifold of the deepest contact, else the first one: a mesh or
/// compound pair can have an empty first manifold. The point is the mean of its points of both.
fn of_manifold(
    pair: &ContactPair,
    (first, second): (&Collider, &Collider),
) -> Option<(Vector, Vector)> {
    let deepest = pair.find_deepest_contact().map(|(manifold, _)| manifold);
    let manifold = deepest.or_else(|| pair.manifolds().first())?;
    let mut sum = Vector::ZERO;
    let mut count = 0.0;
    for point in &manifold.points {
        // A point of a mesh or a compound is local to a part of it.
        let on_first = manifold.subshape_pos1();
        let on_first = on_first.map_or(point.local_p1, |&part| part * point.local_p1);
        let on_second = manifold.subshape_pos2();
        let on_second = on_second.map_or(point.local_p2, |&part| part * point.local_p2);
        sum += *first.position() * on_first + *second.position() * on_second;
        count += 2.0;
    }
    let normal = manifold.data.normal;
    (count > 0.0 && normal != Vector::ZERO).then(|| (normal, sum / count))
}

/// The normal and point of Parry's contact query, when one of the two shapes is a surface: the
/// box around a whole mesh says nothing of the part that is met.
fn of_surface(first: &Collider, second: &Collider) -> Option<(Vector, Vector)> {
    let surface = |collider: &Collider| {
        let kind = collider.shape().shape_type();
        matches!(kind, ShapeType::TriMesh | ShapeType::HeightField)
    };
    if !surface(first) && !surface(second) {
        return None;
    }
    let (one, two) = (first.position(), second.position());
    let found = query::contact(one, first.shape(), two, second.shape(), 0.0).ok()??;
    let normal = found.normal1;
    (normal != Vector::ZERO).then(|| (normal, (found.point1 + found.point2) * 0.5))
}

/// What the boxes of both shapes, in the frame of the body of `me`, say to it: the axis that
/// leads to `other`, level ones going `up`. The point is on each axis the middle between the
/// larger mins and the smaller maxs, which is between them when a fast body crossed.
fn of_boxes(bodies: &RigidBodySet, me: &Collider, other: &Collider, up: f32) -> Touch {
    let turn = turn_of(bodies, me);
    let (mine, theirs) = (box_in(me, turn), box_in(other, turn));
    let middle: [f32; 3] = std::array::from_fn(|axis| {
        (mine[0][axis].max(theirs[0][axis]) + mine[1][axis].min(theirs[1][axis])) * 0.5
    });
    let point = turn * Vector::from(middle);
    let velocity = velocity_at(bodies, other, point) - velocity_at(bodies, me, point);
    let local: [f32; 3] = (turn.inverse() * velocity).into();
    let slack = rounding([mine, theirs]);
    let (axis, sign) = way_between(mine, theirs, local, ORDER, (1, up), slack);
    let mut way = Vector::ZERO;
    way[axis] = sign;
    Touch {
        normal: turn * way,
        point,
        velocity,
        side: side_on(axis, sign),
        other_side: 0,
    }
}

/// The contact of `first` and `second` that starts. A sensor pair has no `pair`: a surface is
/// asked to Parry, else each side is read from the boxes in the frame of its own body.
fn touch_of(
    bodies: &RigidBodySet,
    (first, second): (&Collider, &Collider),
    pair: Option<&ContactPair>,
) -> Touch {
    let met = pair.and_then(|pair| of_manifold(pair, (first, second)));
    if let Some((normal, point)) = met.or_else(|| of_surface(first, second)) {
        return Touch {
            normal,
            point,
            velocity: velocity_at(bodies, second, point) - velocity_at(bodies, first, point),
            side: side_of(normal, turn_of(bodies, first)),
            other_side: side_of(-normal, turn_of(bodies, second)),
        };
    }
    // Level middles at rest: A top, B bottom.
    let other_side = of_boxes(bodies, second, first, -1.0).side;
    Touch {
        other_side,
        ..of_boxes(bodies, first, second, 1.0)
    }
}

/// The event the handler stores, or `None` when a collider is unknown or its entity is `u32::MAX`.
/// A collider in `removed` sets `flags` bit 1 (value 2) for side A, bit 2 (value 4) for side B.
/// A sensor pair sets [`SENSOR_PAIR`]. An end keeps its sides, normal, point and velocity at
/// zero, so nothing is left over from an old step.
fn collision_record(
    bodies: &RigidBodySet,
    colliders: &ColliderSet,
    removed: &FxHashMap<ColliderHandle, u128>,
    event: CollisionEvent,
    contact_pair: Option<&ContactPair>,
) -> Option<PhysicsCollisionEvent3D> {
    let mut flags = u32::from(event.started());
    if event.sensor() {
        flags |= SENSOR_BIT;
    }
    let mut side = |handle: ColliderHandle, bit: u32| {
        let data = colliders.get(handle).map(|c| c.user_data).or_else(|| {
            removed.get(&handle).map(|&data| {
                flags |= bit;
                data
            })
        });
        data.map_or((u32::MAX, None), unpack_user_data)
    };
    let (ea, ca) = side(event.collider1(), 2);
    let (eb, cb) = side(event.collider2(), 4);
    if ea == u32::MAX || eb == u32::MAX {
        return None;
    }
    let mut record = PhysicsCollisionEvent3D {
        entity_a: ea,
        entity_b: eb,
        flags,
        collider_a_id: ca.unwrap_or(u32::MAX),
        collider_b_id: cb.unwrap_or(u32::MAX),
        ..PhysicsCollisionEvent3D::default()
    };
    let pair = colliders
        .get(event.collider1())
        .zip(colliders.get(event.collider2()));
    if let Some(pair) = pair.filter(|_| event.started()) {
        let touch = touch_of(bodies, pair, contact_pair);
        record.normal = touch.normal.into();
        record.point = touch.point.into();
        record.velocity = touch.velocity.into();
        record.side = touch.side;
        record.other_side = touch.other_side;
    }
    Some(record)
}

impl EventHandler for EventCollector3D<'_> {
    fn handle_collision_event(
        &self,
        bodies: &RigidBodySet,
        colliders: &ColliderSet,
        event: CollisionEvent,
        contact_pair: Option<&ContactPair>,
    ) {
        let mut guard = self.buf.lock().unwrap_or_else(PoisonError::into_inner);
        let removed = &guard.removed;
        if let Some(record) = collision_record(bodies, colliders, removed, event, contact_pair) {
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
