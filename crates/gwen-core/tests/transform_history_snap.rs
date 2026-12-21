//! `transform_history_snap` / `transform3d_history_snap`: both history buffers take the current
//! world pose of one node now, teleport bit set, so a render before the next commit cannot
//! interpolate from a pose the node had before (a pooled entity's previous life).

use gwen_core::engine::EngineCore;
use gwen_core::CoreError;

type Done = Result<(), CoreError>;

const SLOT_2D: usize = 32;
const FLAGS_2D: usize = 20;
const SLOT_3D: usize = 48;
const FLAGS_3D: usize = 40;
const FLAG_HAS_TRANSFORM: u32 = 0b001;
const FLAG_TELEPORT: u32 = 0b100;

/// `[x, flags]` of slot `index` in the history buffer at `base`.
fn slot(base: usize, index: u32, stride: usize, flags_at: usize) -> (f32, u32) {
    assert_ne!(base, 0, "history buffer is allocated");
    let offset = index as usize * stride;
    let mut x = [0u8; 4];
    let mut flags = [0u8; 4];
    // SAFETY: `base` starts a live history buffer of `max_entities * stride` bytes and every
    // caller passes an index below `max_entities`.
    unsafe {
        std::ptr::copy_nonoverlapping((base + offset) as *const u8, x.as_mut_ptr(), 4);
        std::ptr::copy_nonoverlapping(
            (base + offset + flags_at) as *const u8,
            flags.as_mut_ptr(),
            4,
        );
    }
    (f32::from_le_bytes(x), u32::from_le_bytes(flags))
}

/// The snap result as a number, so a test compares it with `assert_eq!`.
fn flag(done: bool) -> u8 {
    u8::from(done)
}

fn both_2d(core: &EngineCore, index: u32) -> [(f32, u32); 2] {
    [0, 1].map(|b| slot(core.transform_history_ptr(b), index, SLOT_2D, FLAGS_2D))
}

fn both_3d(core: &EngineCore, index: u32) -> [(f32, u32); 2] {
    [0, 1].map(|b| slot(core.transform3d_history_ptr(b), index, SLOT_3D, FLAGS_3D))
}

#[test]
fn snap_2d_writes_the_new_pose_into_both_buffers_with_the_teleport_bit() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, 7.0, 0.0, 0.0, 1.0, 1.0)?;
    core.update_transforms();
    core.transform_history_commit()?;
    core.transform_history_commit()?;
    // The next life starts elsewhere, before any commit.
    core.set_entity_local_position(index, 50.0, 0.0);
    assert_eq!(flag(core.transform_history_snap(index)), 1);
    let snapped = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;
    assert_eq!(both_2d(&core, index), [(50.0, snapped), (50.0, snapped)]);
    // The next commit still marks the teleport, then the mark clears.
    let written = core.transform_history_commit()?;
    assert_eq!(
        slot(
            core.transform_history_ptr(written),
            index,
            SLOT_2D,
            FLAGS_2D
        ),
        (50.0, snapped)
    );
    let next = core.transform_history_commit()?;
    assert_eq!(
        slot(core.transform_history_ptr(next), index, SLOT_2D, FLAGS_2D),
        (50.0, FLAG_HAS_TRANSFORM)
    );
    Ok(())
}

#[test]
fn snap_2d_of_a_child_uses_the_parent_world_pose() -> Done {
    let mut core = EngineCore::new(4)?;
    let parent = core.create_entity()?;
    let child = core.create_entity()?.index();
    core.add_entity_transform(parent.index(), 100.0, 0.0, 0.0, 1.0, 1.0)?;
    core.add_entity_transform(child, 0.0, 0.0, 0.0, 1.0, 1.0)?;
    core.set_entity_parent(child, parent.index(), false)?;
    core.update_transforms();
    core.transform_history_commit()?;
    core.set_entity_local_position(child, 5.0, 0.0);
    assert_eq!(flag(core.transform_history_snap(child)), 1);
    assert_eq!(both_2d(&core, child)[0].0, 105.0);
    Ok(())
}

#[test]
fn snap_2d_refuses_before_the_first_commit_without_a_node_and_for_a_dead_entity() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, 1.0, 0.0, 0.0, 1.0, 1.0)?;
    let bare = core.create_entity()?.index();
    assert_eq!(
        flag(core.transform_history_snap(index)),
        0,
        "no buffer before the first commit"
    );
    let dead = core.create_entity()?;
    core.add_entity_transform(dead.index(), 3.0, 0.0, 0.0, 1.0, 1.0)?;
    core.update_transforms();
    core.transform_history_commit()?;
    core.transform_history_commit()?;
    assert_eq!(
        core.delete_entity(dead.index(), dead.generation()),
        Ok(true)
    );
    let before = [
        both_2d(&core, index),
        both_2d(&core, bare),
        both_2d(&core, dead.index()),
    ];
    core.set_entity_local_position(index, 9.0, 0.0);
    assert_eq!(flag(core.transform_history_snap(bare)), 0, "no node");
    assert_eq!(
        flag(core.transform_history_snap(dead.index())),
        0,
        "dead entity"
    );
    assert_eq!(
        flag(core.transform_history_snap(3)),
        0,
        "slot past the live entities"
    );
    let after = [
        both_2d(&core, index),
        both_2d(&core, bare),
        both_2d(&core, dead.index()),
    ];
    assert_eq!(before, after, "a refusal writes nothing");
    Ok(())
}

#[test]
fn snap_3d_writes_the_new_pose_into_both_buffers_with_the_teleport_bit() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = core.create_entity()?.index();
    core.transform3d_add(index, 7.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    core.transform3d_set_position(index, 50.0, 0.0, 0.0);
    assert_eq!(flag(core.transform3d_history_snap(index)), 1);
    let snapped = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;
    assert_eq!(both_3d(&core, index), [(50.0, snapped), (50.0, snapped)]);
    let written = core.transform3d_history_commit()?;
    assert_eq!(
        slot(
            core.transform3d_history_ptr(written),
            index,
            SLOT_3D,
            FLAGS_3D
        ),
        (50.0, snapped)
    );
    let next = core.transform3d_history_commit()?;
    assert_eq!(
        slot(core.transform3d_history_ptr(next), index, SLOT_3D, FLAGS_3D),
        (50.0, FLAG_HAS_TRANSFORM)
    );
    Ok(())
}

#[test]
fn snap_3d_refuses_before_the_first_commit_without_a_node_and_for_a_dead_entity() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = core.create_entity()?.index();
    core.transform3d_add(index, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    let bare = core.create_entity()?.index();
    assert_eq!(
        flag(core.transform3d_history_snap(index)),
        0,
        "no buffer before the first commit"
    );
    let dead = core.create_entity()?;
    core.transform3d_add(
        dead.index(),
        3.0,
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        1.0,
        1.0,
        1.0,
    )?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    assert_eq!(
        core.delete_entity(dead.index(), dead.generation()),
        Ok(true)
    );
    let before = [
        both_3d(&core, index),
        both_3d(&core, bare),
        both_3d(&core, dead.index()),
    ];
    core.transform3d_set_position(index, 9.0, 0.0, 0.0);
    assert_eq!(flag(core.transform3d_history_snap(bare)), 0, "no node");
    assert_eq!(
        flag(core.transform3d_history_snap(dead.index())),
        0,
        "dead entity"
    );
    let after = [
        both_3d(&core, index),
        both_3d(&core, bare),
        both_3d(&core, dead.index()),
    ];
    assert_eq!(before, after, "a refusal writes nothing");
    Ok(())
}
