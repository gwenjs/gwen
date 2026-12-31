//! What is under a character and just ahead of it.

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
    // The box of the shape with its turn: the front of the shape is half of it ahead.
    let turned = Pose::from_parts(Vector::ZERO, pose.rotation);
    let half = shape.compute_aabb(&turned).half_extents();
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

/// The lengths of a controller are all set in metres.
pub(super) fn length(value: CharacterLength) -> f32 {
    let (CharacterLength::Absolute(metres) | CharacterLength::Relative(metres)) = value;
    metres
}
