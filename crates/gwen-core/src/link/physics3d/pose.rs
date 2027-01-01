//! The pose of each moving body, written to its node after a step. That step runs before
//! `update_transforms`: parents are folded from local poses, not from the world cache.

use super::{generation, Physics3DLink};
use crate::ecs::entity::{EntityId, EntityManager};
use crate::physics3d::Physics3DError;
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

impl Physics3DLink {
    /// Puts the body of `slot` at a world position, its rotation and velocities kept, then its
    /// node there too, with no interpolation for that node and its subtree. `false`, with
    /// nothing written: the slot has no body. `drop_face` drops the turn a hero waits for: the
    /// game teleports it, while a build or a reuse only places it.
    pub(crate) fn teleport_body(
        &mut self,
        (slot, drop_face): (u32, bool),
        position: Vec3,
        nodes: &mut TransformSystem3D,
        entities: &EntityManager,
    ) -> Result<bool, Physics3DError> {
        let world = self.world_mut()?;
        let state = world.get_body_state(slot);
        let [_, _, _, qx, qy, qz, qw, vx, vy, vz, ax, ay, az] = state[..] else {
            return Ok(false);
        };
        let Vec3 { x, y, z } = position;
        world.set_body_state(slot, x, y, z, qx, qy, qz, qw, vx, vy, vz, ax, ay, az);
        if drop_face {
            world.forget_face(slot);
        }
        let entity = EntityId::from_parts(slot, generation(entities, slot));
        let turn = Quat::new(qx, qy, qz, qw);
        if !nodes.follow_root(entity, position, turn) {
            nodes.follow_child(entity, position, turn);
        }
        nodes.snap_moved(entity);
        Ok(true)
    }
}
