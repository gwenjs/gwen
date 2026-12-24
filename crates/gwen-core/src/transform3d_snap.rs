//! Walks of one ancestor chain without a full `update`: the history snap and the folded pose.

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

    /// World position and rotation of `entity`, composed root first from the local poses: no
    /// world cache is read or written. `None` without a node.
    #[cfg(feature = "physics3d")]
    pub(crate) fn folded_pose(&mut self, entity: EntityId) -> Option<(Vec3, Quat)> {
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
        folded.map(|node| (node.world_position, node.world_rotation))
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
