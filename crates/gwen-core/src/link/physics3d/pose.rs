//! The pose of each moving body, written to its node after a step. That step runs before
//! `update_transforms`: parents are folded from local poses, not from the world cache.

use super::generation;
use crate::ecs::entity::{EntityId, EntityManager};
use crate::transform3d::{Quat, TransformSystem3D, Vec3};

/// A body under a parent, waiting for its turn: depth, entity, world pose.
pub(super) type Child = (u32, EntityId, [f32; 7]);

fn split(pose: [f32; 7]) -> (Vec3, Quat) {
    let [x, y, z, qx, qy, qz, qw] = pose;
    (Vec3::new(x, y, z), Quat::new(qx, qy, qz, qw))
}

/// Writes each world pose to its node, parents first: a parent can be a body. A root needs no
/// other node, so it is written at once, and with no child there is no depth walk and no sort.
pub(super) fn write_back(
    poses: &[(u32, [f32; 7])],
    children: &mut Vec<Child>,
    nodes: &mut TransformSystem3D,
    entities: &EntityManager,
) {
    children.clear();
    for &(slot, pose) in poses {
        let entity = EntityId::from_parts(slot, generation(entities, slot));
        let (position, turn) = split(pose);
        if !nodes.follow_root(entity, position, turn) {
            children.push((nodes.depth(entity), entity, pose));
        }
    }
    children.sort_unstable_by_key(|child| child.0);
    for &(_, entity, pose) in children.iter() {
        let (position, turn) = split(pose);
        nodes.follow_child(entity, position, turn);
    }
}
