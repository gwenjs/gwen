//! A flip is a cut. A node whose local scale changed sign on an axis since the last history
//! commit, and its whole subtree, are committed with [`super::FLAG_TELEPORT`], so no render
//! draws them between the two sides.
//!
//! Also the 2D parents-first walk, which takes the mark down the tree.

use super::{TransformNode, TransformSystem};
use crate::transform_math::Mat3;

/// Flip state of one node with `N` scale axes. Its own state, apart from the snap mark: each
/// `update` computes it again, so a flip taken back before the commit leaves nothing.
#[derive(Debug, Clone, Copy)]
pub(crate) struct FlipMark<const N: usize> {
    /// Local scale of the pose stored by the last history commit.
    committed: [f32; N],
    /// Local scale the last `update` read, the one of the pose the next commit stores.
    seen: [f32; N],
    cut: bool,
}

impl<const N: usize> FlipMark<N> {
    pub(crate) fn new(scale: [f32; N]) -> Self {
        Self {
            committed: scale,
            seen: scale,
            cut: false,
        }
    }

    /// Reads the local scale of this update. `parent_cut` is the mark of the parent, walked
    /// just before this node.
    pub(crate) fn walk(&mut self, scale: [f32; N], parent_cut: bool) {
        self.seen = scale;
        let mut axes = self.committed.iter().zip(scale);
        self.cut = parent_cut || axes.any(|(&was, now)| opposite(was, now));
    }

    /// True when this node or an ancestor changed sign.
    pub(crate) fn cut(&self) -> bool {
        self.cut
    }

    /// The pose of the last update is stored: the next one is compared with it.
    pub(crate) fn commit(&mut self) {
        self.committed = self.seen;
        self.cut = false;
    }
}

/// True on a change of sign. 0, -0 and NaN have no sign.
fn opposite(was: f32, now: f32) -> bool {
    (was > 0.0 && now < 0.0) || (was < 0.0 && now > 0.0)
}

impl TransformNode {
    fn walk_flip(&mut self, parent_cut: bool) {
        self.flip
            .walk([self.local.scale.x, self.local.scale.y], parent_cut);
    }
}

impl TransformSystem {
    /// Update all transforms.
    ///
    /// A node whose world matrix was recomputed in this pass, or by `refresh_root`
    /// before it, sets `world_changed`.
    /// `update_order` is preorder, so a child reads that flag from the parent
    /// lookup in the same pass. That reaches every depth. Children are not marked dirty.
    /// The flip mark goes down the same way.
    pub fn update(&mut self) {
        if self.order_dirty {
            self.rebuild_update_order();
            self.order_dirty = false;
        }
        let update_order = self.update_order.clone();

        for entity in update_order {
            let parent = self.transforms.get(&entity).and_then(TransformNode::parent);

            if let Some(parent) = parent {
                // Parent world matrix, recompute flag of this pass and flip mark, one lookup.
                let (parent_matrix, parent_changed, parent_cut) = {
                    if let Some(parent_transform) = self.transforms.get(&parent) {
                        (
                            *parent_transform.world_matrix(),
                            parent_transform.world_changed(),
                            parent_transform.flip.cut(),
                        )
                    } else {
                        (Mat3::identity(), false, false)
                    }
                };

                // Update child from parent
                if let Some(transform) = self.transforms.get_mut(&entity) {
                    let recomputed = transform.update_from_parent(&parent_matrix, parent_changed);
                    transform.world_changed = recomputed || transform.children_sync_pending;
                    transform.children_sync_pending = false;
                    transform.walk_flip(parent_cut);
                }
            } else {
                // Update as root
                if let Some(transform) = self.transforms.get_mut(&entity) {
                    let recomputed = transform.update_as_root();
                    transform.world_changed = recomputed || transform.children_sync_pending;
                    transform.children_sync_pending = false;
                    transform.walk_flip(false);
                }
            }
        }
    }
}
