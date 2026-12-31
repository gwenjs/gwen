//! The kinematic bodies that come at a character, and the push they give it.

use super::character_ground::length;
use super::*;
use rapier3d::control::CharacterCollision;
use rapier3d::parry::query::{Contact, Unsupported};

/// Moves `shape` from `pose` by `leg` and gives `hit` what stops it. It holds the one call of
/// `move_shape`, which is generic over its closure: a second call is one more copy in the WASM.
pub(super) fn move_cast(
    cc: &KinematicCharacterController,
    scene: &QueryPipeline,
    (shape, dt): (&dyn Shape, f32),
    (pose, leg): (&Pose, Vector),
    hit: &mut dyn FnMut(CharacterCollision),
) -> Vector {
    cc.move_shape(dt, scene, shape, pose, leg, hit).translation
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

/// In metres. A contact nearer than this can have a normal turned the wrong way.
const TOUCH: f32 = 1.0e-3;

/// The contact of the collider `body` with the character, its normal from the body. When they
/// touch, parry can turn it into the body: it then looks at the centre of the character.
fn contact_of(
    body: &Collider,
    at: &Pose,
    shape: &dyn Shape,
    margin: f32,
) -> Result<Option<Contact>, Unsupported> {
    let mut found =
        rapier3d::parry::query::contact(body.position(), body.shape(), at, shape, margin)?;
    let turned = found.as_mut().filter(|contact| {
        contact.dist.abs() < TOUCH && contact.normal1.dot(at.translation - contact.point1) < 0.0
    });
    if let Some(contact) = turned {
        contact.normal1 = -contact.normal1;
        contact.normal2 = -contact.normal2;
    }
    Ok(found)
}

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
        contact_of(collider, pose, shape, margin).is_ok_and(|contact| {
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
        let found = contact_of(collider, pose, shape, 0.0);
        found.ok().flatten().is_some_and(|c| {
            let speed = body.velocity_at_point(c.point1).dot(c.normal1);
            c.dist < 0.0 && c.normal1.y.abs() <= SIDE && speed.abs() > still_speed(body, inv_dt)
        })
    })
}

/// How far along the way `moved` the centre of a character first meets a solid of `queries`, as a
/// part of it: 0 when it starts inside one.
pub(super) fn met_on_the_way(
    queries: &QueryPipeline,
    centre: Vector,
    moved: Vector,
) -> Option<f32> {
    let path = rapier3d::parry::query::Ray::new(centre, moved);
    queries.cast_ray(&path, 1.0, true).map(|(_, at)| at)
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
            let found = contact_of(collider, &at, shape, margin);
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
            let moved = move_cast(cc, &rest, (shape, dt), (&at, way), &mut |c| hits.push(c));
            // The normal of a body that touches the character can be noise, and the cast then
            // slides through a thin wall: a push never takes their centre through a solid.
            if met_on_the_way(&rest, at.translation, moved).is_some() {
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
