//! A node whose local scale changed sign on an axis since the last history commit, and its
//! subtree, are committed with the teleport bit: no render draws them between the two sides.
//!
//! Every test holds a flipped node, so a scale that sets no bit is told apart from no flip cut
//! at all. A bit is 1 when the slot just committed holds the teleport flag, else 0.

use gwen_core::engine::EngineCore;
use gwen_core::{CoreError, FLAG_TELEPORT};

type Done = Result<(), CoreError>;

/// The teleport bit of slot `index` in the history buffer at `base`, `stride` bytes a slot.
fn bit(base: usize, index: u32, stride: usize, flags_at: usize) -> u8 {
    assert_ne!(base, 0, "history buffer is allocated");
    let mut flags = [0u8; 4];
    // SAFETY: `base` starts a live history buffer of `max_entities * stride` bytes and every
    // caller passes an index below `max_entities`; the flags lie inside the slot.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (base + index as usize * stride + flags_at) as *const u8,
            flags.as_mut_ptr(),
            4,
        );
    }
    u8::from(u32::from_le_bytes(flags) & FLAG_TELEPORT != 0)
}

/// A 2D node at (1, 0) with scale 1, under `parent` when one is given.
fn node(core: &mut EngineCore, parent: Option<u32>) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, 1.0, 0.0, 0.0, 1.0, 1.0)?;
    if let Some(parent) = parent {
        core.set_entity_parent(index, parent, false)?;
    }
    Ok(index)
}

/// Commits the 2D history: the teleport bit of each of `nodes` in the buffer just written.
fn commit(core: &mut EngineCore, nodes: &[u32]) -> Result<Vec<u8>, CoreError> {
    let written = core.transform_history_commit()?;
    let base = core.transform_history_ptr(written);
    Ok(nodes.iter().map(|&at| bit(base, at, 32, 20)).collect())
}

/// One fixed step: the update, then the commit.
fn step(core: &mut EngineCore, nodes: &[u32]) -> Result<Vec<u8>, CoreError> {
    core.update_transforms();
    commit(core, nodes)
}

/// Two steps, so the bits of the spawn and of the parenting are gone.
fn settle(core: &mut EngineCore) -> Done {
    step(core, &[])?;
    step(core, &[])?;
    Ok(())
}

/// A settled actor with one child.
fn actor_and_child() -> Result<(EngineCore, [u32; 2]), CoreError> {
    let mut core = EngineCore::new(8)?;
    let actor = node(&mut core, None)?;
    let child = node(&mut core, Some(actor))?;
    settle(&mut core)?;
    Ok((core, [actor, child]))
}

/// A 3D node at (1, 0, 0) with scale 1, under `parent` when one is given.
fn node_3d(core: &mut EngineCore, parent: Option<u32>) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    core.transform3d_add(index, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    if let Some(parent) = parent {
        core.transform3d_set_parent(index, parent)?;
    }
    Ok(index)
}

/// Commits the 3D history: the teleport bit of each of `nodes` in the buffer just written.
fn commit_3d(core: &mut EngineCore, nodes: &[u32]) -> Result<Vec<u8>, CoreError> {
    let written = core.transform3d_history_commit()?;
    let base = core.transform3d_history_ptr(written);
    Ok(nodes.iter().map(|&at| bit(base, at, 48, 40)).collect())
}

fn step_3d(core: &mut EngineCore, nodes: &[u32]) -> Result<Vec<u8>, CoreError> {
    core.update_transforms();
    commit_3d(core, nodes)
}

#[test]
fn a_flip_on_x_cuts_one_commit() -> Done {
    let mut core = EngineCore::new(4)?;
    let actor = node(&mut core, None)?;
    settle(&mut core)?;
    core.set_entity_local_scale(actor, -1.0, 1.0);
    let flip = step(&mut core, &[actor])?;
    let next = step(&mut core, &[actor])?;
    assert_eq!([flip, next], [[1], [0]]);
    Ok(())
}

#[test]
fn a_flip_marks_only_the_subtree() -> Done {
    let mut core = EngineCore::new(8)?;
    let parent = node(&mut core, None)?;
    let actor = node(&mut core, Some(parent))?;
    let child = node(&mut core, Some(actor))?;
    let grandchild = node(&mut core, Some(child))?;
    let sibling = node(&mut core, Some(parent))?;
    let all = [parent, actor, child, grandchild, sibling];
    settle(&mut core)?;
    core.set_entity_local_scale(actor, -1.0, 1.0);
    let flip = step(&mut core, &all)?;
    step(&mut core, &[])?;
    // A plain teleport marks no child; the flipped sibling is the control of this step.
    core.mark_entity_teleport(parent);
    core.set_entity_local_scale(sibling, -1.0, 1.0);
    let teleport = step(&mut core, &all)?;

    let mut core_3d = EngineCore::new(8)?;
    let parent = node_3d(&mut core_3d, None)?;
    let actor = node_3d(&mut core_3d, Some(parent))?;
    let child = node_3d(&mut core_3d, Some(actor))?;
    let grandchild = node_3d(&mut core_3d, Some(child))?;
    let sibling = node_3d(&mut core_3d, Some(parent))?;
    let all = [parent, actor, child, grandchild, sibling];
    step_3d(&mut core_3d, &[])?;
    step_3d(&mut core_3d, &[])?;
    core_3d.transform3d_set_scale(actor, -1.0, 1.0, 1.0);
    let flip_3d = step_3d(&mut core_3d, &all)?;
    step_3d(&mut core_3d, &[])?;
    core_3d.transform3d_mark_teleport(parent);
    core_3d.transform3d_set_scale(sibling, -1.0, 1.0, 1.0);
    let teleport_3d = step_3d(&mut core_3d, &all)?;

    let below = vec![0, 1, 1, 1, 0];
    let parent_and_control = vec![1, 0, 0, 0, 1];
    assert_eq!(
        [flip, teleport, flip_3d, teleport_3d],
        [
            below.clone(),
            parent_and_control.clone(),
            below,
            parent_and_control
        ]
    );
    Ok(())
}

#[test]
fn flips_on_y_and_both_axes_cut() -> Done {
    let (mut core, pair) = actor_and_child()?;
    core.set_entity_local_scale(pair[0], 1.0, -1.0);
    let on_y = step(&mut core, &pair)?;

    let (mut core, pair) = actor_and_child()?;
    core.set_entity_local_scale(pair[0], -1.0, -1.0);
    let on_both = step(&mut core, &pair)?;

    // 1, then 0, then -1 between two commits.
    let (mut core, pair) = actor_and_child()?;
    core.set_entity_local_scale(pair[0], 0.0, 1.0);
    core.update_transforms();
    core.set_entity_local_scale(pair[0], -1.0, 1.0);
    let through_zero = step(&mut core, &pair)?;

    // Two updates before the commit: the second one walks clean nodes.
    let (mut core, pair) = actor_and_child()?;
    core.set_entity_local_scale(pair[0], -1.0, 1.0);
    core.update_transforms();
    let two_updates = step(&mut core, &pair)?;

    assert_eq!(
        [on_y, on_both, through_zero, two_updates],
        [[1, 1], [1, 1], [1, 1], [1, 1]]
    );
    Ok(())
}

#[test]
fn a_flip_back_cuts_again() -> Done {
    let (mut core, pair) = actor_and_child()?;
    core.set_entity_local_scale(pair[0], -1.0, 1.0);
    let there = step(&mut core, &pair)?;
    let held = step(&mut core, &pair)?;
    core.set_entity_local_scale(pair[0], 1.0, 1.0);
    let back = step(&mut core, &pair)?;
    let after = step(&mut core, &pair)?;
    assert_eq!([there, held, back, after], [[1, 1], [0, 0], [1, 1], [0, 0]]);
    Ok(())
}

#[test]
fn a_child_that_flips_back_is_cut() -> Done {
    let (mut core, pair) = actor_and_child()?;
    let [actor, child] = pair;
    core.set_entity_local_scale(actor, -1.0, 1.0);
    core.set_entity_local_scale(child, -1.0, 1.0);
    let both = step(&mut core, &pair)?;
    // The world scale of the child did not change, its place jumped to the other side.
    let scale = (
        core.get_entity_world_scale_x(child),
        core.get_entity_world_scale_y(child),
        core.get_entity_world_x(child),
    );
    step(&mut core, &[])?;
    // A child that flips by itself does not cut its parent.
    core.set_entity_local_scale(child, 1.0, 1.0);
    let alone = step(&mut core, &pair)?;
    assert_eq!(
        (both, scale, alone),
        (vec![1, 1], (1.0, 1.0, 0.0), vec![0, 1])
    );
    Ok(())
}

#[test]
fn a_3d_flip_cuts_the_subtree() -> Done {
    let mut core = EngineCore::new(8)?;
    let parent = node_3d(&mut core, None)?;
    let actor = node_3d(&mut core, Some(parent))?;
    let child = node_3d(&mut core, Some(actor))?;
    let sibling = node_3d(&mut core, Some(parent))?;
    let all = [parent, actor, child, sibling];
    // The history starts late: the nodes move for two steps before the first commit.
    core.update_transforms();
    core.update_transforms();
    step_3d(&mut core, &[])?;
    let quiet = step_3d(&mut core, &all)?;

    let mut axes = Vec::new();
    for (x, y, z) in [(-1.0, 1.0, 1.0), (-1.0, -1.0, 1.0), (-1.0, -1.0, -1.0)] {
        core.transform3d_set_scale(actor, x, y, z);
        axes.push(step_3d(&mut core, &all)?);
    }
    // Two updates before the commit.
    core.transform3d_set_scale(actor, 1.0, -1.0, -1.0);
    core.update_transforms();
    let two_updates = step_3d(&mut core, &all)?;

    // The slot of a flipped node is used again: the new node starts with no flip.
    core.delete_entity(child, 0)?;
    let reused = node_3d(&mut core, Some(actor))?;
    step_3d(&mut core, &[])?;
    let fresh = step_3d(&mut core, &[reused])?;
    core.transform3d_set_scale(actor, 1.0, 1.0, -1.0);
    let flipped = step_3d(&mut core, &[reused])?;

    let below = vec![0, 1, 1, 0];
    assert_eq!(
        (reused, quiet, axes, two_updates, fresh, flipped),
        (
            child,
            vec![0, 0, 0, 0],
            vec![below.clone(), below.clone(), below.clone()],
            below,
            vec![0],
            vec![1]
        )
    );
    Ok(())
}

#[test]
fn no_change_of_sign_cuts_nothing() -> Done {
    // [actor, child, control]: the control flips at each step.
    let mut core = EngineCore::new(8)?;
    let actor = node(&mut core, None)?;
    let child = node(&mut core, Some(actor))?;
    let control = node(&mut core, None)?;
    let all = [actor, child, control];
    settle(&mut core)?;
    let mut core_3d = EngineCore::new(8)?;
    let actor_3d = node_3d(&mut core_3d, None)?;
    let child_3d = node_3d(&mut core_3d, Some(actor_3d))?;
    let control_3d = node_3d(&mut core_3d, None)?;
    let all_3d = [actor_3d, child_3d, control_3d];
    step_3d(&mut core_3d, &[])?;
    step_3d(&mut core_3d, &[])?;

    // To 0, from 0, to -0, from -0, to NaN, from NaN.
    let scales = [0.0, -1.0, -0.0, 1.0, f32::NAN, -1.0];
    let mut seen = Vec::new();
    let mut side = 1.0;
    for scale in scales {
        side = -side;
        core.set_entity_local_scale(actor, scale, 1.0);
        core.set_entity_local_scale(control, side, 1.0);
        seen.push(step(&mut core, &all)?);
        core_3d.transform3d_set_scale(actor_3d, scale, 1.0, 1.0);
        core_3d.transform3d_set_scale(control_3d, side, 1.0, 1.0);
        seen.push(step_3d(&mut core_3d, &all_3d)?);
    }
    // A half turn is a rotation, not a flip.
    core.set_entity_local_rotation(actor, std::f32::consts::PI);
    core.set_entity_local_scale(control, -side, 1.0);
    seen.push(step(&mut core, &all)?);
    core_3d.transform3d_set_rotation(actor_3d, 0.0, 0.0, 1.0, 0.0);
    core_3d.transform3d_set_scale(control_3d, -side, 1.0, 1.0);
    seen.push(step_3d(&mut core_3d, &all_3d)?);
    assert_eq!(seen, vec![vec![0, 0, 1]; 14]);

    // A flip and back between two commits, an update after each: no flip is left, in 2D and
    // in 3D. A teleport of the same step stays on its node.
    let mut flip_and_back = Vec::new();
    for teleport in [false, true] {
        let (mut core, pair) = actor_and_child()?;
        let control = node(&mut core, None)?;
        settle(&mut core)?;
        core.set_entity_local_scale(control, -1.0, 1.0);
        core.set_entity_local_scale(pair[0], -1.0, 1.0);
        if teleport {
            core.mark_entity_teleport(pair[0]);
        }
        core.update_transforms();
        core.set_entity_local_scale(pair[0], 1.0, 1.0);
        flip_and_back.push(step(&mut core, &[pair[0], pair[1], control])?);
    }
    for teleport in [false, true] {
        let mut core = EngineCore::new(8)?;
        let actor = node_3d(&mut core, None)?;
        let child = node_3d(&mut core, Some(actor))?;
        let control = node_3d(&mut core, None)?;
        step_3d(&mut core, &[])?;
        step_3d(&mut core, &[])?;
        core.transform3d_set_scale(control, -1.0, 1.0, 1.0);
        core.transform3d_set_scale(actor, -1.0, 1.0, 1.0);
        if teleport {
            core.transform3d_mark_teleport(actor);
        }
        core.update_transforms();
        core.transform3d_set_scale(actor, 1.0, 1.0, 1.0);
        flip_and_back.push(step_3d(&mut core, &[actor, child, control])?);
    }
    let none = vec![0, 0, 1];
    let marked = vec![1, 0, 1];
    assert_eq!(
        flip_and_back,
        vec![none.clone(), marked.clone(), none, marked]
    );
    Ok(())
}
