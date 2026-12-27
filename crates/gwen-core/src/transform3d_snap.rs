//! Walks of one ancestor chain without a full `update`: the history snap, the folded pose and
//! the local pose that puts a node at a world pose.

#[cfg(feature = "physics3d")]
use super::Transform3D;
use super::{Quat, TransformNode3D, TransformSystem3D, Vec3};
use crate::ecs::entity::EntityId;
use crate::transform::TRANSFORM3D_STRIDE;

impl TransformSystem3D {
    /// Recomputes the ancestors of `entity`, then `entity` and its whole subtree, and hands the
    /// packed pose of every subtree node to `store` with the teleport bit set. The mark stays set
    /// so the next commit keeps the bit. A sibling of `entity` is not recomputed: each recomputed
    /// ancestor records `children_sync_pending`, so the next [`Self::update`] moves it.
    ///
    /// Allocates nothing once `snap_scratch` has grown to the tree depth and width. Returns
    /// `false` when `entity` has no node (nothing is written), or when `store` or the packing
    /// refused a node.
    pub fn snap_subtree(
        &mut self,
        entity: EntityId,
        mut store: impl FnMut(EntityId, &[u8; TRANSFORM3D_STRIDE]) -> bool,
    ) -> bool {
        let limit = self.transforms.len();
        self.snap_scratch.clear();
        let mut cursor = self
            .transforms
            .get(&entity)
            .and_then(TransformNode3D::parent);
        while let Some(id) = cursor.filter(|_| self.snap_scratch.len() < limit) {
            self.snap_scratch.push(id);
            cursor = self.transforms.get(&id).and_then(TransformNode3D::parent);
        }
        // Root first: each ancestor reads the parent recomputed just before it.
        let mut forced = false;
        while let Some(id) = self.snap_scratch.pop() {
            let recomputed = self.recompute_for_snap(id, forced);
            if let Some(node) = self.transforms.get_mut(&id) {
                node.children_sync_pending |= recomputed;
                forced = node.children_sync_pending;
            }
        }
        let mut stored = true;
        let mut visits = limit.max(1);
        self.snap_scratch.push(entity);
        while let Some(id) = self.snap_scratch.pop().filter(|_| visits > 0) {
            visits -= 1;
            self.recompute_for_snap(id, forced);
            forced = true;
            self.mark_pending_snap(id);
            let mut packed = [0u8; TRANSFORM3D_STRIDE];
            stored &= self.pack_history_slot(id, &mut packed) && store(id, &packed);
            if let Some(node) = self.transforms.get(&id) {
                self.snap_scratch.extend_from_slice(node.children());
            }
        }
        stored
    }

    /// World position, rotation and scale of `entity`, composed root first from the local poses:
    /// no world cache is read or written. `None` without a node.
    #[cfg(feature = "physics3d")]
    pub(crate) fn folded_pose(&mut self, entity: EntityId) -> Option<Transform3D> {
        let limit = self.transforms.len();
        self.snap_scratch.clear();
        let mut cursor = Some(entity);
        while let Some(id) = cursor.filter(|_| self.snap_scratch.len() < limit) {
            self.snap_scratch.push(id);
            cursor = self.transforms.get(&id).and_then(TransformNode3D::parent);
        }
        let mut folded: Option<TransformNode3D> = None;
        while let Some(id) = self.snap_scratch.pop() {
            let mut node = TransformNode3D::new(self.transforms.get(&id)?.local);
            if let Some(up) = &folded {
                node.compose(up.world_position, up.world_rotation, up.world_scale, true);
            }
            folded = Some(node);
        }
        folded.map(|node| Transform3D {
            position: node.world_position,
            rotation: node.world_rotation,
            scale: node.world_scale,
        })
    }

    /// Puts a root at the world pose. `false`, with nothing written: `entity` has a parent, see
    /// [`Self::follow_child`].
    #[cfg(feature = "physics3d")]
    pub(crate) fn follow_root(&mut self, entity: EntityId, position: Vec3, turn: Quat) -> bool {
        let Some(node) = self.transforms.get_mut(&entity) else {
            return true;
        };
        if node.parent.is_some() {
            return false;
        }
        // The root takes the pose at once, so a history commit can interpolate it.
        if node.hold(position, turn) && node.update_as_root() {
            node.children_sync_pending = true;
        }
        true
    }

    /// Gives a child the local pose that puts it at the world pose. Its scale stays. A parent
    /// with no finite inverse, as with a scale of 0 on an axis, leaves the local pose as it is.
    /// The parents must hold their pose already.
    #[cfg(feature = "physics3d")]
    pub(crate) fn follow_child(&mut self, entity: EntityId, position: Vec3, turn: Quat) {
        let parent = self
            .transforms
            .get(&entity)
            .and_then(TransformNode3D::parent);
        let Some(up) = parent.and_then(|parent| self.folded_pose(parent)) else {
            return;
        };
        let (scale, at) = (up.scale, up.position);
        let back = Quat::new(
            -up.rotation.x,
            -up.rotation.y,
            -up.rotation.z,
            up.rotation.w,
        );
        let away = back.rotate(Vec3::new(
            position.x - at.x,
            position.y - at.y,
            position.z - at.z,
        ));
        let local = Vec3::new(away.x / scale.x, away.y / scale.y, away.z / scale.z);
        // An infinite scale has a finite inverse, 0: it is refused by itself.
        let parts = [scale.x, scale.y, scale.z, local.x, local.y, local.z];
        if !parts.iter().all(|part| part.is_finite()) {
            return;
        }
        if let Some(node) = self.transforms.get_mut(&entity) {
            node.hold(local, back * turn);
        }
    }

    /// Recomputes the world poses, so a child follows before the next update, then marks
    /// `entity` and its subtree: the next history commit does not interpolate them.
    #[cfg(feature = "physics3d")]
    pub(crate) fn snap_moved(&mut self, entity: EntityId) {
        self.update();
        self.snap_scratch.clear();
        self.snap_scratch.push(entity);
        while let Some(id) = self.snap_scratch.pop() {
            if let Some(node) = self.transforms.get_mut(&id) {
                node.pending_snap = true;
                self.snap_scratch.extend_from_slice(node.children());
            }
        }
    }

    /// Number of ancestors of `entity`.
    #[cfg(feature = "physics3d")]
    pub(crate) fn depth(&self, entity: EntityId) -> u32 {
        let parent = |id: &EntityId| self.transforms.get(id).and_then(TransformNode3D::parent);
        let ancestors = std::iter::successors(parent(&entity), parent);
        ancestors.take(self.transforms.len()).map(|_| 1).sum()
    }

    /// Recomputes the world pose of `id` from its parent as [`Self::update`] would. Returns
    /// `true` when it was recomputed.
    fn recompute_for_snap(&mut self, id: EntityId, parent_changed: bool) -> bool {
        let parent = self.transforms.get(&id).and_then(TransformNode3D::parent);
        let pose = parent
            .and_then(|parent| self.transforms.get(&parent))
            .map_or((Vec3::ZERO, Quat::IDENTITY, Vec3::ONE), |parent| {
                (
                    parent.world_position(),
                    parent.world_rotation(),
                    parent.world_scale(),
                )
            });
        let Some(node) = self.transforms.get_mut(&id) else {
            return false;
        };
        match parent {
            Some(_) => node.compose(pose.0, pose.1, pose.2, parent_changed),
            None => node.update_as_root(),
        }
    }
}

#[cfg(feature = "physics3d")]
impl TransformNode3D {
    /// Writes the local pose unless the node holds it already, the turn compared as the node
    /// stores it: normalised. `true` when it was written, and the node is then dirty.
    fn hold(&mut self, position: Vec3, turn: Quat) -> bool {
        let turn = Quat::normalized_or_identity(turn.x, turn.y, turn.z, turn.w);
        if self.local.position == position && self.local.rotation == turn {
            return false;
        }
        self.local.position = position;
        self.local.rotation = turn;
        self.dirty = true;
        true
    }
}

#[cfg(all(test, feature = "physics3d"))]
mod tests {
    use super::super::Transform3D;
    use super::*;
    use crate::ecs::error::CoreError;

    #[test]
    fn a_still_child_of_a_turned_parent_stays_clean() -> Result<(), CoreError> {
        let mut nodes = TransformSystem3D::new();
        let (parent, child) = (EntityId::from_parts(0, 0), EntityId::from_parts(1, 0));
        let turned = Quat::new(0.1, 0.7, 0.2, 0.6);
        let scale = Vec3::new(2.0, -3.0, 0.5);
        nodes.add_transform(parent, Transform3D::new(Vec3::ONE, turned, scale));
        nodes.add_transform(child, Transform3D::new(Vec3::ZERO, turned, Vec3::ONE));
        nodes.set_parent(child, Some(parent))?;
        let dirty = |nodes: &TransformSystem3D| nodes.get_transform(child).map(|node| node.dirty);

        nodes.follow_child(child, Vec3::new(4.0, 5.0, 6.0), turned);
        assert_eq!(dirty(&nodes), Some(true));
        nodes.update();
        nodes.follow_child(child, Vec3::new(4.0, 5.0, 6.0), turned);
        assert_eq!(dirty(&nodes), Some(false));
        Ok(())
    }
}
