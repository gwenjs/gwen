//! The one place that chooses the geometry of a contact and of a cast.
//!
//! A box against a round shape, a capsule, a ball or a compound of them, is computed exactly, by
//! [`exact`], and so is the cast against a triangle of a mesh or of a heightfield. The rest is
//! parry's. Three things of its cast between two boxes are repaired here, and only together do they
//! hold:
//! - its precision falls with the size of the box: against a box 100 m wide its time of impact is
//!   off by about 1 cm, half of a 2 cm skin, and boxes of 4 to 6 m are enough to sink a shape. A
//!   box is cut down to the part the cast can reach, which parry casts well against.
//! - a normal along an axis comes a hair short of it, which Rapier reads as a slope that goes down,
//!   and drops the whole move.
//! - a move along a face can get a hit on it, and the move stops there.

use super::collider_shape::unsupported;
use super::exact::{self, Round, Solid};
use super::triangle::Face;
use rapier3d::math::{Pose, Real, Vector};
use rapier3d::parry::bounding_volume::BoundingVolume;
use rapier3d::parry::query::details::{
    cast_shapes_composite_shape_shape, cast_shapes_heightfield_shape,
};
use rapier3d::parry::query::{
    ClosestPoints, Contact, DefaultQueryDispatcher, NonlinearRigidMotion, QueryDispatcher,
    ShapeCastHit, ShapeCastOptions, ShapeDistance, ShapeIntersection, Unsupported,
};
use rapier3d::parry::shape::{Cuboid, Shape};
use rapier3d::prelude::Collider;
use std::cmp::Ordering;

/// In metres of half size. A box with a half size above this is cut. What the cast loses grows with
/// the size: under this, a box is cast whole, and its time of impact stays the same to the bit.
const BIG: Real = 1.0;
/// In metres around the swept shape. A shape that starts no deeper than this in the whole box has
/// the same nearest way out of the cut: a face made by the cut is then never within reach.
const MARGIN: Real = 0.5;

/// A normal this near an axis of the box is put on it.
const AXIS: Real = 0.001;
/// A cast runs along a face when its motion is no more than this part along the normal.
const ALONG: Real = 0.05;
/// In metres: how much nearer than `target_distance` a true hit comes, at least.
const SKIM: Real = 0.0002;

/// `shape` is a capsule, a ball, or a compound of nothing else.
pub(super) fn is_round(shape: &dyn Shape) -> bool {
    match shape.as_compound() {
        Some(compound) => {
            let mut parts = compound.shapes().iter();
            parts.all(|(_, part)| Round::of(part.as_ref()).is_some())
        }
        None => Round::of(shape).is_some(),
    }
}

/// The radius of a round `shape`: that of its first part. Zero for another shape.
pub(super) fn radius(shape: &dyn Shape) -> Real {
    let first = shape
        .as_compound()
        .and_then(|compound| compound.shapes().first());
    Round::of(first.map_or(shape, |(_, part)| part.as_ref())).map_or(0.0, |round| round.radius)
}

/// The centre of the round bottom of each capsule and ball of a round `shape` at `pose`, and its
/// radius: the lower end of its segment, or the middle of a level one.
pub(super) fn bottoms<'a>(
    shape: &'a dyn Shape,
    pose: &'a Pose,
) -> impl Iterator<Item = (Vector, Real)> + 'a {
    let compound = shape.as_compound();
    let alone = compound.is_none().then_some((Pose::default(), shape));
    let parts = compound.into_iter().flat_map(|c| c.shapes());
    let parts = parts.map(|(at, part)| (*at, part.as_ref()));
    parts.chain(alone).filter_map(move |(at, part)| {
        let whole = *pose * at;
        let (a, b, radius) = match part.as_capsule() {
            Some(c) => (c.segment.a, c.segment.b, c.radius),
            None => (Vector::ZERO, Vector::ZERO, part.as_ball()?.radius),
        };
        let (a, b) = (whole * a, whole * b);
        let centre = match a.y.total_cmp(&b.y) {
            Ordering::Less => a,
            Ordering::Greater => b,
            Ordering::Equal => (a + b) * 0.5,
        };
        Some((centre, radius))
    })
}

/// The answer of `each` with the least `key`, over the capsules and balls of a round `shape` at
/// `pos12`. `each` answers in the frame of a part, `local` puts it in the frame of `shape`.
fn least_of_parts<T>(
    shape: &dyn Shape,
    pos12: &Pose,
    each: impl Fn(&Pose, Round) -> Option<T>,
    key: impl Fn(&T) -> Real,
    local: impl Fn(&mut T, &Pose),
) -> Option<T> {
    let Some(compound) = shape.as_compound() else {
        return each(pos12, Round::of(shape)?);
    };
    let mut least: Option<T> = None;
    for (at, part) in compound.shapes() {
        let found = Round::of(part.as_ref()).and_then(|round| each(&(*pos12 * *at), round));
        if let Some(mut found) = found {
            if least.as_ref().is_none_or(|kept| key(&found) < key(kept)) {
                local(&mut found, at);
                least = Some(found);
            }
        }
    }
    least
}

/// The contact of the box `whole`, first, and of a round `shape`, second, at `pos12`.
fn round_contact(pos12: &Pose, whole: &Cuboid, shape: &dyn Shape, reach: Real) -> Option<Contact> {
    least_of_parts(
        shape,
        pos12,
        |from, round| exact::contact(from, whole, round, reach),
        |contact| contact.dist,
        |contact, at| {
            contact.point2 = *at * contact.point2;
            contact.normal2 = at.rotation * contact.normal2;
        },
    )
}

/// The contact of `collider`, first, and of `shape` at `pose`, second, in the world.
pub(super) fn contact(
    collider: &Collider,
    shape: &dyn Shape,
    pose: &Pose,
    reach: Real,
) -> Result<Option<Contact>, Unsupported> {
    let (at, other) = (collider.position(), collider.shape());
    let Some(whole) = other.as_cuboid().filter(|_| is_round(shape)) else {
        return rapier3d::parry::query::contact(at, other, pose, shape, reach);
    };
    let mut found = round_contact(&at.inv_mul(pose), whole, shape, reach);
    if let Some(contact) = &mut found {
        contact.transform_by_mut(at, pose);
    }
    Ok(found)
}

/// The first hit of a round `shape` at `pos12` on the box or the triangle `whole`.
fn round_cast(
    pos12: &Pose,
    local_vel12: Vector,
    whole: &impl Solid,
    shape: &dyn Shape,
    options: ShapeCastOptions,
) -> Option<ShapeCastHit> {
    least_of_parts(
        shape,
        pos12,
        |from, round| exact::cast(from, local_vel12, whole, round, options),
        |hit| hit.time_of_impact,
        |hit, at| {
            hit.witness2 = *at * hit.witness2;
            hit.normal2 = at.rotation * hit.normal2;
        },
    )
}

/// Answers for a round shape, exactly: `cast_shapes` with a box, a triangle, a mesh or a
/// heightfield first, `contact` with a box second, as a move asks them. Else `Unsupported`, so that
/// the next dispatcher answers.
pub(super) struct RoundCasts;

impl QueryDispatcher for RoundCasts {
    fn cast_shapes(
        &self,
        pos12: &Pose,
        local_vel12: Vector,
        g1: &dyn Shape,
        g2: &dyn Shape,
        options: ShapeCastOptions,
    ) -> Result<Option<ShapeCastHit>, Unsupported> {
        if !is_round(g2) {
            return Err(Unsupported);
        }
        // A mesh and a heightfield are opened here: each of their triangles is asked of `self`.
        if let Some(mesh) = g1.as_trimesh() {
            let hit =
                cast_shapes_composite_shape_shape(self, pos12, local_vel12, mesh, g2, options);
            return Ok(hit);
        }
        if let Some(field) = g1.as_heightfield() {
            return cast_shapes_heightfield_shape(self, pos12, local_vel12, field, g2, options);
        }
        if let Some(whole) = g1.as_cuboid() {
            return Ok(round_cast(pos12, local_vel12, whole, g2, options));
        }
        let triangle = g1.as_triangle().ok_or(Unsupported)?;
        let corners = [triangle.a, triangle.b, triangle.c].map(Vector::as_dvec3);
        let hit =
            Face::new(corners).and_then(|face| round_cast(pos12, local_vel12, &face, g2, options));
        Ok(hit)
    }

    fn contact(
        &self,
        pos12: &Pose,
        g1: &dyn Shape,
        g2: &dyn Shape,
        prediction: Real,
    ) -> Result<Option<Contact>, Unsupported> {
        let whole = g2.as_cuboid().filter(|_| is_round(g1)).ok_or(Unsupported)?;
        let found = round_contact(&pos12.inverse(), whole, g1, prediction);
        Ok(found.map(Contact::flipped))
    }

    unsupported!(
        intersection_test(&Pose, &dyn Shape, &dyn Shape) -> ShapeIntersection;
        distance(&Pose, &dyn Shape, &dyn Shape) -> ShapeDistance;
        closest_points(&Pose, &dyn Shape, &dyn Shape, Real) -> ClosestPoints;
        cast_shapes_nonlinear(
            &NonlinearRigidMotion, &dyn Shape, &NonlinearRigidMotion, &dyn Shape, Real, Real, bool
        ) -> Option<ShapeCastHit>;
    );
}

/// Answers `cast_shapes` for a box `g1` against a shape `g2` with a box in it that does not start
/// deep inside, else `Unsupported`, so that the next dispatcher of a chain answers. A compound is
/// cast part by part. A hit is in the frames of `g1` and `g2`.
pub(super) struct NearCasts;

/// `shape` is a box, or a compound with one.
fn has_box(shape: &dyn Shape) -> bool {
    shape.as_cuboid().is_some()
        || shape.as_compound().is_some_and(|compound| {
            let mut parts = compound.shapes().iter();
            parts.any(|(_, part)| part.as_cuboid().is_some())
        })
}

impl QueryDispatcher for NearCasts {
    fn cast_shapes(
        &self,
        pos12: &Pose,
        local_vel12: Vector,
        g1: &dyn Shape,
        g2: &dyn Shape,
        options: ShapeCastOptions,
    ) -> Result<Option<ShapeCastHit>, Unsupported> {
        let whole = g1.as_cuboid().filter(|_| has_box(g2)).ok_or(Unsupported)?;

        // Parry answers a start inside a box with the nearest way out: from deep inside, that can
        // be a face of the cut, so the whole box goes to parry.
        let start = g2.compute_aabb(pos12);
        let out = (whole.half_extents - start.mins).min(start.maxs + whole.half_extents);
        if out.min_element() > MARGIN {
            return Err(Unsupported);
        }

        let Some(compound) = g2.as_compound() else {
            return cast_part(whole, pos12, local_vel12, g2, options);
        };
        // Whole, a compound has no contact to ask: each part is cast, and the first hit is kept.
        let mut first: Option<ShapeCastHit> = None;
        for (at, part) in compound.shapes() {
            let from = *pos12 * *at;
            let found = cast_part(whole, &from, local_vel12, part.as_ref(), options)?;
            let sooner = |hit: &ShapeCastHit| {
                first.is_none_or(|kept| hit.time_of_impact < kept.time_of_impact)
            };
            if let Some(mut hit) = found.filter(sooner) {
                hit.witness2 = *at * hit.witness2;
                hit.normal2 = at.rotation * hit.normal2;
                first = Some(hit);
            }
        }
        Ok(first)
    }

    unsupported! {
        intersection_test(&Pose, &dyn Shape, &dyn Shape) -> ShapeIntersection;
        distance(&Pose, &dyn Shape, &dyn Shape) -> ShapeDistance;
        contact(&Pose, &dyn Shape, &dyn Shape, Real) -> Option<Contact>;
        closest_points(&Pose, &dyn Shape, &dyn Shape, Real) -> ClosestPoints;
        cast_shapes_nonlinear(
            &NonlinearRigidMotion, &dyn Shape, &NonlinearRigidMotion, &dyn Shape, Real, Real, bool
        ) -> Option<ShapeCastHit>;
    }
}

/// The cast of one shape `g2` against the box `whole`, with its normal and its false hits repaired.
fn cast_part(
    whole: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Result<Option<ShapeCastHit>, Unsupported> {
    let found = if whole.half_extents.max_element() > BIG {
        cast_near(whole, pos12, local_vel12, g2, options)?
    } else {
        DefaultQueryDispatcher.cast_shapes(pos12, local_vel12, whole, g2, options)?
    };
    let Some(mut hit) = found else {
        return Ok(None);
    };
    hit.normal1 = squared(hit.normal1);
    let along = hit.normal1.dot(local_vel12).abs() <= ALONG * local_vel12.length();
    if along && stays_clear(whole, pos12, local_vel12, g2, options)? {
        return Ok(None);
    }
    Ok(Some(hit))
}

/// The cast of `g2` against the part of the box `whole` that it can reach.
fn cast_near(
    whole: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Result<Option<ShapeCastHit>, Unsupported> {
    // What the cast sweeps, in the frame of the box.
    let mut ahead = *pos12;
    ahead.translation += local_vel12 * options.max_time_of_impact;
    let mut area = g2.compute_aabb(pos12);
    area.merge(&g2.compute_aabb(&ahead));
    let area = area.loosened(options.target_distance + MARGIN);
    // The real faces of the box stay where they are.
    let mins = area.mins.max(-whole.half_extents);
    let maxs = area.maxs.min(whole.half_extents);
    if mins.cmpgt(maxs).any() {
        return Ok(None);
    }

    let centre = (mins + maxs) * 0.5;
    let near = Cuboid::new((maxs - mins) * 0.5);
    let mut from_centre = *pos12;
    from_centre.translation -= centre;
    let found =
        DefaultQueryDispatcher.cast_shapes(&from_centre, local_vel12, &near, g2, options)?;
    Ok(found.map(|mut hit| {
        hit.witness1 += centre;
        hit
    }))
}

/// `normal`, put on the axis of the box that it is within `AXIS` of.
fn squared(normal: Vector) -> Vector {
    for axis in [Vector::X, Vector::Y, Vector::Z] {
        let on = normal.dot(axis);
        if on.abs() > 0.5 && (normal - axis * on).length() < AXIS {
            return axis * on.signum();
        }
    }
    normal
}

/// Two convex shapes have a plane between them: the gap to it at the start, less what the whole
/// move closes, is a gap that the cast keeps. No hit is true while it is over the target.
fn stays_clear(
    g1: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Result<bool, Unsupported> {
    if g2.as_support_map().is_none() {
        return Ok(false);
    }
    let start = DefaultQueryDispatcher.contact(pos12, g1, g2, Real::MAX)?;
    Ok(start.is_some_and(|contact| {
        let closing = (-contact.normal1.dot(local_vel12) * options.max_time_of_impact).max(0.0);
        contact.dist - closing >= options.target_distance - SKIM
    }))
}
