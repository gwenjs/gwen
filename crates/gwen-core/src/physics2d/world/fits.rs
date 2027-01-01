//! Whether one collider overlaps a solid where it is now.

use super::*;

/// The deepest overlap that does not count, in metres: a body at rest on a floor is a little in
/// it.
const RESTING: f32 = 0.01;

impl PhysicsWorld {
    /// True when no solid overlaps the first collider `collider_id` of `slot`, at the pose its
    /// body has now. The collider may be off. A sensor, a one-way collider, a collider or a body
    /// that is off, a collider the groups leave out and the other colliders of the same body do
    /// not count. The others are where the last step left them: one added since is not seen.
    pub fn collider_fits(&self, slot: u32, collider_id: u32) -> Result<bool, Physics2DError> {
        let missing = Physics2DError::ColliderNotFound { slot, collider_id };
        let handle = self.find_collider(slot, collider_id)?;
        let own = self.collider_set.get(handle).ok_or(missing)?;
        let body = own.parent().and_then(|body| self.rigid_body_set.get(body));
        let pose = match (body, own.position_wrt_parent()) {
            (Some(body), Some(local)) => *body.position() * *local,
            _ => *own.position(),
        };
        let dispatcher = self.narrow_phase.query_dispatcher();
        let tree = self.query_pipeline(QueryFilter::new()).bvh;
        let area = own.shape().compute_aabb(&pose);
        let blocked = tree.intersect_aabb(&area).any(|leaf| {
            let Some((other, handle)) = self.collider_set.get_unknown_gen(leaf) else {
                return false;
            };
            let holder = other
                .parent()
                .and_then(|body| self.rigid_body_set.get(body));
            if other.parent() == own.parent()
                || other.is_sensor()
                || !other.is_enabled()
                || !holder.is_none_or(RigidBody::is_enabled)
                || !own.collision_groups().test(other.collision_groups())
                || self.one_way_colliders.contains(&handle)
            {
                return false;
            }
            let between = pose.inv_mul(other.position());
            let contact = dispatcher.contact(&between, own.shape(), other.shape(), 0.0);
            matches!(contact, Ok(Some(found)) if found.dist < -RESTING * self.length_unit)
        });
        Ok(!blocked)
    }
}
