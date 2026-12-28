//! Changes to one live collider, found by the slot of its body and its id.

use super::*;

/// A sensor keeps every kind of pair. A solid collider keeps the default of Rapier, which drops
/// the pairs where neither body is dynamic.
pub(super) fn active_collision_types(is_sensor: bool) -> ActiveCollisionTypes {
    if is_sensor {
        ActiveCollisionTypes::all()
    } else {
        ActiveCollisionTypes::default()
    }
}

impl PhysicsWorld3D {
    /// Sets the friction and the restitution of collider `collider_id` of `slot`.
    ///
    /// # Errors
    /// [`Physics3DError::InvalidCollider`] for a coefficient that is not finite, checked before
    /// the lookup, then [`Physics3DError::ColliderNotFound`].
    pub fn set_collider_material(
        &mut self,
        slot: u32,
        collider_id: u32,
        friction: f32,
        restitution: f32,
    ) -> Result<(), Physics3DError> {
        check_collider_coefficient(friction)?;
        check_collider_coefficient(restitution)?;
        let collider = self.collider_mut(slot, collider_id)?;
        // The material it has already: a sleeping body is not woken.
        if collider.friction() == friction && collider.restitution() == restitution {
            return Ok(());
        }
        collider.set_friction(friction);
        collider.set_restitution(restitution);
        // Neither setter flags a change, so Rapier would keep the contact made with the old
        // material and leave the bodies asleep. The same shape set again does both.
        let shape = collider.shared_shape().clone();
        collider.set_shape(shape);
        Ok(())
    }

    /// Sets the groups collider `collider_id` of `slot` is in (`membership`) and the groups it
    /// collides with (`filter`).
    ///
    /// # Errors
    /// [`Physics3DError::ColliderNotFound`].
    pub fn set_collider_groups(
        &mut self,
        slot: u32,
        collider_id: u32,
        membership: u32,
        filter: u32,
    ) -> Result<(), Physics3DError> {
        let groups = Self::make_interaction_groups(membership, filter);
        self.collider_mut(slot, collider_id)?
            .set_collision_groups(groups);
        Ok(())
    }

    /// Takes collider `collider_id` of `slot` out of the simulation, or puts it back.
    ///
    /// # Errors
    /// [`Physics3DError::ColliderNotFound`].
    pub fn set_collider_enabled(
        &mut self,
        slot: u32,
        collider_id: u32,
        enabled: bool,
    ) -> Result<(), Physics3DError> {
        let collider = self.collider_mut(slot, collider_id)?;
        collider.set_enabled(enabled);
        // An enabled collider of a body that is off would collide. Rapier marks it off with
        // its body only when the body changes: enable it, then disable it again.
        // `is_enabled` stays `false` when the collider was already off with its body.
        let (on, parent) = (collider.is_enabled(), collider.parent());
        let off = |handle: &RigidBodyHandle| {
            let body = self.rigid_body_set.get(*handle);
            body.is_some_and(|body| !body.is_enabled())
        };
        if let Some(handle) = parent.filter(|handle| on && off(handle)) {
            if let Some(body) = self.rigid_body_set.get_mut(handle) {
                body.set_enabled(true);
                body.set_enabled(false);
            }
        }
        if let Some(handle) = parent {
            self.recount_mass(handle);
        }
        Ok(())
    }

    /// Makes collider `collider_id` of `slot` a sensor, or solid again. The sensor state of the
    /// collider is kept: the end of an overlap lowers it at the next step.
    ///
    /// # Errors
    /// [`Physics3DError::ColliderNotFound`].
    pub fn set_collider_sensor(
        &mut self,
        slot: u32,
        collider_id: u32,
        is_sensor: bool,
    ) -> Result<(), Physics3DError> {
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

    /// Makes collider `collider_id` of `slot` hold only on its upper side, the side against
    /// gravity, when `one_way` is given and is not `0`. A new collider under the same pair starts solid.
    ///
    /// # Errors
    /// [`Physics3DError::ColliderNotFound`].
    pub(crate) fn set_one_way(
        &mut self,
        slot: u32,
        collider_id: u32,
        one_way: Option<u32>,
    ) -> Result<(), Physics3DError> {
        if one_way.unwrap_or(0) != 0 {
            let hooks = ActiveHooks::MODIFY_SOLVER_CONTACTS;
            self.collider_mut(slot, collider_id)?
                .set_active_hooks(hooks);
        }
        Ok(())
    }

    /// # Errors
    /// [`Physics3DError::ColliderNotFound`] when no collider is registered under the pair.
    pub(super) fn collider_mut(
        &mut self,
        slot: u32,
        collider_id: u32,
    ) -> Result<&mut Collider, Physics3DError> {
        self.collider_handles
            .get(&(slot, collider_id))
            .and_then(|&handle| self.collider_set.get_mut(handle))
            .ok_or(Physics3DError::ColliderNotFound { slot, collider_id })
    }
}
