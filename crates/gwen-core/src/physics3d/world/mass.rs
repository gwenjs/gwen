//! What a sensor weighs, in one place (#2009). A sensor with its density left out gives its
//! body no mass, no centre and no inertia, unless no other shape of the body weighs.

use super::*;
use rapier3d::dynamics::RigidBodyAdditionalMassProps as Added;

/// In the `user_data` of a collider, above the entity and id: density left out.
pub(super) const LEFT_OUT: u128 = 1 << 64;
/// There too: the `f32` bits of the density the collider has when it counts.
const KEPT_SHIFT: u32 = 96;

/// The collider of `builder` with `ids` as its `user_data`. With [`LEFT_OUT`] in that of
/// `builder`, it keeps the bit, and the density it has when it counts.
pub(super) fn build_with_ids(builder: ColliderBuilder, ids: u128) -> Collider {
    let left_out = builder.user_data & LEFT_OUT != 0;
    let mut collider = builder.user_data(ids).build();
    if left_out {
        let kept = u128::from(collider.density().to_bits()) << KEPT_SHIFT;
        collider.user_data |= LEFT_OUT | kept;
    }
    collider
}

/// The mass a body got of its own, and whether an earlier count gave it a centre.
fn own_mass(rb: &RigidBody) -> (f32, bool) {
    match rb.mass_properties().additional_local_mprops.as_deref() {
        Some(&Added::Mass(mass)) => (mass, false),
        Some(Added::MassProps(props)) => (props.mass(), true),
        None => (0.0, false),
    }
}

/// Gives `collider` `density`, and says whether that changes it.
fn give_density(collider: &mut Collider, density: f32) -> bool {
    let changed = collider.density().to_bits() != density.to_bits();
    collider.set_density(density);
    changed
}

fn kept(collider: &Collider) -> f32 {
    f32::from_bits((collider.user_data >> KEPT_SHIFT) as u32)
}

/// A sensor with its density left out.
fn is_zone(collider: &Collider) -> bool {
    collider.user_data & LEFT_OUT != 0 && collider.is_sensor()
}

impl PhysicsWorld3D {
    /// Counts the mass of `body` again, at once: call it after each change of its colliders or of
    /// its kind. Solids alone, or sensors alone, are left to Rapier unless a density or a centre
    /// changes.
    pub(super) fn recount_mass(&mut self, body: RigidBodyHandle) {
        let Some(rb) = self.rigid_body_set.get_mut(body) else {
            return;
        };
        // Only a dynamic body moves by its mass. The wake counts a disabled one.
        if !rb.is_dynamic() || !rb.is_enabled() {
            return;
        }
        let (total, centred) = own_mass(rb);
        let (mut weighs, mut changed) = (false, false);
        for &handle in rb.colliders() {
            let Some(collider) = self.collider_set.get_mut(handle) else {
                continue;
            };
            if !collider.is_enabled() || is_zone(collider) {
                continue;
            }
            // A sensor that turned solid gets its density back.
            if collider.user_data & LEFT_OUT != 0 {
                changed |= give_density(collider, kept(collider));
            }
            // With a mass of its own, a shape of density 0 still gives the centre.
            let volume = || collider.shared_shape().mass_properties(1.0).mass();
            weighs |= collider.mass() > 0.0 || (total > 0.0 && volume() > 0.0);
        }
        let (mut zones, mut from_colliders) = (false, 0.0);
        for &handle in rb.colliders() {
            let collider = self.collider_set.get_mut(handle);
            let Some(collider) = collider.filter(|collider| collider.is_enabled()) else {
                continue;
            };
            if is_zone(collider) {
                zones = true;
                let density = if weighs { 0.0 } else { kept(collider) };
                changed |= give_density(collider, density);
            }
            from_colliders += collider.mass();
        }
        if !(changed || centred || zones && weighs) {
            return;
        }
        if zones && weighs && total > 0.0 && from_colliders == 0.0 {
            // Rapier would give `total` the centre of every shape, sensors too: give it ours.
            let mut others = MassProperties::default();
            for &handle in rb.colliders() {
                let collider = self.collider_set.get(handle);
                let Some(collider) = collider.filter(|c| c.is_enabled() && !is_zone(c)) else {
                    continue;
                };
                if let Some(pose) = collider.position_wrt_parent() {
                    others += collider
                        .shared_shape()
                        .mass_properties(1.0)
                        .transform_by(pose);
                }
            }
            others.set_mass(total, true);
            rb.set_additional_mass_properties(others, false);
        } else if centred {
            rb.set_additional_mass(total, false);
        }
        rb.recompute_mass_properties_from_colliders(&self.collider_set);
    }

    /// Counts the mass of a woken body, at once. Rapier enables at the next step only the
    /// colliders that went off with their body: enable them now. A body with no collider of a
    /// density left out, and no centre of ours, is left to Rapier.
    pub(super) fn recount_woken_mass(&mut self, body: RigidBodyHandle) {
        let Some(rb) = self.rigid_body_set.get(body) else {
            return;
        };
        let left_out = |&handle: &ColliderHandle| {
            let collider = self.collider_set.get(handle);
            collider.is_some_and(|collider| collider.user_data & LEFT_OUT != 0)
        };
        if !own_mass(rb).1 && !rb.colliders().iter().any(left_out) {
            return;
        }
        for &handle in rb.colliders() {
            let Some(collider) = self.collider_set.get_mut(handle) else {
                continue;
            };
            // Only one the caller disabled answers to an enable: the others follow the body.
            let mut own = collider.clone();
            own.set_enabled(true);
            if !own.is_enabled() {
                collider.set_enabled(false);
                collider.set_enabled(true);
            }
        }
        self.recount_mass(body);
    }
}
