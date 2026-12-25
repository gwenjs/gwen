//! The shapes of a build record over points: a convex polygon or a polyline (`body_record`),
//! and the contacts of a polyline at its joints.
//!
//! A polygon is refused, never repaired: a hull would change in silence what was asked.
//! Its tolerance is 1e-6 of its largest coordinate. An `f32` is off by up to 6e-8 of its value,
//! so a point meant to be on an edge stays within that after a few roundings by the caller.

use super::*;
use crate::physics2d::error::{BodyRecordReject as Reject, InvalidColliderReason as Reason};
use rapier2d::math::glamx::DVec2;
use rapier2d::parry::shape::Polyline;

/// The `count` points from word `start`, which are after the `records` words and in the buffer.
pub(super) fn record_points(
    words: &[u32],
    records: usize,
    start: u32,
    count: u32,
) -> Result<Vec<Vector>, Reject> {
    let start = start as usize;
    let range = (count as usize)
        .checked_mul(2)
        .and_then(|length| start.checked_add(length))
        .filter(|_| start >= records)
        .and_then(|end| words.get(start..end))
        .ok_or(Reject::Cut)?;
    let point = |&[x, y]: &[u32; 2]| Vector::new(f32::from_bits(x), f32::from_bits(y));
    Ok(range.as_chunks().0.iter().map(point).collect())
}

/// The convex polygon over `points`, or their polyline. Refuses their number, then a value that
/// is not finite or past `MAX_WORLD_EXTENT`, then a polygon on one line or not convex.
pub(super) fn points_shape(
    polygon: bool,
    mut points: Vec<Vector>,
) -> Result<ColliderBuilder, Reason> {
    // A segment of no length has no normal.
    if !polygon {
        points.dedup();
    }
    if points.len() < if polygon { 3 } else { 2 } {
        return Err(Reason::TooFewPoints);
    }
    if !points.iter().all(|point| point.is_finite()) {
        return Err(Reason::NonFinite);
    }
    let largest = points
        .iter()
        .fold(0.0, |most, point| point.abs().max_element().max(most));
    if largest > MAX_WORLD_EXTENT {
        return Err(Reason::TooLarge);
    }
    if !polygon {
        // Parry takes each segment alone, `replace_joint_contacts` joins them. The two ends of
        // an open line stay: from the side, a body meets a point there. Head-on it stops; off
        // the middle it slides round the tip or rides onto the line.
        return Ok(ColliderBuilder::polyline(points, None));
    }
    let wide: Vec<DVec2> = points.iter().map(|point| point.as_dvec2()).collect();
    let slack = 1.0e-6 * f64::from(largest);
    let first = wide[0];
    let along = wide.iter().fold(DVec2::ZERO, |far, &point| {
        let to = point - first;
        if to.length_squared() > far.length_squared() {
            to
        } else {
            far
        }
    });
    let reach = slack * along.length();
    if wide
        .iter()
        .all(|&p| along.perp_dot(p - first).abs() <= reach)
    {
        return Err(Reason::PointsOnOneLine);
    }

    let corners = corners(&wide, slack);
    let count = corners.len();
    let edge = |at: usize| wide[corners[(at + 1) % count]] - wide[corners[at % count]];
    // Every corner turns the same way, and the edges go round once.
    let way = edge(0).perp_dot(edge(1)).signum();
    let mut rounds = 0;
    for at in 0..count {
        let (from, to) = (edge(at), edge(at + 1));
        if from.perp_dot(to) * way <= 0.0 {
            return Err(Reason::NotConvex);
        }
        rounds += u32::from(from.y < 0.0 && to.y >= 0.0);
    }
    if rounds != 1 {
        return Err(Reason::NotConvex);
    }
    let mut outline: Vec<Vector> = corners.iter().map(|&at| points[at]).collect();
    // Parry takes them counterclockwise.
    if way < 0.0 {
        outline.reverse();
    }
    // Parry finds no normal for an edge of a size near the smallest `f32`.
    let shape = SharedShape::convex_polyline_unmodified(outline);
    shape
        .map(ColliderBuilder::new)
        .ok_or(Reason::PointsOnOneLine)
}

/// The corners of a closed outline. A point goes only when every point between its two
/// neighbors, itself included, is within `slack` of the edge that replaces it: nothing adds up.
fn corners(points: &[DVec2], slack: f64) -> Vec<usize> {
    let mut kept: Vec<usize> = (0..points.len()).collect();
    loop {
        let before = kept.len();
        // Every other one at most: the edges to check at most double in each round.
        let mut at = 0;
        while at < kept.len() && kept.len() > 3 {
            let from = kept[(at + kept.len() - 1) % kept.len()];
            let to = kept[(at + 1) % kept.len()];
            if on_edge(points, from, to, slack) {
                kept.remove(at);
            }
            at += 1;
        }
        if kept.len() == before {
            return kept;
        }
    }
}

/// Whether every point after `from` and before `to`, around the outline, is on that edge.
fn on_edge(points: &[DVec2], from: usize, to: usize, slack: f64) -> bool {
    let start = points[from];
    let edge = points[to] - start;
    let length = edge.length_squared().max(f64::MIN_POSITIVE);
    (1..(to + points.len() - from) % points.len()).all(|step| {
        let point = points[(from + step) % points.len()] - start;
        let part = (point.dot(edge) / length).clamp(0.0, 1.0);
        point.distance_squared(edge * part) <= slack * slack
    })
}

/// Whether segment `to` is reached from segment `from` along a run that never turns back across
/// `up`, over the closing joint of an outline too. No segment of such a run lies over another.
pub(super) fn same_run(line: &Polyline, from: u32, to: u32, up: Vector) -> bool {
    let points = line.vertices();
    let count = points.len() - 1;
    let (from, to) = (from as usize, to as usize);
    let way = |at: usize| (points[at + 1] - points[at]).dot(up.perp());
    let ahead = |at: usize| way(at) * way(from) > 0.0;
    let (low, high) = (from.min(to), from.max(to));
    (low..=high).all(ahead) || points[0] == points[count] && (high..count).chain(0..=low).all(ahead)
}

/// The end of a segment can give a normal across the line, which stops a sliding body. There,
/// the contact takes the face of the segment instead. Returns the line, that face and the normal
/// of Parry it replaced, both out of the line and in its frame.
pub(super) fn replace_joint_contacts(
    context: &mut ContactModificationContext,
) -> Option<(ColliderHandle, Vector, Vector)> {
    let colliders = context.colliders;
    let line_of = |handle| {
        let collider: &Collider = colliders.get(handle)?;
        Some((handle, collider, collider.shape().as_polyline()?))
    };
    let first = line_of(context.collider1);
    let is_first = first.is_some();
    let (handle, collider, line) = first.or_else(|| line_of(context.collider2))?;
    let rigid = context.rigid_mut()?;
    let manifold = rigid.manifold;
    let (segment, out) = if is_first {
        (manifold.subshape1, manifold.local_n1)
    } else {
        (manifold.subshape2, manifold.local_n2)
    };
    let face = joint_face(line, segment as usize, out)?;

    let ends = line.segment(segment);
    let along = ends.b - ends.a;
    let pose = *collider.position();
    rigid.solver_contacts.retain(|contact| {
        let body = if is_first {
            contact.anchor2
        } else {
            contact.anchor1
        };
        let from = pose.inverse_transform_point(body) - ends.a;
        contact.dist = from.dot(face);
        // A point past the segment is the next one's to hold.
        (0.0..=along.length_squared()).contains(&from.dot(along))
    });
    let normal = pose.rotation * face;
    *rigid.normal = if is_first { normal } else { -normal };
    Some((handle, face, out))
}

/// The face of `segment` on the side of `out`, the contact normal out of the line, when it
/// replaces `out`. `None` keeps `out`: it is the face, or the line ends there, turns by 90
/// degrees or more, or has a real corner there with `out` between its two faces.
fn joint_face(line: &Polyline, segment: usize, out: Vector) -> Option<Vector> {
    let points = line.vertices();
    let count = points.len() - 1;
    let way = |at: usize| points[at + 1] - points[at];
    let along = way(segment);
    let toward = |normal: Vector| {
        if normal.dot(out) < 0.0 {
            -normal
        } else {
            normal
        }
    };
    let face = toward(along.perp().normalize_or_zero());
    // Two bodies that only touch can have no normal yet.
    if out == Vector::ZERO || out.distance_squared(face) <= 1.0e-8 {
        return None;
    }

    // The neighbour at the end `out` leans to, and its far point from the joint.
    let closed = points[0] == points[count];
    let (next, joint, far) = if out.dot(along) > 0.0 {
        let next = (segment + 1 < count)
            .then_some(segment + 1)
            .or(closed.then_some(0))?;
        (next, points[segment + 1], points[next + 1])
    } else {
        let next = segment.checked_sub(1).or(closed.then_some(count - 1))?;
        (next, points[segment], points[next])
    };
    let turned = way(next);
    if along.dot(turned) <= 0.0 {
        return None;
    }
    let mut beside = turned.perp().normalize_or_zero();
    if beside.dot(face) < 0.0 {
        beside = -beside;
    }
    let bulges = (far - joint).dot(face) < 0.0;
    let turn = face.perp_dot(beside);
    // Without a turn there is no corner: `f32` rounds the points of a sloped straight line.
    let between = turn.abs() > 1.0e-4
        && face.perp_dot(out) * turn >= 0.0
        && out.perp_dot(beside) * turn >= 0.0;
    (!(bulges && between)).then_some(face)
}
