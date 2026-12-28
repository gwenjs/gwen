//! What a sensor weighs, in one place (#1991). A sensor with its density left out gives its
//! body no mass, no centre and no inertia, unless no other shape of the body weighs.

use super::*;
use rapier2d::dynamics::RigidBodyAdditionalMassProps as Added;

/// In the `user_data` of a collider, above the entity and id: density left out, or 0 with a mass.
const LEFT_OUT: u128 = 1 << 64;
/// There too: the `f32` bits of the density the collider has when it counts.
const KEPT_SHIFT: u32 = 96;

/// The `user_data` bits of a collider with its density left out; `kept` is the density it has
/// when it counts.
pub(super) fn left_out_bits(kept: f32) -> u128 {
    LEFT_OUT | (u128::from(kept.to_bits()) << KEPT_SHIFT)
}

fn kept(collider: &Collider) -> f32 {
    f32::from_bits((collider.user_data >> KEPT_SHIFT) as u32)
}

/// A sensor with its density left out.
fn is_zone(collider: &Collider) -> bool {
    collider.user_data & LEFT_OUT != 0 && collider.is_sensor()
}

impl PhysicsWorld {
    /// Counts the mass of `body` again, at once: call it after each change of its colliders.
    /// A body with no left out density is left to Rapier.
    pub(super) fn recount_mass(&mut self, body: RigidBodyHandle) {
        let Some(rb) = self.rigid_body_set.get_mut(body) else {
            return;
        };
        // Only a dynamic body moves by its mass. The wake counts a disabled one.
        if !rb.is_dynamic() || !rb.is_enabled() {
            return;
        }
        // The mass the body got of its own, and whether an earlier count gave it a centre.
        let (total, centred) = match rb.mass_properties().additional_local_mprops.as_deref() {
            Some(&Added::Mass(mass)) => (mass, false),
            Some(Added::MassProps(props)) => (props.mass(), true),
            None => (0.0, false),
        };
        let (mut left_out, mut weighs) = (false, false);
        for &handle in rb.colliders() {
            let Some(collider) = self.collider_set.get_mut(handle) else {
                continue;
            };
            left_out |= collider.user_data & LEFT_OUT != 0;
            if !collider.is_enabled() || is_zone(collider) {
                continue;
            }
            // A sensor that turned solid gets its density back.
            if collider.user_data & LEFT_OUT != 0 {
                collider.set_density(kept(collider));
            }
            // With a mass of its own, a shape of density 0 still gives the centre.
            let area = || collider.shared_shape().mass_properties(1.0).mass();
            weighs |= collider.mass() > 0.0 || (total > 0.0 && area() > 0.0);
        }
        if !left_out && !centred {
            return;
        }
        let (mut zones, mut from_colliders) = (false, 0.0);
        for &handle in rb.colliders() {
            let collider = self.collider_set.get_mut(handle);
            let Some(collider) = collider.filter(|collider| collider.is_enabled()) else {
                continue;
            };
            if is_zone(collider) {
                zones = true;
                collider.set_density(if weighs { 0.0 } else { kept(collider) });
            }
            from_colliders += collider.mass();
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
}
