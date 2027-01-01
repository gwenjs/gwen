//! The contact and the cast of a box, and the cast of a triangle, against a round shape, a capsule
//! or a ball, by direct geometry: parry computes them by approximation, and its error grows with
//! the size of the box or of the triangle.
//!
//! All is computed in `f64`, in the frame of the box or of the triangle. A round shape is a segment
//! and a radius. This file uses rapier and `character_triangle.rs` alone:
//! `tests/physics3d_character_exact.rs` includes both on their own.

use super::character_triangle::{Face, Near};
use rapier3d::math::{Pose, Real, Vector};
use rapier3d::parry::glamx::DVec3;
use rapier3d::parry::query::{Contact, ShapeCastHit, ShapeCastOptions, ShapeCastStatus};
use rapier3d::parry::shape::{Cuboid, Shape};

/// In metres. A gap to the wanted distance under this is closed.
const CLOSED: f64 = 1.0e-6;
/// A motion that closes no more than this part of its length runs along the box.
const ALONG: f64 = 1.0e-6;

/// A capsule or a ball: the ends of its segment in its own frame, and its radius.
#[derive(Clone, Copy)]
pub(super) struct Round {
    a: Vector,
    b: Vector,
    pub(super) radius: Real,
}

impl Round {
    /// `shape` as a segment and a radius, when it is a capsule or a ball.
    pub(super) fn of(shape: &dyn Shape) -> Option<Self> {
        if let Some(capsule) = shape.as_capsule() {
            let (a, b) = (capsule.segment.a, capsule.segment.b);
            return Some(Self {
                a,
                b,
                radius: capsule.radius,
            });
        }
        shape.as_ball().map(|ball| Self {
            a: Vector::ZERO,
            b: Vector::ZERO,
            radius: ball.radius,
        })
    }
}

/// What a segment is cast against: a box centred on the origin, or a triangle.
pub(super) trait Solid {
    /// The segment from `a` over `d` against it.
    fn nearest(&self, a: DVec3, d: DVec3) -> Near;
}

impl Solid for Cuboid {
    fn nearest(&self, a: DVec3, d: DVec3) -> Near {
        nearest(a, d, self.half_extents.as_dvec3())
    }
}

impl Solid for Face {
    fn nearest(&self, a: DVec3, d: DVec3) -> Near {
        Face::nearest(self, a, d)
    }
}

/// What of `p` is out of the box of half sizes `half`.
fn excess(p: DVec3, half: DVec3) -> DVec3 {
    p - p.clamp(-half, half)
}

/// The part of `d`, from 0 to 1, where the segment from `a` over `d` is closest to the box of half
/// sizes `half`: the middle of the flat part, when it runs along a face.
fn closest(a: DVec3, d: DVec3, half: DVec3) -> f64 {
    // Half the slope of the squared distance along the segment: it never falls, and is linear
    // between the places where the segment crosses the plane of a face.
    let slope = |s: f64| excess(a + d * s, half).dot(d);
    let mut cuts = [0.0f64; 8];
    let mut count = 1;
    for axis in 0..3 {
        if d[axis] != 0.0 {
            for face in [-half[axis], half[axis]] {
                let s = (face - a[axis]) / d[axis];
                if s > 0.0 && s < 1.0 {
                    cuts[count] = s;
                    count += 1;
                }
            }
        }
    }
    cuts[count] = 1.0;
    count += 1;
    cuts[..count].sort_unstable_by(f64::total_cmp);
    // The first place where the slope is at zero or over it; with `strict`, over it.
    let first = |strict: bool| {
        let past = |v: f64| if strict { v > 0.0 } else { v >= 0.0 };
        let mut low = (0.0, slope(0.0));
        if past(low.1) {
            return 0.0;
        }
        for &s in &cuts[1..count] {
            let high = (s, slope(s));
            if past(high.1) {
                return low.0 - low.1 * (high.0 - low.0) / (high.1 - low.1);
            }
            low = high;
        }
        1.0
    };
    0.5 * (first(false) + first(true))
}

/// The segment from `a` over `d` against the box of half sizes `half`.
fn nearest(a: DVec3, d: DVec3, half: DVec3) -> Near {
    let on_segment = a + d * closest(a, d, half);
    let out = excess(on_segment, half);
    let squared = out.length_squared();
    if squared > 1.0e-18 {
        let dist = squared.sqrt();
        let normal = out / dist;
        return Near {
            dist,
            normal,
            on_segment,
            on_solid: on_segment.clamp(-half, half),
        };
    }
    inside(a, d, half)
}

/// The shortest way out for a segment that enters the box: along an axis of the box, or square to
/// one and to the segment.
fn inside(a: DVec3, d: DVec3, half: DVec3) -> Near {
    let (centre, arm) = (a + d * 0.5, d * 0.5);
    let mut best = (f64::MAX, DVec3::Y);
    let axes = [DVec3::X, DVec3::Y, DVec3::Z];
    for axis in axes.into_iter().chain(axes.map(|axis| arm.cross(axis))) {
        let length = axis.length();
        if length <= 1.0e-9 {
            continue;
        }
        let normal = axis / length;
        let at = centre.dot(normal);
        let depth = half.dot(normal.abs()) + arm.dot(normal).abs() - at.abs();
        if depth < best.0 {
            best = (depth, if at < 0.0 { -normal } else { normal });
        }
    }
    let (depth, normal) = best;
    // Moved out by the depth, the segment touches the box where it was deepest. A flat one is
    // deepest all along, and its middle may be beside the box.
    let on_segment = a + d * closest(a + normal * depth, d, half);
    let dist = -depth;
    let on_solid = if dist >= 0.0 {
        on_segment.clamp(-half, half)
    } else {
        on_segment - normal * dist
    };
    Near {
        dist,
        normal,
        on_segment,
        on_solid,
    }
}

/// The segment of `round` at `pos12`, in the frame of the box, as a start and a span.
fn placed(pos12: &Pose, round: Round) -> (DVec3, DVec3) {
    // In f64 from here: an f32 has a step of 0.12 mm at 1,500 m.
    let (turn, shift) = (pos12.rotation.as_dquat(), pos12.translation.as_dvec3());
    let a = turn * round.a.as_dvec3() + shift;
    let b = turn * round.b.as_dvec3() + shift;
    (a, b - a)
}

/// The contact of `near`, the solid first, with `round` turned as at `pos12` and moved to `at`.
fn contact_at(pos12: &Pose, at: DVec3, near: &Near, round: Round) -> Contact {
    let normal = near.normal;
    let back = pos12.rotation.as_dquat().conjugate();
    let on_round = near.on_segment - normal * f64::from(round.radius);
    Contact {
        point1: near.on_solid.as_vec3(),
        point2: (back * (on_round - at)).as_vec3(),
        normal1: normal.as_vec3(),
        normal2: (back * -normal).as_vec3(),
        dist: (near.dist - f64::from(round.radius)) as Real,
        subshape1: 0,
        subshape2: 0,
    }
}

/// The contact of the box `whole`, first, and of `round`, second, placed by `pos12` in the frame of
/// the box, when they are not farther than `prediction`.
pub(super) fn contact(
    pos12: &Pose,
    whole: &Cuboid,
    round: Round,
    prediction: Real,
) -> Option<Contact> {
    let half = whole.half_extents.as_dvec3();
    let (a, d) = placed(pos12, round);
    let at = pos12.translation.as_dvec3();
    let found = contact_at(pos12, at, &nearest(a, d, half), round);
    (found.dist <= prediction).then_some(found)
}

/// The cast against the box or the triangle `whole`, first, of `round`, second, placed by `pos12`
/// in its frame and moving by `vel12` in it. The options mean what they mean to parry.
pub(super) fn cast(
    pos12: &Pose,
    vel12: Vector,
    whole: &impl Solid,
    round: Round,
    options: ShapeCastOptions,
) -> Option<ShapeCastHit> {
    let (a, d) = placed(pos12, round);
    let velocity = vel12.as_dvec3();
    let wanted = f64::from(round.radius) + f64::from(options.target_distance);
    let limit = f64::from(options.max_time_of_impact);
    let level = ALONG * velocity.length();
    let mut time = 0.0;
    let mut near = whole.nearest(a, d);
    let started_within = near.dist <= wanted + CLOSED;
    // The distance is convex in time: each tangent step stays under the true time.
    for turn in 0..32 {
        let gap = near.dist - wanted;
        let closing = -near.normal.dot(velocity);
        let free = closing <= level;
        if gap <= CLOSED {
            // A motion that comes no nearer is free, unless a penetration must stop it.
            if free && !(turn == 0 && options.stop_at_penetration) {
                return None;
            }
            break;
        }
        if free {
            return None;
        }
        time += gap / closing;
        if time > limit {
            return None;
        }
        near = whole.nearest(a + velocity * time, d);
    }
    let at = pos12.translation.as_dvec3() + velocity * time;
    let found = contact_at(pos12, at, &near, round);
    Some(ShapeCastHit {
        time_of_impact: time as Real,
        witness1: found.point1,
        witness2: found.point2,
        normal1: found.normal1,
        normal2: found.normal2,
        status: if started_within && near.dist < wanted {
            ShapeCastStatus::PenetratingOrWithinTargetDist
        } else {
            ShapeCastStatus::Converged
        },
        subshape1: 0,
        subshape2: 0,
    })
}
