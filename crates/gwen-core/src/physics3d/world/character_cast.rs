//! The cast of a box or a capsule against a box.
//!
//! Five things of parry's cast against a box are repaired here, and only together do they hold:
//! - its precision falls with the size of the box: against a box 100 m wide its time of impact is
//!   off by about 1 cm, half of a 2 cm skin, and boxes of 4 to 6 m are enough to sink a shape. A
//!   box is cut down to the part the cast can reach, which parry casts well against.
//! - a normal along an axis comes a hair short of it, which Rapier reads as a slope that goes down,
//!   and drops the whole move.
//! - a move along a face can get a hit on it, and the move stops there.
//! - a hit of a round shape can have a right time and a noise normal, which Rapier reads as a
//!   slope that is not there.
//! - a round shape at the target distance that comes at the box can be missed, or hit late: the
//!   move then takes it into the box.

use super::collider_shape::unsupported;
use rapier3d::math::{Pose, Real, Vector};
use rapier3d::parry::bounding_volume::BoundingVolume;
use rapier3d::parry::query::{
    ClosestPoints, Contact, DefaultQueryDispatcher, NonlinearRigidMotion, QueryDispatcher,
    ShapeCastHit, ShapeCastOptions, ShapeCastStatus, ShapeDistance, ShapeIntersection, Unsupported,
};
use rapier3d::parry::shape::{Cuboid, Shape};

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
/// A motion that goes no more than this part toward a shape does not bring it nearer.
const LEVEL: Real = 0.0001;
/// In metres. Nearer than this, the normal of a contact can be noise too.
const TOUCH: Real = 0.001;
/// In metres over `target_distance`: how far the contact at the place of a hit is looked for.
const SLACK: Real = 0.01;
/// In metres. A cast that lets a shape go this far past its contact is wrong. A smaller error is
/// left: repaired, it shakes a character that hardly moves.
const DEEP: Real = 0.001;

/// Answers `cast_shapes` for a box `g1` against a shape `g2` with a box or a capsule in it that
/// does not start deep inside, else `Unsupported`, so that the next dispatcher of a chain answers.
/// A compound is cast part by part. A hit is in the frames of `g1` and `g2`.
pub(super) struct NearCasts;

/// `shape` is a box or a capsule, or a compound with one.
fn is_cut_for(shape: &dyn Shape) -> bool {
    let one = |shape: &dyn Shape| shape.as_cuboid().is_some() || shape.as_capsule().is_some();
    one(shape)
        || shape.as_compound().is_some_and(|compound| {
            let mut parts = compound.shapes().iter();
            parts.any(|(_, part)| one(part.as_ref()))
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
        let whole = g1
            .as_cuboid()
            .filter(|_| is_cut_for(g2))
            .ok_or(Unsupported)?;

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

/// The cast of one shape `g2` against the box `whole`, with its normals and its false hits
/// repaired.
fn cast_part(
    whole: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Result<Option<ShapeCastHit>, Unsupported> {
    let reached = if whole.half_extents.max_element() > BIG {
        near_part(whole, pos12, local_vel12, g2, options)
    } else {
        Some((*whole, Vector::ZERO))
    };
    // Every question to parry is about this box, from its centre: the answers then hang on what is
    // near the shape, and not on the size of the box.
    let Some((near, centre)) = reached else {
        return Ok(None);
    };
    let mut from = *pos12;
    from.translation -= centre;
    let mut found = DefaultQueryDispatcher.cast_shapes(&from, local_vel12, &near, g2, options)?;
    if g2.as_cuboid().is_none() {
        if let Some(hit) = found.as_mut() {
            normals_of_contact(hit, &near, &from, local_vel12, g2, options)?;
        }
        found = not_past_touch(found, &near, &from, local_vel12, g2, options)?;
    }
    let Some(mut hit) = found else {
        return Ok(None);
    };
    hit.normal1 = squared(hit.normal1);
    let along = hit.normal1.dot(local_vel12).abs() <= ALONG * local_vel12.length();
    if along && stays_clear(&near, &from, local_vel12, g2, options)? {
        return Ok(None);
    }
    hit.witness1 += centre;
    Ok(Some(hit))
}

/// The part of the box `whole` that the cast of `g2` can reach, as a box and its centre. `None`
/// when it can reach none.
fn near_part(
    whole: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Option<(Cuboid, Vector)> {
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
        return None;
    }
    Some((Cuboid::new((maxs - mins) * 0.5), (mins + maxs) * 0.5))
}

/// Gives `hit` the normals of the contact at its place, when the two shapes are apart there.
fn normals_of_contact(
    hit: &mut ShapeCastHit,
    g1: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Result<(), Unsupported> {
    let mut there = *pos12;
    there.translation += local_vel12 * hit.time_of_impact;
    let margin = options.target_distance + SLACK;
    let found = DefaultQueryDispatcher.contact(&there, g1, g2, margin)?;
    if let Some(contact) = found.filter(|contact| contact.dist > TOUCH) {
        hit.normal1 = contact.normal1;
        hit.normal2 = contact.normal2;
    }
    Ok(())
}

/// Parry can miss a round shape that starts at the target distance of an edge or a face and comes
/// at it, or answer it late: the move then takes it through. `found` is what parry answered. The
/// contact at the start replaces it when it stops the shape more than `DEEP` sooner.
fn not_past_touch(
    found: Option<ShapeCastHit>,
    g1: &Cuboid,
    pos12: &Pose,
    local_vel12: Vector,
    g2: &dyn Shape,
    options: ShapeCastOptions,
) -> Result<Option<ShapeCastHit>, Unsupported> {
    let margin = options.target_distance + SKIM;
    let Some(contact) = DefaultQueryDispatcher.contact(pos12, g1, g2, margin)? else {
        return Ok(found);
    };
    let toward = -contact.normal1.dot(local_vel12);
    // How long the move takes to close what is left over the target.
    let time = ((contact.dist - options.target_distance) / toward).max(0.0);
    let comes = contact.dist > TOUCH && toward > ALONG * local_vel12.length();
    // How far parry lets the shape go.
    let reached = found.map_or(options.max_time_of_impact, |hit| hit.time_of_impact);
    if !comes || (reached - time) * toward <= DEEP {
        return Ok(found);
    }
    Ok(Some(ShapeCastHit {
        time_of_impact: time,
        witness1: contact.point1,
        witness2: pos12.inverse_transform_point(contact.point2),
        normal1: contact.normal1,
        normal2: contact.normal2,
        status: ShapeCastStatus::Converged,
        subshape1: 0,
        subshape2: 0,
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
    let round = g2.as_cuboid().is_none();
    Ok(start.is_some_and(|contact| {
        let toward = -contact.normal1.dot(local_vel12);
        let closing = (toward * options.max_time_of_impact).max(0.0);
        // Parry drops a move that takes a round shape out of a box it overlaps. Along the face, a
        // rounding decides.
        let inside = round && contact.dist < 0.0 && toward <= LEVEL * local_vel12.length();
        inside || contact.dist - closing >= options.target_distance - SKIM
    }))
}
