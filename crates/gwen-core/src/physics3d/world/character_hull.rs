//! The shape a character is swept with: one collider of its body, where it sits on it.

use rapier3d::math::{Pose, Vector};
use rapier3d::parry::query::{DefaultQueryDispatcher, QueryDispatcher};
use rapier3d::prelude::{
    Aabb, Collider, ColliderHandle, ColliderSet, InteractionGroups, Shape, SharedShape,
};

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

    /// The groups its moves collide with.
    pub(super) fn groups(&self) -> InteractionGroups {
        self.groups
    }

    /// The box around the hull of a body at `root`.
    pub(super) fn bounds(&self, root: &Pose) -> Aabb {
        self.shape.compute_aabb(&(root * self.local))
    }

    /// Says whether the hull of a body at `root` overlaps `other` at `at`. A pair that parry
    /// cannot test does not.
    pub(super) fn overlaps(&self, root: &Pose, (at, other): (&Pose, &dyn Shape)) -> bool {
        let to = (root * self.local).inv_mul(at);
        let found = DefaultQueryDispatcher.intersection_test(&to, self.shape.as_ref(), other);
        found.is_ok_and(|found| found.intersecting)
    }

    /// Says whether a turn about the Y of the body moves no point of the hull: a ball, or a
    /// capsule, on that axis.
    pub(super) fn is_round_about_y(&self) -> bool {
        let on_axis = |point: Vector| {
            let at = self.local * point;
            at.x == 0.0 && at.z == 0.0
        };
        let capsule = self.shape.as_capsule();
        capsule.is_some_and(|c| on_axis(c.segment.a) && on_axis(c.segment.b))
            || (self.shape.as_ball().is_some() && on_axis(Vector::ZERO))
    }
}

/// Says whether the caller turned `collider` off. One that is off with its body is not: Rapier
/// turns it on at the next step.
pub(super) fn turned_off(collider: &Collider) -> bool {
    if collider.is_enabled() {
        return false;
    }
    // Only a collider the caller turned off answers to an enable.
    let mut copy = collider.clone();
    copy.set_enabled(true);
    copy.is_enabled()
}
