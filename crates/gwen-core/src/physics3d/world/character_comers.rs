//! The kinematic bodies that come at a character, and the push they give it.

use super::character_cast::contact;
use super::character_ground::length;
use super::*;
use rapier3d::control::CharacterCollision;
use rapier3d::parry::query::{Ray, RayCullingMode};
use rapier3d::parry::shape::TriMesh;

/// In metres. A leg no longer than this is a move of zero to Rapier, which then pushes the
/// character out of what they are in: `check_and_fix_penetrations`, called by `move_shape`
/// (`rapier3d-0.36.1` `src/control/character_controller.rs:316`).
pub(super) const AT_REST: f32 = 1.0e-5;

/// Moves `shape` from `pose` by `leg` and gives `hit` what stops it. It holds the one call of
/// `move_shape`, which is generic over its closure: a second call is one more copy in the WASM.
///
/// Rapier pushes out of one solid after the other, in an order of its own. Where that push would
/// go through a static solid, the character stays. `bodies` are all the bodies of the world:
/// `scene` may see none.
pub(super) fn move_cast(
    cc: &KinematicCharacterController,
    scene: &QueryPipeline,
    bodies: &RigidBodySet,
    (shape, dt): (&dyn Shape, f32),
    (pose, leg): (&Pose, Vector),
    hit: &mut dyn FnMut(CharacterCollision),
) -> Vector {
    let moved = cc.move_shape(dt, scene, shape, pose, leg, hit).translation;
    // A still character that nothing pushes asks nothing of the scene.
    if leg.length() > AT_REST
        || moved == Vector::ZERO
        || !goes_through_a_static(scene, bodies, pose.translation, moved)
    {
        return moved;
    }
    Vector::ZERO
}

/// What takes `shape` at `pose` out of what it is in, by a move of zero.
pub(super) fn way_out(
    cc: &KinematicCharacterController,
    scene: &QueryPipeline,
    bodies: &RigidBodySet,
    sweep: (&dyn Shape, f32),
    pose: &Pose,
) -> Vector {
    move_cast(cc, scene, bodies, sweep, (pose, Vector::ZERO), &mut |_| {})
}

/// Says whether the centre of a character meets a solid of `queries` on the way `moved`. One that
/// starts inside a solid has met it.
fn meets_on_the_way(queries: &QueryPipeline, centre: Vector, moved: Vector) -> bool {
    let path = Ray::new(centre, moved);
    queries.cast_ray(&path, 1.0, true).is_some()
}

/// In metres. A front face this close to a back face is not before it.
const SAME_PLACE: f32 = 1.0e-4;

/// Says whether `mesh` is a volume around `centre`: each way along an axis meets a back before any
/// front. Without the `ORIENTED` flag a mesh holds no point for parry: its faces say it, turned
/// outward. An open mesh is no volume, even where some of its faces show `centre` their backs.
fn closes_around(mesh: &TriMesh, at: &Pose, centre: Vector) -> bool {
    let mut ways = [Vector::X, Vector::Y, Vector::Z]
        .into_iter()
        .flat_map(|axis| [axis, -axis]);
    ways.all(|way| {
        let ray = Ray::new(centre, way);
        let backs = RayCullingMode::IgnoreFrontfaces;
        let back = mesh.cast_ray_with_culling(at, &ray, f32::MAX, backs);
        back.is_some_and(|back| {
            // A box that stands on the floor of its mesh has both at the same place.
            let before = back.time_of_impact - SAME_PLACE;
            let fronts = RayCullingMode::IgnoreBackfaces;
            mesh.cast_ray_with_culling(at, &ray, before, fronts)
                .is_none()
        })
    })
}

/// Says whether `solid` holds the start of `way` and `way` enters it no more: it does not count.
fn only_leaves(solid: &Collider, way: &Ray) -> bool {
    let at = solid.position();
    let Some(mesh) = solid.shape().as_trimesh() else {
        return solid.shape().contains_point(at, way.origin);
    };
    let fronts = RayCullingMode::IgnoreBackfaces;
    closes_around(mesh, at, way.origin)
        && mesh.cast_ray_with_culling(at, way, 1.0, fronts).is_none()
}

/// Says whether `moved` takes `centre` through a static solid of `queries`. The way out of one
/// that `centre` starts inside is free.
fn goes_through_a_static(
    queries: &QueryPipeline,
    bodies: &RigidBodySet,
    centre: Vector,
    moved: Vector,
) -> bool {
    let way = Ray::new(centre, moved);
    let fixed = |_, c: &Collider| {
        let body = c.parent().and_then(|h| bodies.get(h));
        body.is_none_or(RigidBody::is_fixed) && !only_leaves(c, &way)
    };
    let solids = QueryPipeline {
        filter: queries.filter.predicate(&fixed),
        ..*queries
    };
    meets_on_the_way(&solids, centre, moved)
}

/// In m/s and rad/s. Under this, a kinematic body stands still: one that is set to the same place
/// at each step reads a rounding.
const STILL: f32 = 1.0e-3;

/// Rapier reads the speed of a kinematic body from its two poses. With a turn, the rounding of the
/// linear one grows with the distance to the origin and with the step rate: under 6 `EPSILON` per
/// metre and per step, as measured.
const ROUNDING: f32 = 8.0 * f32::EPSILON;

/// In m/s. A speed of `body` under this may be a rounding of its poses, at the step rate `inv_dt`.
fn still_speed(body: &RigidBody, inv_dt: f32) -> f32 {
    // Rapier turns around the centre of mass: the farther of it and the body counts.
    let far = body.translation().abs().max(body.center_of_mass().abs());
    STILL.max(ROUNDING * far.max_element() * inv_dt)
}

/// The most a normal points up or down for a body to push the character from the side. Past it the
/// body is a lift: a push along the level would throw the character from under it.
const SIDE: f32 = 0.7;

/// Says whether kinematic bodies are within `margin` of the character and none of them comes at
/// it. A still one does not. A moving one comes when its speed at the contact point, toward the
/// character, is above the still speed; so does one with a shape that has no contact query.
/// `inv_dt` is the rate of the last step, which read their speeds.
pub(super) fn none_comes(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    margin: f32,
    inv_dt: f32,
) -> bool {
    let area = shape.compute_aabb(pose).loosened(margin);
    let mut near = queries
        .intersect_aabb_conservative(area)
        .filter_map(|(_, collider)| Some((collider, queries.bodies.get(collider.parent()?)?)))
        .filter(|(_, body)| body.is_kinematic());
    let mut found = false;
    near.all(|(collider, body)| {
        found = true;
        let still = still_speed(body, inv_dt);
        if body.linvel().length() <= still && body.angvel().length() <= STILL {
            return true;
        }
        contact(collider, shape, pose, margin).is_ok_and(|contact| {
            // The normal of the body is toward the character.
            contact.is_none_or(|c| body.velocity_at_point(c.point1).dot(c.normal1) <= still)
        })
    }) && found
}

/// Says whether a kinematic body is inside the character and moves in or out of it from the side.
/// The character then climbs no step: its auto-step would climb on the body that crushes it. Only
/// the speed along the normal counts: a body that slides along the character takes no step.
/// `inv_dt` is the rate of the last step.
pub(super) fn crushed_from_the_side(
    queries: &QueryPipeline,
    shape: &dyn Shape,
    pose: &Pose,
    inv_dt: f32,
) -> bool {
    let mut near = queries
        .intersect_aabb_conservative(shape.compute_aabb(pose))
        .filter_map(|(_, collider)| Some((collider, queries.bodies.get(collider.parent()?)?)))
        .filter(|(_, body)| body.is_kinematic());
    near.any(|(collider, body)| {
        let found = contact(collider, shape, pose, 0.0);
        found.ok().flatten().is_some_and(|c| {
            let speed = body.velocity_at_point(c.point1).dot(c.normal1);
            c.dist < 0.0 && c.normal1.y.abs() <= SIDE && speed.abs() > still_speed(body, inv_dt)
        })
    })
}

impl PhysicsWorld3D {
    /// Rapier pushes a character only for a move of zero or after a hit. So each kinematic body
    /// that comes at its side, and would be inside it after its next step, pushes it here.
    /// Adds to `translation` what the character at `position` moves, and to `hits` what stops a
    /// push. Returns each collider that pushes, with its normal toward the character.
    pub(super) fn push_by_comers(
        &self,
        queries: &QueryPipeline,
        cc: &KinematicCharacterController,
        (shape, dt): (&dyn Shape, f32),
        position: &Pose,
        margin: f32,
        (translation, hits): (&mut Vector, &mut Vec<CharacterCollision>),
    ) -> Vec<(ColliderHandle, Vector)> {
        let mut comers = Vec::new();
        let inv_dt = self.integration_params.inv_dt();
        let skin = length(cc.offset);
        let mut at = *position;
        at.translation += *translation;
        let area = shape.compute_aabb(&at).loosened(margin);
        for (handle, collider) in queries.intersect_aabb_conservative(area) {
            let body = collider.parent().and_then(|h| queries.bodies.get(h));
            let Some(body) = body.filter(|body| body.is_kinematic()) else {
                continue;
            };
            let found = contact(collider, shape, &at, margin);
            // An unsupported pair of shapes gives no contact: it does not push.
            let Ok(Some(near)) = found else {
                continue;
            };
            let speed = body.velocity_at_point(near.point1).dot(near.normal1);
            // To the skin of the place the body will have, not flush: that is the gap the casts
            // keep, and a character closer than it can be held by its next cast.
            let push = skin + speed * dt - near.dist;
            if near.normal1.y.abs() > SIDE || speed <= still_speed(body, inv_dt) || push <= skin {
                continue;
            }
            let mut way = near.normal1 * push;
            // Never down: the cast would stop on the floor under the feet, and lose the push. On
            // the level, far enough to go `push` along the normal, and a thousandth of it up.
            if way.y < 1.0e-3 * push {
                let level = Vector::new(way.x, 0.0, way.z);
                way = level * (push * push / level.length_squared()) + Vector::Y * (1.0e-3 * push);
            }
            // Without the body that pushes: a static wall stops the character. Without the
            // bodies: Rapier would take it along with another one.
            let others = |_, c: &Collider| c.parent() != collider.parent();
            let rest = QueryPipeline {
                filter: queries.filter.predicate(&others),
                bodies: &self.no_bodies,
                ..*queries
            };
            let before = hits.len();
            let moved = move_cast(
                cc,
                &rest,
                queries.bodies,
                (shape, dt),
                (&at, way),
                &mut |c| {
                    hits.push(c);
                },
            );
            // The normal of a body that touches the character can be noise, and the cast then
            // slides through a thin wall: a push never takes their centre through a solid.
            if meets_on_the_way(&rest, at.translation, moved) {
                hits.truncate(before);
                continue;
            }
            // Each move is added as it is: a difference of places would round it.
            *translation += moved;
            at.translation += moved;
            comers.push((handle, near.normal1));
        }
        comers
    }
}
