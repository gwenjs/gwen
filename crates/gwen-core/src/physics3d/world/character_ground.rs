//! What is under a character and just ahead of it.

use super::character_comers::move_cast;
use super::*;

/// The most upward contact under a character: unit normal out of the ground, world point on the
/// character, the ground collider, its body (`None` for a collider of the world) and distance.
pub(super) struct Ground {
    pub(super) collider: ColliderHandle,
    pub(super) normal: Vector,
    pub(super) point: Vector,
    pub(super) body: Option<RigidBodyHandle>,
    dist: f32,
}

/// Looks under `shape` at `pose`, as far as `reach`, at what `queries` lets through.
/// A contact counts as ground with the threshold of Rapier's own `grounded`.
/// A kinematic body that goes down is looked for farther, by what it falls in `dt`: it alone.
/// A `dt` of zero follows no fall.
pub(super) fn ground_under(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    reach: f32,
    dt: f32,
) -> Option<Ground> {
    let near = shape.compute_aabb(pose).loosened(reach);
    let mut aabb = near;
    if dt > 0.0 {
        // No bound on a fall: the whole column under the shape.
        aabb.mins.y = f32::MIN;
    }
    let mut manifolds: Vec<ContactManifold> = Vec::new();
    let mut ground: Option<Ground> = None;
    for (handle, collider) in queries.intersect_aabb_conservative(aabb) {
        let body = collider.parent().and_then(|h| queries.bodies.get(h));
        let fall = body.filter(|b| b.is_kinematic()).map_or(0.0, |b| {
            (-b.velocity_at_point(pose.translation).y * dt).max(0.0)
        });
        let reach = reach + fall;
        // Of the column, only what falls is looked for farther than `near`.
        if fall == 0.0 && dt > 0.0 && !near.intersects(&collider.compute_aabb()) {
            continue;
        }
        manifolds.clear();
        // An unsupported pair of shapes gives no manifold: it is not a ground.
        let _ = DefaultQueryDispatcher.contact_manifolds(
            &pose.inv_mul(collider.position()),
            shape,
            collider.shape(),
            reach,
            &mut manifolds,
            &mut None,
        );
        for manifold in &manifolds {
            // Subtracted from zero, not negated: a flat floor gives `0.0`, never `-0.0`.
            let normal = Vector::ZERO - pose.rotation * manifold.local_n1;
            let touch = manifold.points.iter().filter(|p| p.dist <= reach);
            let Some(touch) = touch.min_by(|a, b| a.dist.total_cmp(&b.dist)) else {
                continue;
            };
            // Two flat grounds differ by a rounding: between them, the nearest one holds.
            let wins = ground.as_ref().map_or(normal.y >= 1.0e-3, |g| {
                let up = normal.y - g.normal.y;
                up > 1.0e-4 || (up > -1.0e-4 && touch.dist < g.dist)
            });
            if wins {
                ground = Some(Ground {
                    collider: handle,
                    normal,
                    point: pose * touch.local_p1,
                    body: collider.parent(),
                    dist: touch.dist,
                });
            }
        }
    }
    ground
}

/// Says whether a step the character can climb is just ahead along `level`: seen from one step
/// higher and past the edge, a walkable face is above its feet.
pub(super) fn step_ahead(
    queries: &QueryPipeline,
    cc: &KinematicCharacterController,
    shape: &dyn Shape,
    pose: &Pose,
    level: Vector,
) -> bool {
    let (Some(autostep), Some(dir)) = (cc.autostep, level.try_normalize()) else {
        return false;
    };
    let skin = length(cc.offset);
    let lift = length(autostep.max_height) + skin;
    let half = shape.compute_local_aabb().half_extents();
    let mut above = *pose;
    above.translation +=
        Vector::Y * lift + dir * (half.x.max(half.z) + skin + length(autostep.min_width));
    let options = ShapeCastOptions {
        target_distance: skin,
        stop_at_penetration: false,
        max_time_of_impact: lift,
        compute_impact_geometry_on_penetration: true,
    };
    let below = queries.cast_shape(&above, -Vector::Y, shape, options);
    below.is_some_and(|(_, hit)| {
        hit.time_of_impact < lift - 0.01 && hit.normal1.y >= cc.max_slope_climb_angle.cos()
    })
}

/// Where `shape` ends from `pose` when it climbs: up by `rise` at most, then along `level`, then
/// back down on what is under it, so it keeps only the height that this move needs. Both first
/// moves are cast: a wall beside a step still stops it. `None` when that is no higher than `pose`,
/// or when a fall would slide the character off what holds it.
pub(super) fn climb_to(
    queries: &QueryPipeline,
    cc: &KinematicCharacterController,
    sweep: (&dyn Shape, f32),
    pose: &Pose,
    rise: f32,
    level: Vector,
) -> Option<Vector> {
    let bare = KinematicCharacterController {
        autostep: None,
        snap_to_ground: None,
        slide: true,
        ..*cc
    };
    let mut end = *pose;
    for leg in [Vector::Y * rise, level] {
        end.translation += move_cast(&bare, queries, sweep, (&end, leg), &mut |_| {});
    }
    let up = end.translation.y - pose.translation.y;
    let options = ShapeCastOptions {
        target_distance: length(cc.offset),
        stop_at_penetration: false,
        max_time_of_impact: up.max(0.0),
        compute_impact_geometry_on_penetration: true,
    };
    let (_, under) = queries.cast_shape(&end, -Vector::Y, sweep.0, options)?;
    end.translation.y -= under.time_of_impact;
    // A face too steep to stand on holds a round shape by its side, which then follows the edge
    // up. Under a flat bottom it holds nothing: a box lifted so would fall back the next frame.
    let bottom = sweep.0.compute_local_aabb().mins.y;
    let held = under.normal1.y >= cc.max_slope_climb_angle.cos()
        || under.witness2.y > bottom + length(cc.offset);
    let moved = end.translation - pose.translation;
    (moved.y > 0.0 && held).then_some(moved)
}

/// The lengths of a controller are all set in metres.
pub(super) fn length(value: CharacterLength) -> f32 {
    let (CharacterLength::Absolute(metres) | CharacterLength::Relative(metres)) = value;
    metres
}
