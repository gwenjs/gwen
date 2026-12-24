//! Changes to one collider, found by the slot of its body and its id.

use super::*;

impl PhysicsWorld {
    /// Sets the groups the first collider `collider_id` of `slot` is in (`membership`) and the
    /// groups it collides with (`filter`). Nothing else of the collider changes.
    pub fn set_collider_groups(
        &mut self,
        slot: u32,
        collider_id: u32,
        membership: u32,
        filter: u32,
    ) -> Result<(), Physics2DError> {
        let handle = self.find_collider(slot, collider_id)?;
        let Some(collider) = self.collider_set.get_mut(handle) else {
            return Err(Physics2DError::ColliderNotFound { slot, collider_id });
        };
        collider.set_collision_groups(InteractionGroups::new(
            Group::from_bits_truncate(membership),
            Group::from_bits_truncate(filter),
            InteractionTestMode::And,
        ));
        Ok(())
    }
}
