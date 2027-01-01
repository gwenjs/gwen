//! Changes to one collider, found by the slot of its body and its id.

use super::*;
use crate::physics2d::error::InvalidColliderReason;

/// A sensor keeps every kind of pair. A solid collider keeps the default of Rapier, which drops
/// the pairs where neither body is dynamic.
pub(super) fn active_collision_types(is_sensor: bool) -> ActiveCollisionTypes {
    if is_sensor {
        ActiveCollisionTypes::all()
    } else {
        ActiveCollisionTypes::default()
    }
}

impl PhysicsWorld {
    /// Sets the groups the first collider `collider_id` of `slot` is in (`membership`) and the
    /// groups it lists (`filter`), one side of a pair is enough. Nothing else of the collider changes.
    pub fn set_collider_groups(
        &mut self,
        slot: u32,
        collider_id: u32,
        membership: u32,
        filter: u32,
    ) -> Result<(), Physics2DError> {
        let collider = self.collider_mut(slot, collider_id)?;
        collider.set_collision_groups(InteractionGroups::new(
            Group::from_bits_truncate(membership),
            Group::from_bits_truncate(filter),
            InteractionTestMode::Or,
        ));
        Ok(())
    }

    /// Sets the friction and the restitution of the first collider `collider_id` of `slot`.
    /// A coefficient that is not finite is refused before the lookup.
    pub fn set_collider_material(
        &mut self,
        slot: u32,
        collider_id: u32,
        friction: f32,
        restitution: f32,
    ) -> Result<(), Physics2DError> {
        if !friction.is_finite() || !restitution.is_finite() {
            let reason = InvalidColliderReason::NonFinite;
            return Err(Physics2DError::InvalidCollider { reason });
        }
        let collider = self.collider_mut(slot, collider_id)?;
        // The material it has already: a sleeping body is not woken.
        if collider.friction() == friction && collider.restitution() == restitution {
            return Ok(());
        }
        collider.set_friction(friction);
        collider.set_restitution(restitution);
        // Neither setter flags a change, so Rapier would keep the contact made with the old
        // material. The same shape set again makes it compute the contact anew.
        let shape = collider.shared_shape().clone();
        collider.set_shape(shape);
        Ok(())
    }

    /// Moves the first collider `collider_id` of `slot` to `(x, y)` from its body, in world
    /// units. An offset that is not finite is refused before the lookup.
    pub fn set_collider_offset(
        &mut self,
        slot: u32,
        collider_id: u32,
        x: f32,
        y: f32,
    ) -> Result<(), Physics2DError> {
        if !x.is_finite() || !y.is_finite() {
            let reason = InvalidColliderReason::NonFinite;
            return Err(Physics2DError::InvalidCollider { reason });
        }
        let collider = self.collider_mut(slot, collider_id)?;
        collider.set_translation_wrt_parent(Vector::new(x, y));
        if let Some(body) = collider.parent() {
            self.recount_mass(body);
        }
        Ok(())
    }

    /// Takes the first collider `collider_id` of `slot` out of the simulation, or puts it back.
    pub fn set_collider_enabled(
        &mut self,
        slot: u32,
        collider_id: u32,
        enabled: bool,
    ) -> Result<(), Physics2DError> {
        let collider = self.collider_mut(slot, collider_id)?;
        collider.set_enabled(enabled);
        let parent = collider.parent();
        // An enabled collider of a body that is off would collide. Rapier marks it off with
        // its body only when the body changes: enable it, then disable it again.
        if let Some(body) = parent.and_then(|handle| self.rigid_body_set.get_mut(handle)) {
            if enabled && !body.is_enabled() {
                body.set_enabled(true);
                body.set_enabled(false);
            }
        }
        if let Some(body) = parent {
            self.recount_mass(body);
        }
        Ok(())
    }

    /// Makes the first collider `collider_id` of `slot` a sensor, or solid again.
    pub fn set_collider_sensor(
        &mut self,
        slot: u32,
        collider_id: u32,
        is_sensor: bool,
    ) -> Result<(), Physics2DError> {
        let collider = self.collider_mut(slot, collider_id)?;
        if collider.is_sensor() == is_sensor {
            return Ok(());
        }
        collider.set_sensor(is_sensor);
        collider.set_active_collision_types(active_collision_types(is_sensor));
        // Rapier reports a pair it refused again only after a change of the groups, not of the
        // sensor state: write other groups, then the groups of the collider.
        let groups = collider.collision_groups();
        let others = InteractionGroups::new(!groups.memberships, groups.filter, groups.test_mode);
        collider.set_collision_groups(others);
        collider.set_collision_groups(groups);
        if let Some(body) = collider.parent() {
            self.recount_mass(body);
        }
        Ok(())
    }

    pub(super) fn collider_mut(
        &mut self,
        slot: u32,
        collider_id: u32,
    ) -> Result<&mut Collider, Physics2DError> {
        let handle = self.find_collider(slot, collider_id)?;
        self.collider_set
            .get_mut(handle)
            .ok_or(Physics2DError::ColliderNotFound { slot, collider_id })
    }
}
