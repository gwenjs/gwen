//! A 2D body takes its start pose at the first step and writes its pose to its node after every
//! step. That step runs before `update_transforms`: poses are folded from local poses, not caches.

use crate::ecs::entity::{EntityId, EntityManager};
use crate::physics2d::world::PhysicsWorld;
use crate::transform::TransformSystem;
use crate::transform_math::{Mat3, Vec2};
use rustc_hash::FxHashMap;

/// The world pose of one body after a step. A fixed body is compared but never written.
pub struct PoseRow {
    pub slot: u32,
    pub x: f32,
    pub y: f32,
    pub rot: f32,
    pub fixed: bool,
    pub depth: u32,
}

type Pose = (f32, f32, f32);
type Bits = [u32; 3];

struct SlotPose {
    pending: bool,
    from_node: bool,
    /// Aimed while pending: the start pose keeps the aim, even one equal to the built pose.
    aimed: bool,
    reported: bool,
    /// The local pose the body left in its node, `None` until the checks are on.
    last: Option<Bits>,
}

#[derive(Default)]
pub struct PoseBook {
    slots: FxHashMap<u32, SlotPose>,
    pending: Vec<u32>,
    conflicts: Vec<u32>,
    pub checks: bool,
}

fn entity_of(entities: &EntityManager, slot: u32) -> EntityId {
    EntityId::from_parts(slot, entities.get_generation(slot).unwrap_or(u32::MAX))
}

fn held(nodes: &TransformSystem, entity: EntityId) -> Option<Bits> {
    let node = nodes.get_transform(entity)?;
    let (at, rot) = (node.position(), node.rotation());
    Some([at.x.to_bits(), at.y.to_bits(), rot.to_bits()])
}

/// World matrix of `start` and its ancestors, from their local poses. Identity for `None`.
fn chain(nodes: &TransformSystem, start: Option<EntityId>) -> Mat3 {
    let mut matrix = Mat3::identity();
    let mut next = start;
    for _ in 0..nodes.count() {
        let Some(node) = next.and_then(|id| nodes.get_transform(id)) else {
            break;
        };
        let local = Mat3::transform(node.position(), node.rotation(), node.scale());
        matrix = local.multiply(matrix);
        next = node.parent();
    }
    matrix
}

/// The pose the node of `entity` has in the world, from its parents. Its own scale never enters.
pub fn world_pose(nodes: &TransformSystem, entity: EntityId) -> Option<Pose> {
    let node = nodes.get_transform(entity)?;
    let (at, rot) = (node.position(), node.rotation());
    let Some(parent) = node.parent() else {
        return Some((at.x, at.y, rot));
    };
    let matrix = chain(nodes, Some(parent));
    let m = matrix.as_array();
    let at = matrix.transform_vec2(at);
    Some((at.x, at.y, rot + m[3].atan2(m[0])))
}

fn depth(nodes: &TransformSystem, entity: EntityId) -> u32 {
    let mut depth = 0;
    let mut next = nodes.get_transform(entity).and_then(|node| node.parent());
    while let Some(parent) = next {
        depth += 1;
        next = nodes.get_transform(parent).and_then(|node| node.parent());
    }
    depth
}

/// Gives `entity` the local pose that puts it at the world `pose`; no parent inverse: unchanged.
/// Known limit: a non-uniform or mirrored PARENT scale is ignored by the rotation write-back
/// (`atan2` of the parent matrix), so the child rotation can come out negated (OQ4).
fn follow(nodes: &mut TransformSystem, entity: EntityId, pose: Pose) {
    let Some(parent) = nodes.get_transform(entity).map(|node| node.parent()) else {
        return;
    };
    let (x, y, rot) = if parent.is_none() {
        pose
    } else {
        let matrix = chain(nodes, parent);
        let Some(inverse) = matrix.inverse() else {
            return;
        };
        let at = inverse.transform_vec2(Vec2::new(pose.0, pose.1));
        let m = matrix.as_array();
        (at.x, at.y, pose.2 - m[3].atan2(m[0]))
    };
    if held(nodes, entity) == Some([x.to_bits(), y.to_bits(), rot.to_bits()]) {
        return;
    }
    if let Some(node) = nodes.get_transform_mut(entity) {
        node.set_position(Vec2::new(x, y));
        node.set_rotation(rot);
    }
    // A root takes the pose so a history commit can interpolate the body.
    nodes.refresh_root(entity);
}

impl PoseBook {
    /// Switches the foreign-write check; a body is compared from the step after the switch.
    pub fn set_checks(&mut self, on: bool) {
        self.checks = on;
        self.slots.values_mut().for_each(|state| state.last = None);
    }

    /// A body was added: its start pose is taken at the next step.
    pub fn mark_pending(&mut self, slot: u32, from_node: bool) {
        let state = SlotPose {
            pending: true,
            from_node,
            aimed: false,
            reported: false,
            last: None,
        };
        self.slots.insert(slot, state);
        self.pending.push(slot);
        // Each live body owns one reserved report, so a step never grows the list.
        self.conflicts.reserve(self.slots.len());
    }

    /// A body was removed: its state and a report still queued for it go with it.
    pub fn forget(&mut self, slot: u32) {
        self.slots.remove(&slot);
        self.conflicts.retain(|reported| *reported != slot);
    }

    /// The body of `slot` was aimed. Only a body still pending its first step reads it.
    pub fn mark_aimed(&mut self, slot: u32) {
        if let Some(state) = self.slots.get_mut(&slot) {
            state.aimed = true;
        }
    }

    /// `Some(from_node)` while the body of `slot` has not taken its start pose.
    pub fn pending_from_node(&self, slot: u32) -> Option<bool> {
        let state = self.slots.get(&slot)?;
        state.pending.then_some(state.from_node)
    }

    /// Drains the slots reported since the last call, each body once in its life.
    pub fn take_conflicts(&mut self) -> Vec<u32> {
        if self.conflicts.is_empty() {
            return Vec::new();
        }
        std::mem::replace(&mut self.conflicts, Vec::with_capacity(self.slots.len()))
    }

    /// Gives every pending body its start pose, parents first: the node pose, or the explicit one.
    pub fn resolve_pending(
        &mut self,
        world: &mut PhysicsWorld,
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) {
        if self.pending.is_empty() {
            return;
        }
        let mut slots = std::mem::take(&mut self.pending);
        slots.sort_unstable_by_key(|slot| depth(nodes, entity_of(entities, *slot)));
        for slot in slots.drain(..) {
            let Some(state) = self.slots.get_mut(&slot) else {
                continue;
            };
            if !std::mem::take(&mut state.pending) {
                continue;
            }
            let entity = entity_of(entities, slot);
            let Some((nx, ny, rot)) = world_pose(nodes, entity) else {
                continue;
            };
            if state.from_node {
                world.start_body_pose(slot, nx, ny, rot, state.aimed);
            } else if let Some((x, y, _)) = world.get_position(slot) {
                world.start_body_pose(slot, x, y, rot, state.aimed);
                follow(nodes, entity, (x, y, rot));
            }
            state.last = self.checks.then(|| held(nodes, entity)).flatten();
        }
        self.pending = slots;
    }

    /// Writes every dynamic and kinematic pose to its node, parents first. With the checks on, a
    /// node that is not what the body left is reported once; a fixed body is only compared.
    pub fn write_back(
        &mut self,
        rows: &mut [PoseRow],
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) {
        for row in rows.iter_mut() {
            row.depth = depth(nodes, entity_of(entities, row.slot));
        }
        rows.sort_unstable_by_key(|row| row.depth);
        for row in rows.iter() {
            let entity = entity_of(entities, row.slot);
            // The pose before the write is only read for the check: no lookup with the checks off.
            let before = if self.checks {
                let Some(before) = held(nodes, entity) else {
                    continue;
                };
                Some(before)
            } else {
                None
            };
            if !row.fixed {
                follow(nodes, entity, (row.x, row.y, row.rot));
            }
            if let Some(before) = before {
                self.track(row.slot, before, held(nodes, entity).unwrap_or(before));
            }
        }
    }

    fn track(&mut self, slot: u32, before: Bits, after: Bits) {
        let Some(state) = self.slots.get_mut(&slot) else {
            return;
        };
        if !state.reported && state.last.is_some_and(|last| last != before) {
            state.reported = true;
            self.conflicts.push(slot);
        }
        state.last = Some(after);
    }

    /// Puts the node of `slot` at the world pose `pose` at once and marks the snap.
    pub fn place(
        &mut self,
        slot: u32,
        mut pose: Pose,
        nodes: &mut TransformSystem,
        entities: &EntityManager,
    ) {
        let entity = entity_of(entities, slot);
        // A pending body takes the rotation of its node at its first step, so the node keeps it.
        if self.pending_from_node(slot).is_some() {
            pose.2 = world_pose(nodes, entity).map_or(pose.2, |p| p.2);
        }
        follow(nodes, entity, pose);
        nodes.mark_pending_snap(entity);
        if let Some(state) = self.slots.get_mut(&slot) {
            // A teleport drops the aim.
            state.aimed = false;
            state.last = self.checks.then(|| held(nodes, entity)).flatten();
        }
    }
}
