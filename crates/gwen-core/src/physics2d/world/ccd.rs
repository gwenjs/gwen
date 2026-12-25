//! Continuous collision detection (CCD) of the bodies that say nothing about it.
//!
//! Rapier never sweeps a dynamic body with CCD against another one (`rapier2d-0.36.1`
//! `src/dynamics/ccd/sweeps.rs:44`). So CCD given to every body with no option would let a fast
//! ball pass a wall with no option, even a ball with its own `true`. Such a body has CCD only in
//! a step where it is fast, and gives way to a fast body with its own `true` that it can reach.

use super::*;
use rapier2d::parry::bounding_volume::BoundingVolume;

/// The box `body` can reach in a step of `dt` seconds, or `None` when no point of it moves more
/// than half its thickness. The box grows in every direction: a body can bounce inside the step.
fn fast_reach(body: &RigidBody, colliders: &ColliderSet, gravity: Vector, dt: f32) -> Option<Aabb> {
    // A body with no collider touches nothing: the box of no shape would cover the whole world.
    if !body.is_enabled() || body.is_sleeping() || body.colliders().is_empty() {
        return None;
    }
    let from = body.position();
    let to = body.predict_position_using_velocity_and_forces(dt);
    let fall = gravity * body.gravity_scale() * dt * dt;
    let moved = (to.translation - from.translation).length() + fall.length();
    let turned = body.angvel().abs() * dt;
    if moved + turned == 0.0 {
        return None;
    }
    let (mut thin, mut bounds) = (f32::MAX, Aabb::new_invalid());
    for collider in body.colliders().iter().filter_map(|&at| colliders.get(at)) {
        let local = collider.position_wrt_parent().copied().unwrap_or_default();
        thin = thin.min(collider.shape().ccd_thickness());
        bounds.merge(&collider.shape().compute_aabb(&(from * local)));
    }
    let origin = from.translation;
    let far = (bounds.maxs - origin)
        .abs()
        .max((bounds.mins - origin).abs());
    // The translation, plus the turn of the farthest point.
    let reach = moved + turned * far.length();
    (reach > 0.5 * thin).then(|| bounds.loosened(reach))
}

impl PhysicsWorld {
    /// Sets the CCD value of the bodies created after this call. A value on a body wins over it.
    ///
    /// While it is on, a dynamic body with no option has CCD only in a step where it moves more
    /// than half its thickness, and not in a step where the box it can reach touches the box a
    /// fast body with its own `true` can reach.
    pub fn set_global_ccd_enabled(&mut self, enabled: bool) {
        self.global_ccd_enabled = enabled;
    }

    /// Puts a new body in the set of the rule it belongs to, if any.
    pub(super) fn track_ccd(
        &mut self,
        handle: RigidBodyHandle,
        body_type: BodyType,
        ccd_enabled: Option<bool>,
    ) {
        if body_type != BodyType::Dynamic {
            return;
        }
        match ccd_enabled {
            None if self.global_ccd_enabled => {
                self.default_ccd.insert(handle);
            }
            Some(true) => {
                self.own_ccd.insert(handle);
                // Room for every box now, so a step never grows the buffer.
                self.own_reach.reserve(self.own_ccd.len());
            }
            _ => {}
        }
    }

    /// Takes a removed body out of every set of the rule.
    pub(super) fn forget_ccd(&mut self, handle: RigidBodyHandle) {
        self.default_ccd.remove(&handle);
        self.own_ccd.remove(&handle);
    }

    /// Before a step of `dt` seconds, turns CCD on or off on each body of `default_ccd`.
    ///
    /// The result does not depend on the order of a set: the boxes are all known first.
    pub(super) fn update_default_ccd(&mut self, dt: f32) {
        if self.default_ccd.is_empty() {
            return;
        }
        self.own_reach.clear();
        for &handle in &self.own_ccd {
            let body = self.rigid_body_set.get(handle);
            let reach = body.and_then(|b| fast_reach(b, &self.collider_set, self.gravity, dt));
            self.own_reach.extend(reach);
        }
        for &handle in &self.default_ccd {
            let Some(body) = self.rigid_body_set.get(handle) else {
                continue;
            };
            let reach = fast_reach(body, &self.collider_set, self.gravity, dt);
            let on = reach.is_some_and(|r| !self.own_reach.iter().any(|own| own.intersects(&r)));
            // A write marks the body as modified, so only a change writes.
            if on != body.is_ccd_enabled() {
                if let Some(body) = self.rigid_body_set.get_mut(handle) {
                    body.enable_ccd(on);
                }
            }
        }
    }
}
