//! What is under a character and just ahead of it.

use super::character_cast::{bottoms, contact, is_round};
use super::*;

/// The most upward contact under a character: unit normal out of the ground, world point on the
/// character, the ground collider, its body (`None` for a collider of the world) and distance.
pub(super) struct Ground {
    pub(super) collider: ColliderHandle,
    pub(super) normal: Vector,
    pub(super) point: Vector,
    pub(super) body: Option<RigidBodyHandle>,
    pub(super) dist: f32,
    /// The ground is a box, and its contact is exact.
    pub(super) on_box: bool,
}

impl Ground {
    /// Says whether `cc` can walk on it.
    pub(super) fn walkable(&self, cc: &KinematicCharacterController) -> bool {
        self.normal.y >= cc.max_slope_climb_angle.cos()
    }

    /// The height where the ground is touched.
    pub(super) fn height(&self) -> f32 {
        self.point.y - self.normal.y * self.dist
    }

    /// The kinematic body that carries who stands on it, and by how much in `dt`: its motion at the
    /// last step.
    pub(super) fn carrier(
        &self,
        bodies: &RigidBodySet,
        dt: f32,
    ) -> Option<(RigidBodyHandle, Vector)> {
        let platform = self.body?;
        let body = bodies.get(platform)?;
        body.is_kinematic()
            .then(|| (platform, body.velocity_at_point(self.point) * dt))
    }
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
    let round = is_round(shape);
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
        let exact = round && collider.shape().as_cuboid().is_some();
        let mut keep = |normal: Vector, dist: f32, point: Vector| {
            // Two flat grounds differ by a rounding: between them, the nearest one holds.
            let wins = ground.as_ref().map_or(normal.y >= 1.0e-3, |g| {
                let up = normal.y - g.normal.y;
                up > 1.0e-4 || (up > -1.0e-4 && dist < g.dist)
            });
            if wins {
                ground = Some(Ground {
                    collider: handle,
                    normal,
                    point,
                    body: collider.parent(),
                    dist,
                    on_box: exact,
                });
            }
        };
        if exact {
            // The one contact of a round shape and a box is computed exactly.
            if let Ok(Some(found)) = contact(collider, shape, pose, reach) {
                keep(found.normal1, found.dist, found.point2);
            }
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
            keep(normal, touch.dist, pose * touch.local_p1);
        }
    }
    ground
}

/// How far a round `shape` that ends a move at `pose` is to go up, out of a static ground that is no
/// box, no mesh and no heightfield: those are cast exactly. Parry casts the others, and its rays are
/// surer. Over a ground that `cc` can walk, the
/// centre of the round bottom of a part is no nearer than its radius and skin, measured along the
/// face; under `least`, nothing. Nor does that centre go through a ground along `moved`, its way.
pub(super) fn sunk(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    moved: Vector,
    (cc, least): (&KinematicCharacterController, f32),
) -> f32 {
    // From 90 degrees the cosine of the limit is zero or less: no ray that long, no height that high.
    let (skin, walkable) = (length(cc.offset), cc.max_slope_climb_angle.cos().max(0.01));
    let curved = |_, c: &Collider| {
        let ground = c.shape();
        let exact = ground.as_trimesh().is_some() || ground.as_heightfield().is_some();
        ground.as_cuboid().is_none() && !exact
    };
    let mut grounds = QueryPipeline {
        filter: queries.filter.predicate(&curved),
        ..*queries
    };
    grounds.filter.flags |= QueryFilterFlags::ONLY_FIXED;
    let hit = |from: Vector, way: Vector, far: f32| {
        let ray = rapier3d::parry::query::Ray::new(from, way);
        let hit = grounds.cast_ray_and_get_normal(&ray, far, true);
        hit.map(|(_, hit)| hit)
            .filter(|hit| hit.time_of_impact > 0.0)
    };
    bottoms(shape, pose).fold(0.0, |most, (centre, radius)| {
        let rest = radius + skin;
        let under = hit(centre, -Vector::Y, rest / walkable - least);
        let up = under.map_or(0.0, |under| {
            let lean = under.normal.y;
            rest / if lean >= walkable { lean } else { 1.0 } - under.time_of_impact
        });
        let through = hit(centre - moved, moved, 1.0).filter(|hit| hit.normal.y > 1.0e-3);
        let back = through.map_or(0.0, |hit| rest - moved.y * (1.0 - hit.time_of_impact));
        most.max(if up > least { up } else { 0.0 }).max(back)
    })
}

/// How far down `shape` at `pose` goes to stand `skin` over what is under it, `snap` at most. Zero
/// with nothing there.
pub(super) fn drop_to_ground(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    (skin, snap): (f32, f32),
) -> f32 {
    let options = ShapeCastOptions {
        target_distance: skin,
        stop_at_penetration: false,
        max_time_of_impact: snap,
        compute_impact_geometry_on_penetration: true,
    };
    let under = queries.cast_shape(pose, -Vector::Y, shape, options);
    under.map_or(0.0, |(_, hit)| hit.time_of_impact)
}

/// Says whether the body of `handle` is dynamic: it is pushed, not climbed.
pub(super) fn is_loose(queries: &QueryPipeline, handle: ColliderHandle) -> bool {
    let parent = queries.colliders.get(handle).and_then(Collider::parent);
    let body = parent.and_then(|body| queries.bodies.get(body));
    body.is_some_and(RigidBody::is_dynamic)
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
