//! The shape a character is swept with: one collider of its body, where it sits on it.

use rapier3d::math::Pose;
use rapier3d::prelude::{Collider, ColliderHandle, ColliderSet, InteractionGroups, SharedShape};

/// What a move takes from a collider of the body.
pub(super) struct Hull {
    pub(super) shape: SharedShape,
    /// Where the shape sits on the body, turn included.
    pub(super) local: Pose,
    /// The id of the collider.
    pub(super) own: u32,
    pub(super) groups: InteractionGroups,
}

impl Hull {
    /// That of the first of `handles` that is solid and that is not turned off.
    pub(super) fn first(colliders: &ColliderSet, handles: &[ColliderHandle]) -> Option<Self> {
        let mut own = handles.iter().filter_map(|&handle| colliders.get(handle));
        let collider = own.find(|c| !c.is_sensor() && !turned_off(c))?;
        let local = collider.position_wrt_parent();
        Some(Self {
            shape: collider.shared_shape().clone(),
            local: local.copied().unwrap_or(Pose::IDENTITY),
            own: collider.user_data as u32,
            groups: collider.collision_groups(),
        })
    }
}

/// Says whether the caller turned `collider` off. One that is off with its body is not: Rapier
/// turns it on at the next step.
fn turned_off(collider: &Collider) -> bool {
    if collider.is_enabled() {
        return false;
    }
    // Only a collider the caller turned off answers to an enable.
    let mut copy = collider.clone();
    copy.set_enabled(true);
    copy.is_enabled()
}
