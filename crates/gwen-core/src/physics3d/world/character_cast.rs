//! The cast against a big box.
//!
//! Parry's cast between two boxes loses precision with their size: against a box 100 m wide its
//! time of impact is off by about 1 cm, half of a 2 cm skin. A big box is cut down to the part the
//! cast can reach, which parry casts well against.

use super::collider_shape::unsupported;
use rapier3d::math::{Pose, Real, Vector};
use rapier3d::parry::bounding_volume::BoundingVolume;
use rapier3d::parry::query::{
    ClosestPoints, Contact, DefaultQueryDispatcher, NonlinearRigidMotion, QueryDispatcher,
    ShapeCastHit, ShapeCastOptions, ShapeDistance, ShapeIntersection, Unsupported,
};
use rapier3d::parry::shape::{Cuboid, Shape};

/// In metres of half size. A box with no half size above this goes to parry whole, so its result
/// stays the same to the bit. A box hero sinks into a whole floor of 4.99 m. A lower limit cuts a
/// step of 4 m of half size, and a box hero then misses it on a small lift. A hero of several
/// boxes can still sink into a floor of 3.5 to 3.9 m.
const BIG: Real = 4.0;
/// In metres around the swept shape. A shape that starts no deeper than this in the whole box has
/// the same nearest way out of the cut: a face made by the cut is then never within reach.
const MARGIN: Real = 0.5;

/// Answers `cast_shapes` for a big box `g1` against a shape `g2` with a box in it that does not
/// start deep inside, else `Unsupported`, so that the next dispatcher of a chain answers. A hit is
/// in the frame of the whole box.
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
        let big = |b: &&Cuboid| b.half_extents.max_element() > BIG && has_box(g2);
        let whole = g1.as_cuboid().filter(big).ok_or(Unsupported)?;

        // Parry answers a start inside a box with the nearest way out: from deep inside, that can
        // be a face of the cut, so the whole box goes to parry.
        let start = g2.compute_aabb(pos12);
        let out = (whole.half_extents - start.mins).min(start.maxs + whole.half_extents);
        if out.min_element() > MARGIN {
            return Err(Unsupported);
        }

        // What the cast sweeps, in the frame of the big box.
        let mut ahead = *pos12;
        ahead.translation += local_vel12 * options.max_time_of_impact;
        let mut area = start;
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
