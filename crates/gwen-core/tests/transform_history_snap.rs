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

/// `[x, y, rotation, scale_x, scale_y]` of slot `index` in the 2D history buffer at `base`.
fn pose_2d(base: usize, index: u32) -> [f32; 5] {
    assert_ne!(base, 0, "history buffer is allocated");
    let offset = index as usize * SLOT_2D;
    let mut out = [0.0f32; 5];
    for (n, value) in out.iter_mut().enumerate() {
        let mut bytes = [0u8; 4];
        // SAFETY: `base` starts a live history buffer of `max_entities * SLOT_2D` bytes and every
        // caller passes an index below `max_entities`; the five floats lie inside the slot.
        unsafe {
            std::ptr::copy_nonoverlapping(
                (base + offset + n * 4) as *const u8,
                bytes.as_mut_ptr(),
                4,
            );
        }
        *value = f32::from_le_bytes(bytes);
    }
    out
}

#[test]
fn snap_2d_of_a_moved_root_snaps_its_children_and_grandchildren() -> Done {
    let mut core = EngineCore::new(8)?;
    let root = core.create_entity()?.index();
    let child = core.create_entity()?.index();
    let grandchild = core.create_entity()?.index();
    core.add_entity_transform(root, 100.0, 0.0, 0.0, 1.0, 1.0)?;
    core.add_entity_transform(child, 1.0, 0.0, 0.0, 1.0, 1.0)?;
    core.add_entity_transform(grandchild, 0.0, 0.0, 0.0, 1.0, 1.0)?;
    core.set_entity_parent(child, root, false)?;
    core.set_entity_parent(grandchild, child, false)?;
    core.update_transforms();
    core.transform_history_commit()?;
    core.transform_history_commit()?;
    core.set_entity_local_position(root, 500.0, 0.0);
    assert_eq!(flag(core.transform_history_snap(root)), 1);
    let snapped = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;
    assert_eq!(both_2d(&core, root), [(500.0, snapped), (500.0, snapped)]);
    assert_eq!(both_2d(&core, child), [(501.0, snapped), (501.0, snapped)]);
    assert_eq!(
        both_2d(&core, grandchild),
        [(501.0, snapped), (501.0, snapped)]
    );
    Ok(())
}

#[test]
fn snap_2d_of_a_deep_child_stores_the_pose_the_next_update_computes() -> Done {
    let mut core = EngineCore::new(8)?;
    let ids = [
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
    ];
    let [grand, mid, near, deep, leaf] = ids;
    core.add_entity_transform(grand, 10.0, 0.0, 0.5, 1.0, 1.0)?;
    core.add_entity_transform(mid, 3.0, 0.0, 0.25, 1.5, 1.0)?;
    core.add_entity_transform(near, 2.0, 1.0, 0.1, 1.0, 2.0)?;
    core.add_entity_transform(deep, 1.0, 0.0, 0.3, 1.0, 1.0)?;
    core.add_entity_transform(leaf, 1.0, 1.0, 0.2, 1.0, 1.0)?;
    core.set_entity_parent(mid, grand, false)?;
    core.set_entity_parent(near, mid, false)?;
    core.set_entity_parent(deep, near, false)?;
    core.set_entity_parent(leaf, deep, false)?;
    core.update_transforms();
    core.transform_history_commit()?;
    core.transform_history_commit()?;
    core.set_entity_local_position(grand, 40.0, 7.0);
    core.set_entity_local_rotation(grand, 0.9);
    assert_eq!(flag(core.transform_history_snap(deep)), 1);
    let snapped =
        [deep, leaf].map(|index| [0, 1].map(|b| pose_2d(core.transform_history_ptr(b), index)));
    core.update_transforms();
    let written = core.transform_history_commit()?;
    for (n, index) in [deep, leaf].into_iter().enumerate() {
        let next = pose_2d(core.transform_history_ptr(written), index);
        assert_eq!(snapped[n], [next, next], "entity {index}");
    }
    Ok(())
}

#[test]
fn snap_2d_of_a_child_leaves_its_sibling_to_follow_the_parent_at_the_next_update() -> Done {
    let mut core = EngineCore::new(8)?;
    let parent = core.create_entity()?.index();
    let child = core.create_entity()?.index();
    let sibling = core.create_entity()?.index();
    core.add_entity_transform(parent, 100.0, 0.0, 0.0, 1.0, 1.0)?;
    core.add_entity_transform(child, 0.0, 0.0, 0.0, 1.0, 1.0)?;
    core.add_entity_transform(sibling, 2.0, 0.0, 0.0, 1.0, 1.0)?;
    core.set_entity_parent(child, parent, false)?;
    core.set_entity_parent(sibling, parent, false)?;
    core.update_transforms();
    core.transform_history_commit()?;
    core.transform_history_commit()?;
    core.set_entity_local_position(parent, 500.0, 0.0);
    assert_eq!(flag(core.transform_history_snap(child)), 1);
    assert_eq!(core.get_entity_world_x(child), 500.0);
    assert_eq!(core.get_entity_world_x(sibling), 102.0);
    core.update_transforms();
    assert_eq!(core.get_entity_world_x(sibling), 502.0);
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
    // Zero boundary: an engine with no 2D transform at all still refuses a nodeless entity.
    let mut empty = EngineCore::new(4)?;
    let lone = empty.create_entity()?.index();
    empty.transform_history_commit()?;
    empty.transform_history_commit()?;
    let before = both_2d(&empty, lone);
    assert_eq!(flag(empty.transform_history_snap(lone)), 0, "no 2D node");
    assert_eq!(both_2d(&empty, lone), before, "a refusal writes nothing");
    Ok(())
}

/// The world pose of `index`, as the five floats a factory reads.
fn world_2d(core: &EngineCore, index: u32) -> [f32; 5] {
    [
        core.get_entity_world_x(index),
        core.get_entity_world_y(index),
        core.get_entity_world_rotation(index),
        core.get_entity_world_scale_x(index),
        core.get_entity_world_scale_y(index),
    ]
}

/// `[grand, mid, near, deep, leaf, side]`: a chain of five nodes, and `side`, a second child of
/// `mid`. No history is committed.
fn chain_with_no_commit() -> Result<(EngineCore, [u32; 6]), CoreError> {
    let mut core = EngineCore::new(8)?;
    let ids = [
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
    ];
    let [grand, mid, near, deep, leaf, side] = ids;
    core.add_entity_transform(grand, 10.0, 0.0, 0.5, 1.0, 1.0)?;
    core.add_entity_transform(mid, 3.0, 0.0, 0.25, 1.5, 1.0)?;
    core.add_entity_transform(near, 2.0, 1.0, 0.1, 1.0, 2.0)?;
    core.add_entity_transform(deep, 1.0, 0.0, 0.3, 1.0, 1.0)?;
    core.add_entity_transform(leaf, 1.0, 1.0, 0.2, 1.0, 1.0)?;
    core.add_entity_transform(side, 4.0, 0.0, 0.0, 1.0, 1.0)?;
    core.set_entity_parent(mid, grand, false)?;
    core.set_entity_parent(near, mid, false)?;
    core.set_entity_parent(deep, near, false)?;
    core.set_entity_parent(leaf, deep, false)?;
    core.set_entity_parent(side, mid, false)?;
    Ok((core, ids))
}

#[test]
fn snap_2d_with_no_commit_computes_a_full_update_pose() -> Done {
    let (mut core, ids) = chain_with_no_commit()?;
    let (mut twin, _) = chain_with_no_commit()?;
    let [grand, _, _, deep, _, side] = ids;
    let chain = |core: &EngineCore| [0, 1, 2, 3, 4].map(|n| world_2d(core, ids[n]));

    // Never updated: the snap alone computes the ancestors, the node and its subtree.
    twin.update_transforms();
    assert_eq!(flag(core.transform_history_snap(deep)), 0, "no buffer");
    assert_eq!(chain(&core), chain(&twin));
    core.update_transforms();
    assert_eq!(world_2d(&core, side), world_2d(&twin, side));

    // Updated, then moved at the root: the second child of `mid` follows at the next update.
    let old_side = world_2d(&core, side);
    for engine in [&mut core, &mut twin] {
        engine.set_entity_local_position(grand, 40.0, 7.0);
        engine.set_entity_local_rotation(grand, 0.9);
    }
    twin.update_transforms();
    assert_eq!(flag(core.transform_history_snap(deep)), 0, "no buffer");
    assert_eq!(chain(&core), chain(&twin));
    assert_eq!(world_2d(&core, side), old_side);
    core.update_transforms();
    assert_eq!(world_2d(&core, side), world_2d(&twin, side));
    assert_eq!([0, 1].map(|b| core.transform_history_ptr(b)), [0, 0]);

    // A dead entity and a missing node recompute nothing, so the moved root stays unread.
    let bare = core.create_entity()?.index();
    let dead = core.create_entity()?;
    core.add_entity_transform(dead.index(), 1.0, 0.0, 0.0, 1.0, 1.0)?;
    core.set_entity_parent(dead.index(), deep, false)?;
    core.update_transforms();
    assert_eq!(
        core.delete_entity(dead.index(), dead.generation()),
        Ok(true)
    );
    core.set_entity_local_position(grand, 100.0, 0.0);
    let before = chain(&core);
    assert_eq!(flag(core.transform_history_snap(bare)), 0, "no node");
    assert_eq!(
        flag(core.transform_history_snap(dead.index())),
        0,
        "dead entity"
    );
    assert_eq!(chain(&core), before);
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

/// `[px, py, pz, qx, qy, qz, qw, sx, sy, sz]` and the flags of slot `index` in the 3D history
/// buffer at `base`.
fn pose_3d(base: usize, index: u32) -> ([f32; 10], u32) {
    assert_ne!(base, 0, "history buffer is allocated");
    let offset = index as usize * SLOT_3D;
    let mut out = [0.0f32; 10];
    for (n, value) in out.iter_mut().enumerate() {
        let mut bytes = [0u8; 4];
        // SAFETY: `base` starts a live history buffer of `max_entities * SLOT_3D` bytes and every
        // caller passes an index below `max_entities`; the ten floats lie inside the slot.
        unsafe {
            std::ptr::copy_nonoverlapping(
                (base + offset + n * 4) as *const u8,
                bytes.as_mut_ptr(),
                4,
            );
        }
        *value = f32::from_le_bytes(bytes);
    }
    (out, slot(base, index, SLOT_3D, FLAGS_3D).1)
}

fn poses_3d(core: &EngineCore, index: u32) -> [([f32; 10], u32); 2] {
    [0, 1].map(|b| pose_3d(core.transform3d_history_ptr(b), index))
}

#[test]
fn snap_3d_of_a_child_uses_the_parent_world_pose() -> Done {
    let mut core = EngineCore::new(8)?;
    let parent = core.create_entity()?.index();
    let child = core.create_entity()?.index();
    let grandchild = core.create_entity()?.index();
    // A half turn about z and a scale of 2: every composed float is exact.
    core.transform3d_add(parent, 10.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 2.0, 2.0, 2.0)?;
    core.transform3d_add(child, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_add(grandchild, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_set_parent(child, parent)?;
    core.transform3d_set_parent(grandchild, child)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    core.transform3d_set_position(parent, 100.0, 0.0, 0.0);
    assert_eq!(flag(core.transform3d_history_snap(child)), 1);
    let snapped = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;
    let child_pose = [98.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 2.0, 2.0, 2.0];
    let grandchild_pose = [96.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 2.0, 2.0, 2.0];
    assert_eq!(
        poses_3d(&core, child),
        [(child_pose, snapped), (child_pose, snapped)]
    );
    assert_eq!(
        poses_3d(&core, grandchild),
        [(grandchild_pose, snapped), (grandchild_pose, snapped)]
    );
    Ok(())
}

#[test]
fn snap_3d_of_a_moved_root_snaps_its_children_and_grandchildren() -> Done {
    let mut core = EngineCore::new(8)?;
    let root = core.create_entity()?.index();
    let child = core.create_entity()?.index();
    let grandchild = core.create_entity()?.index();
    core.transform3d_add(root, 100.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_add(child, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_add(grandchild, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_set_parent(child, root)?;
    core.transform3d_set_parent(grandchild, child)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    core.transform3d_set_position(root, 500.0, 0.0, 0.0);
    assert_eq!(flag(core.transform3d_history_snap(root)), 1);
    let snapped = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;
    assert_eq!(both_3d(&core, root), [(500.0, snapped), (500.0, snapped)]);
    assert_eq!(both_3d(&core, child), [(501.0, snapped), (501.0, snapped)]);
    assert_eq!(
        both_3d(&core, grandchild),
        [(501.0, snapped), (501.0, snapped)]
    );
    Ok(())
}

#[test]
fn snap_3d_of_a_deep_child_stores_the_pose_the_next_update_computes() -> Done {
    let mut core = EngineCore::new(8)?;
    let ids = [
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
        core.create_entity()?.index(),
    ];
    let [grand, mid, near, deep, leaf] = ids;
    core.transform3d_add(grand, 10.0, 0.0, 0.5, 0.0, 0.0, 0.6, 0.8, 1.0, 1.0, 1.0)?;
    core.transform3d_add(mid, 3.0, 0.0, 0.25, 0.6, 0.0, 0.0, 0.8, 1.5, 1.0, 1.0)?;
    core.transform3d_add(near, 2.0, 1.0, 0.1, 0.0, 0.6, 0.0, 0.8, 1.0, 2.0, 1.0)?;
    core.transform3d_add(deep, 1.0, 0.0, 0.3, 0.0, 0.0, 0.8, 0.6, 1.0, 1.0, 1.5)?;
    core.transform3d_add(leaf, 1.0, 1.0, 0.2, 0.6, 0.0, 0.0, 0.8, 1.0, 1.0, 1.0)?;
    core.transform3d_set_parent(mid, grand)?;
    core.transform3d_set_parent(near, mid)?;
    core.transform3d_set_parent(deep, near)?;
    core.transform3d_set_parent(leaf, deep)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    core.transform3d_set_position(grand, 40.0, 7.0, 3.0);
    core.transform3d_set_rotation(grand, 0.0, 0.0, 0.28, 0.96);
    assert_eq!(flag(core.transform3d_history_snap(deep)), 1);
    let snapped = [deep, leaf].map(|index| poses_3d(&core, index).map(|(pose, _)| pose));
    core.update_transforms();
    let written = core.transform3d_history_commit()?;
    for (n, index) in [deep, leaf].into_iter().enumerate() {
        let (next, _) = pose_3d(core.transform3d_history_ptr(written), index);
        assert_eq!(snapped[n], [next, next], "entity {index}");
    }
    Ok(())
}

#[test]
fn snap_3d_of_a_child_leaves_its_sibling_to_follow_the_parent_at_the_next_update() -> Done {
    let mut core = EngineCore::new(8)?;
    let parent = core.create_entity()?.index();
    let child = core.create_entity()?.index();
    let sibling = core.create_entity()?.index();
    let grandchild = core.create_entity()?.index();
    core.transform3d_add(parent, 100.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_add(child, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_add(sibling, 2.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_add(grandchild, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.transform3d_set_parent(child, parent)?;
    core.transform3d_set_parent(sibling, parent)?;
    core.transform3d_set_parent(grandchild, child)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    core.transform3d_history_commit()?;
    core.transform3d_set_position(parent, 500.0, 0.0, 0.0);
    assert_eq!(flag(core.transform3d_history_snap(child)), 1);
    // The commit reads the world cache. `transform3d_read_world` would run `update()` here.
    let snapped = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;
    let first = core.transform3d_history_commit()?;
    let at = |core: &EngineCore, buffer: u32, index: u32| {
        slot(
            core.transform3d_history_ptr(buffer),
            index,
            SLOT_3D,
            FLAGS_3D,
        )
    };
    assert_eq!(at(&core, first, sibling).0, 102.0);
    assert_eq!(at(&core, first, child), (500.0, snapped));
    assert_eq!(at(&core, first, grandchild), (501.0, snapped));
    core.update_transforms();
    let second = core.transform3d_history_commit()?;
    assert_eq!(at(&core, second, sibling).0, 502.0);
    Ok(())
}

#[test]
fn snap_3d_before_the_first_commit_answers_for_a_node_and_writes_nothing() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = core.create_entity()?.index();
    core.transform3d_add(index, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    assert_eq!(flag(core.transform3d_history_snap(index)), 1);
    let buffers = [0, 1].map(|b| core.transform3d_history_ptr(b));
    assert_eq!(buffers, [0, 0], "no buffer is written");
    Ok(())
}

#[test]
fn snap_3d_refuses_before_the_first_commit_without_a_node_and_for_a_dead_entity() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = core.create_entity()?.index();
    core.transform3d_add(index, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    let bare = core.create_entity()?.index();
    let gone = core.create_entity()?;
    core.transform3d_add(
        gone.index(),
        2.0,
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
    assert_eq!(
        core.delete_entity(gone.index(), gone.generation()),
        Ok(true)
    );
    let early = [bare, gone.index()].map(|id| flag(core.transform3d_history_snap(id)));
    assert_eq!(early, [0, 0], "refused before the first commit");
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

// ── Publication of the new nodes by `update_transforms` ─────────────────────

const SNAPPED: u32 = FLAG_HAS_TRANSFORM | FLAG_TELEPORT;

/// The `N` bytes of slot `index` in the history buffer at `base`.
fn raw<const N: usize>(base: usize, index: u32) -> [u8; N] {
    assert_ne!(base, 0, "history buffer is allocated");
    let mut out = [0u8; N];
    // SAFETY: `base` starts a live history buffer of `max_entities * N` bytes and every caller
    // passes its slot stride as `N` and an index below `max_entities`.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (base + index as usize * N) as *const u8,
            out.as_mut_ptr(),
            N,
        );
    }
    out
}

fn raw_2d(core: &EngineCore, index: u32) -> [[u8; SLOT_2D]; 2] {
    [0, 1].map(|b| raw(core.transform_history_ptr(b), index))
}

fn raw_3d(core: &EngineCore, index: u32) -> [[u8; SLOT_3D]; 2] {
    [0, 1].map(|b| raw(core.transform3d_history_ptr(b), index))
}

/// Flags of slot `index` in the 2D buffer `written`.
fn flags_2d(core: &EngineCore, written: u32, index: u32) -> u32 {
    let base = core.transform_history_ptr(written);
    slot(base, index, SLOT_2D, FLAGS_2D).1
}

/// Flags of slot `index` in the 3D buffer `written`.
fn flags_3d(core: &EngineCore, written: u32, index: u32) -> u32 {
    let base = core.transform3d_history_ptr(written);
    slot(base, index, SLOT_3D, FLAGS_3D).1
}

/// A new entity with a 2D root at `(x, 0)`.
fn node_2d(core: &mut EngineCore, x: f32) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, x, 0.0, 0.0, 1.0, 1.0)?;
    Ok(index)
}

/// A new entity with a 3D root at `(x, 0, 0)`.
fn node_3d(core: &mut EngineCore, x: f32) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    core.transform3d_add(index, x, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    Ok(index)
}

#[test]
fn update_publishes_a_new_2d_node() -> Done {
    let mut core = EngineCore::new(4)?;
    let old = node_2d(&mut core, 1.0)?;
    core.update_transforms();
    core.transform_history_commit()?;
    let new = core.create_entity()?.index();
    core.add_entity_transform(new, 7.0, 8.0, 0.5, 2.0, 3.0)?;
    core.set_entity_local_position(old, 50.0, 0.0);
    let kept = raw_2d(&core, old);

    core.update_transforms();

    let pose = [7.0, 8.0, 0.5, 2.0, 3.0];
    let published = [0, 1].map(|b| pose_2d(core.transform_history_ptr(b), new));
    assert_eq!(published, [pose, pose]);
    assert_eq!([0, 1].map(|b| flags_2d(&core, b, new)), [SNAPPED, SNAPPED]);
    assert_eq!(raw_2d(&core, old), kept);
    Ok(())
}

#[test]
fn update_publishes_a_new_3d_node() -> Done {
    let mut core = EngineCore::new(4)?;
    let old = node_3d(&mut core, 1.0)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    let new = core.create_entity()?.index();
    core.transform3d_add(new, 7.0, 8.0, 9.0, 0.0, 0.0, 0.0, 1.0, 2.0, 3.0, 4.0)?;
    core.transform3d_set_position(old, 50.0, 0.0, 0.0);
    let kept = raw_3d(&core, old);

    core.update_transforms();

    let pose = [7.0, 8.0, 9.0, 0.0, 0.0, 0.0, 1.0, 2.0, 3.0, 4.0];
    assert_eq!(poses_3d(&core, new), [(pose, SNAPPED), (pose, SNAPPED)]);
    assert_eq!(raw_3d(&core, old), kept);
    Ok(())
}

#[test]
fn update_publishes_only_new_nodes() -> Done {
    // 2D: a new pair, a new child of a moved old parent, an old child under a new parent.
    let mut core = EngineCore::new(8)?;
    let old_parent = node_2d(&mut core, 10.0)?;
    let old_child = node_2d(&mut core, 1.0)?;
    core.update_transforms();
    core.transform_history_commit()?;
    let new_parent = node_2d(&mut core, 100.0)?;
    let new_child = node_2d(&mut core, 5.0)?;
    let under_old = node_2d(&mut core, 2.0)?;
    core.set_entity_parent(new_child, new_parent, false)?;
    core.set_entity_parent(under_old, old_parent, false)?;
    core.set_entity_parent(old_child, new_parent, false)?;
    core.set_entity_local_position(old_parent, 20.0, 0.0);
    let kept = [old_parent, old_child].map(|index| raw_2d(&core, index));
    core.update_transforms();
    for (index, x) in [(new_parent, 100.0), (new_child, 105.0), (under_old, 22.0)] {
        assert_eq!(both_2d(&core, index), [(x, SNAPPED), (x, SNAPPED)]);
    }
    assert_eq!(
        [old_parent, old_child].map(|index| raw_2d(&core, index)),
        kept
    );

    // 3D, the same shape.
    let mut core = EngineCore::new(8)?;
    let old_parent = node_3d(&mut core, 10.0)?;
    let old_child = node_3d(&mut core, 1.0)?;
    core.update_transforms();
    core.transform3d_history_commit()?;
    let new_parent = node_3d(&mut core, 100.0)?;
    let new_child = node_3d(&mut core, 5.0)?;
    let under_old = node_3d(&mut core, 2.0)?;
    core.transform3d_set_parent(new_child, new_parent)?;
    core.transform3d_set_parent(under_old, old_parent)?;
    core.transform3d_set_parent(old_child, new_parent)?;
    core.transform3d_set_position(old_parent, 20.0, 0.0, 0.0);
    let kept = [old_parent, old_child].map(|index| raw_3d(&core, index));
    core.update_transforms();
    for (index, x) in [(new_parent, 100.0), (new_child, 105.0), (under_old, 22.0)] {
        assert_eq!(both_3d(&core, index), [(x, SNAPPED), (x, SNAPPED)]);
    }
    assert_eq!(
        [old_parent, old_child].map(|index| raw_3d(&core, index)),
        kept
    );
    Ok(())
}

#[test]
fn update_publishes_the_last_pose() -> Done {
    // 2D: snapped under its parent by a spawn, then moved. A deleted node stays zero.
    let mut core = EngineCore::new(8)?;
    let parent = node_2d(&mut core, 10.0)?;
    core.update_transforms();
    core.transform_history_commit()?;
    let child = node_2d(&mut core, 1.0)?;
    core.set_entity_parent(child, parent, false)?;
    assert_eq!(flag(core.transform_history_snap(child)), 1);
    core.set_entity_local_position(child, 4.0, 0.0);
    let gone = core.create_entity()?;
    core.add_entity_transform(gone.index(), 3.0, 0.0, 0.0, 1.0, 1.0)?;
    assert_eq!(
        core.delete_entity(gone.index(), gone.generation()),
        Ok(true)
    );
    core.update_transforms();
    assert_eq!(both_2d(&core, child), [(14.0, SNAPPED), (14.0, SNAPPED)]);
    assert_eq!(raw_2d(&core, gone.index()), [[0u8; SLOT_2D]; 2]);

    // 3D.
    core.transform3d_history_commit()?;
    let parent = node_3d(&mut core, 10.0)?;
    let child = node_3d(&mut core, 1.0)?;
    core.transform3d_set_parent(child, parent)?;
    assert_eq!(flag(core.transform3d_history_snap(child)), 1);
    core.transform3d_set_position(child, 4.0, 0.0, 0.0);
    let gone = core.create_entity()?;
    core.transform3d_add(
        gone.index(),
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
    assert_eq!(
        core.delete_entity(gone.index(), gone.generation()),
        Ok(true)
    );
    core.update_transforms();
    assert_eq!(both_3d(&core, child), [(14.0, SNAPPED), (14.0, SNAPPED)]);
    assert_eq!(raw_3d(&core, gone.index()), [[0u8; SLOT_3D]; 2]);

    // Two engines: the update of one publishes nothing in the other.
    let mut a = EngineCore::new(4)?;
    let mut b = EngineCore::new(4)?;
    for engine in [&mut a, &mut b] {
        engine.transform_history_commit()?;
        engine.transform3d_history_commit()?;
    }
    let in_a = node_2d(&mut a, 1.0)?;
    let in_b = node_2d(&mut b, 8.0)?;
    assert_eq!(in_a, in_b);
    a.transform3d_add(in_a, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    b.transform3d_add(in_b, 8.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    a.update_transforms();
    assert_eq!(raw_2d(&b, in_b), [[0u8; SLOT_2D]; 2]);
    assert_eq!(raw_3d(&b, in_b), [[0u8; SLOT_3D]; 2]);
    b.update_transforms();
    assert_eq!(both_2d(&a, in_a), [(1.0, SNAPPED), (1.0, SNAPPED)]);
    assert_eq!(both_2d(&b, in_b), [(8.0, SNAPPED), (8.0, SNAPPED)]);
    assert_eq!(both_3d(&a, in_a), [(1.0, SNAPPED), (1.0, SNAPPED)]);
    assert_eq!(both_3d(&b, in_b), [(8.0, SNAPPED), (8.0, SNAPPED)]);
    Ok(())
}

#[test]
fn a_published_node_is_new_only_once() -> Done {
    // 2D.
    let mut core = EngineCore::new(8)?;
    core.transform_history_commit()?;
    let index = node_2d(&mut core, 1.0)?;
    core.update_transforms();
    assert_eq!(both_2d(&core, index), [(1.0, SNAPPED), (1.0, SNAPPED)]);
    // Moved, then updated again: the published bytes stay.
    let kept = raw_2d(&core, index);
    core.set_entity_local_position(index, 9.0, 0.0);
    core.update_transforms();
    assert_eq!(raw_2d(&core, index), kept);
    // The next commit keeps the teleport bit, the one after drops it.
    let written = core.transform_history_commit()?;
    assert_eq!(flags_2d(&core, written, index), SNAPPED);
    let next = core.transform_history_commit()?;
    assert_eq!(flags_2d(&core, next, index), FLAG_HAS_TRANSFORM);
    // A commit empties the list.
    let early = node_2d(&mut core, 2.0)?;
    core.update_transforms();
    let committed = node_2d(&mut core, 3.0)?;
    core.transform_history_commit()?;
    let kept = [early, committed].map(|index| raw_2d(&core, index));
    core.set_entity_local_position(committed, 30.0, 0.0);
    core.update_transforms();
    assert_eq!([early, committed].map(|index| raw_2d(&core, index)), kept);
    // `add` on an old node republishes nothing.
    let kept = raw_2d(&core, index);
    core.add_entity_transform(index, 40.0, 0.0, 0.0, 1.0, 1.0)?;
    core.update_transforms();
    assert_eq!(raw_2d(&core, index), kept);

    // 3D.
    core.transform3d_history_commit()?;
    let index = node_3d(&mut core, 1.0)?;
    core.update_transforms();
    assert_eq!(both_3d(&core, index), [(1.0, SNAPPED), (1.0, SNAPPED)]);
    let kept = raw_3d(&core, index);
    core.transform3d_set_position(index, 9.0, 0.0, 0.0);
    core.update_transforms();
    assert_eq!(raw_3d(&core, index), kept);
    let written = core.transform3d_history_commit()?;
    assert_eq!(flags_3d(&core, written, index), SNAPPED);
    let next = core.transform3d_history_commit()?;
    assert_eq!(flags_3d(&core, next, index), FLAG_HAS_TRANSFORM);
    let committed = node_3d(&mut core, 3.0)?;
    core.transform3d_history_commit()?;
    let kept = raw_3d(&core, committed);
    core.transform3d_set_position(committed, 30.0, 0.0, 0.0);
    core.update_transforms();
    assert_eq!(raw_3d(&core, committed), kept);
    let kept = raw_3d(&core, index);
    core.transform3d_set_position(index, 40.0, 0.0, 0.0);
    core.transform3d_add(index, 41.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    core.update_transforms();
    assert_eq!(raw_3d(&core, index), kept);
    Ok(())
}
