#![cfg(feature = "physics3d")]
//! A physics3d body on a live entity with no 3D node gets a root node at its pose.
//!
//! Native only. `verify-red` runs this target without `--features physics3d`,
//! so the file is empty in that run. World pose is read from the 48-byte history.

use std::cmp::Ordering;

use gwen_core::bindings::Engine;
use gwen_core::physics3d::Physics3DError;
use gwen_core::transform3d::{Quat, Vec3};
use gwen_core::{FLAG_HAS_TRANSFORM, FLAG_TELEPORT};

const SLOT_BYTES: usize = 48;
const FIXED: u8 = 0;
const DYNAMIC: u8 = 1;
const KINEMATIC: u8 = 2;

fn engine_with_world() -> Result<Engine, Physics3DError> {
    let mut engine = Engine::new(8).map_err(Physics3DError::Core)?;
    engine.physics3d_init(0.0, -9.81, 0.0, 8);
    Ok(engine)
}

fn add_body(
    engine: &mut Engine,
    slot: u32,
    x: f32,
    y: f32,
    z: f32,
    kind: u8,
) -> Result<bool, Physics3DError> {
    engine.physics3d_add_body(slot, x, y, z, kind, 1.0, 0.0, 0.0)
}

fn commit(engine: &mut Engine) -> Result<u32, Physics3DError> {
    engine.update_transforms();
    engine
        .transform3d_history_commit()
        .map_err(Physics3DError::Core)
}

fn f32_of(engine: &Engine, buffer: u32, index: u32, offset: usize) -> f32 {
    let base = engine.transform3d_history_ptr(buffer);
    assert_ne!(base, 0, "3D buffer {buffer} is allocated");
    let address = base + index as usize * SLOT_BYTES + offset;
    let mut bytes = [0u8; 4];
    // SAFETY: `base` is the 3D history allocation of this engine, checked non-zero
    // above, and the 4 bytes at `offset` (at most 40) stay inside the 48-byte slot.
    unsafe {
        std::ptr::copy_nonoverlapping(address as *const u8, bytes.as_mut_ptr(), 4);
    }
    f32::from_le_bytes(bytes)
}

fn flags_of(engine: &Engine, buffer: u32, index: u32) -> u32 {
    let base = engine.transform3d_history_ptr(buffer);
    assert_ne!(base, 0, "3D buffer {buffer} is allocated");
    let offset = base + index as usize * SLOT_BYTES + 40;
    let mut bytes = [0u8; 4];
    // SAFETY: `base` is the 3D history allocation of this engine, checked non-zero
    // above, and the flag word at byte 40 stays inside the 48-byte slot of `index`.
    unsafe {
        std::ptr::copy_nonoverlapping(offset as *const u8, bytes.as_mut_ptr(), 4);
    }
    u32::from_le_bytes(bytes)
}

fn zero_slot(engine: &Engine, buffer: u32, index: u32) -> bool {
    let mut same = 0u32;
    for offset in (0..SLOT_BYTES).step_by(4) {
        let word = f32_of(engine, buffer, index, offset).to_bits();
        same += u32::from(word == 0);
    }
    same == (SLOT_BYTES / 4) as u32
}

#[test]
fn a_body_added_without_a_3d_transform_gets_a_root_node_at_its_pose() -> Result<(), Physics3DError>
{
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    add_body(&mut engine, id.index(), 3.0, 4.0, 5.0, DYNAMIC)?;

    let parity = commit(&mut engine)?;
    assert_eq!(f32_of(&engine, parity, id.index(), 0), 3.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 4), 4.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 8), 5.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 12), 0.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 16), 0.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 20), 0.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 24), 1.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 28), 1.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 32), 1.0);
    assert_eq!(f32_of(&engine, parity, id.index(), 36), 1.0);
    Ok(())
}

#[test]
fn fixed_and_kinematic_bodies_get_a_3d_node_too() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let fixed = engine.create_entity().map_err(Physics3DError::Core)?;
    let kinematic = engine.create_entity().map_err(Physics3DError::Core)?;
    add_body(&mut engine, fixed.index(), 5.0, 6.0, 7.0, FIXED)?;
    add_body(&mut engine, kinematic.index(), 8.0, 9.0, 10.0, KINEMATIC)?;

    let parity = commit(&mut engine)?;
    assert_eq!(f32_of(&engine, parity, fixed.index(), 0), 5.0);
    assert_eq!(f32_of(&engine, parity, kinematic.index(), 4), 9.0);
    Ok(())
}

#[test]
fn a_dynamic_body_node_follows_rapier_after_a_step() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    let index = id.index();
    add_body(&mut engine, index, 0.0, 10.0, 0.0, DYNAMIC)?;
    engine.physics3d_step(0.1)?;

    let state = engine.physics3d_get_body_state(index)?;
    assert_eq!(state.len(), 13);
    let parity = commit(&mut engine)?;
    let y = f32_of(&engine, parity, index, 4);
    assert_eq!(y.partial_cmp(&10.0), Some(Ordering::Less));
    assert_eq!(f32_of(&engine, parity, index, 0), state[0]);
    assert_eq!(y, state[1]);
    assert_eq!(f32_of(&engine, parity, index, 8), state[2]);
    Ok(())
}

#[test]
fn a_spinning_dynamic_body_writes_its_quaternion() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    let index = id.index();
    add_body(&mut engine, index, 0.0, 0.0, 0.0, DYNAMIC)?;
    engine.physics3d_set_angular_velocity(index, 0.0, 0.0, 3.0, 0)?;
    engine.physics3d_step(0.1)?;

    let state = engine.physics3d_get_body_state(index)?;
    assert_eq!(state.len(), 13);
    let parity = commit(&mut engine)?;
    let qz = f32_of(&engine, parity, index, 20);
    let qw = f32_of(&engine, parity, index, 24);
    assert_eq!(
        (qz * 10_000.0).round() as i32,
        (state[5] * 10_000.0).round() as i32
    );
    assert_eq!(
        (qw * 10_000.0).round() as i32,
        (state[6] * 10_000.0).round() as i32
    );
    assert_eq!(qz.partial_cmp(&0.0), Some(Ordering::Greater));
    assert_eq!(qz.partial_cmp(&1.0), Some(Ordering::Less));
    Ok(())
}

#[test]
fn a_dynamic_body_stepped_twice_snaps_once_and_then_interpolates() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    let index = id.index();
    add_body(&mut engine, index, 0.0, 10.0, 0.0, DYNAMIC)?;

    let first = commit(&mut engine)?;
    assert_eq!(
        flags_of(&engine, first, index),
        FLAG_HAS_TRANSFORM | FLAG_TELEPORT
    );
    assert_eq!(FLAG_HAS_TRANSFORM | FLAG_TELEPORT, 0b101);
    let y0 = f32_of(&engine, first, index, 4);

    engine.physics3d_step(0.1)?;
    let second = commit(&mut engine)?;
    assert_eq!(flags_of(&engine, second, index), FLAG_HAS_TRANSFORM);
    assert_eq!(FLAG_HAS_TRANSFORM, 0b001);
    let y1 = f32_of(&engine, second, index, 4);
    assert_eq!(y1.partial_cmp(&y0), Some(Ordering::Less));
    Ok(())
}

#[test]
fn an_existing_3d_node_is_left_unchanged_by_a_body() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    let index = id.index();
    engine.transform3d_add(index, 7.0, 7.0, 7.0, 0.0, 0.0, 0.0, 1.0, 2.0, 2.0, 2.0)?;
    add_body(&mut engine, index, 1.0, 2.0, 3.0, DYNAMIC)?;

    let parity = commit(&mut engine)?;
    assert_eq!(f32_of(&engine, parity, index, 0), 7.0);
    assert_eq!(f32_of(&engine, parity, index, 4), 7.0);
    assert_eq!(f32_of(&engine, parity, index, 8), 7.0);
    assert_eq!(f32_of(&engine, parity, index, 28), 2.0);
    Ok(())
}

#[test]
fn a_body_child_keeps_its_parent_and_only_its_local_pose_moves() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let parent = engine.create_entity().map_err(Physics3DError::Core)?;
    let child = engine.create_entity().map_err(Physics3DError::Core)?;
    engine.transform3d_add(
        parent.index(),
        0.0,
        100.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        1.0,
        1.0,
        1.0,
    )?;
    add_body(&mut engine, child.index(), 0.0, 10.0, 0.0, DYNAMIC)?;
    engine
        .transform3d_set_parent(child.index(), parent.index())
        .map_err(Physics3DError::Core)?;
    engine.physics3d_step(0.1)?;

    let state = engine.physics3d_get_body_state(child.index())?;
    assert_eq!(state.len(), 13);
    let parity = commit(&mut engine)?;
    let off = (f32_of(&engine, parity, child.index(), 4) - state[1]).abs();
    assert_eq!(off.partial_cmp(&1e-4), Some(Ordering::Less));
    Ok(())
}

#[test]
fn a_refused_body_creates_no_node() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    let index = id.index();
    assert_eq!(
        add_body(&mut engine, index, 5.0, 5.0, 5.0, 9),
        Err(Physics3DError::InvalidBodyKind { kind: 9 })
    );
    let refused = commit(&mut engine)?;
    assert_eq!(u32::from(zero_slot(&engine, refused, index)), 1);

    add_body(&mut engine, index, 3.0, 4.0, 5.0, DYNAMIC)?;
    assert_eq!(
        add_body(&mut engine, index, 9.0, 9.0, 9.0, DYNAMIC),
        Err(Physics3DError::BodyAlreadyExists { slot: index })
    );
    let kept = commit(&mut engine)?;
    assert_eq!(f32_of(&engine, kept, index, 0), 3.0);
    assert_eq!(f32_of(&engine, kept, index, 4), 4.0);
    assert_eq!(f32_of(&engine, kept, index, 8), 5.0);
    Ok(())
}

#[test]
fn a_body_without_a_world_creates_no_node() -> Result<(), Physics3DError> {
    let mut engine = Engine::new(8).map_err(Physics3DError::Core)?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    assert_eq!(
        add_body(&mut engine, id.index(), 3.0, 4.0, 5.0, DYNAMIC),
        Err(Physics3DError::WorldNotInitialized)
    );
    let parity = commit(&mut engine)?;
    assert_eq!(u32::from(zero_slot(&engine, parity, id.index())), 1);
    Ok(())
}

#[test]
fn a_slot_without_a_live_entity_gets_no_node() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    // Slot 5 was never created. The commit packs generation `u32::MAX`, so a
    // node created despite the liveness guard would show up in that slot.
    add_body(&mut engine, 5, 3.0, 4.0, 5.0, FIXED)?;
    let dead = engine.create_entity().map_err(Physics3DError::Core)?;
    let deleted = engine
        .delete_entity(dead.index(), dead.generation())
        .map_err(Physics3DError::Core)?;
    assert_eq!(u32::from(deleted), 1);
    add_body(&mut engine, dead.index(), 6.0, 7.0, 8.0, FIXED)?;
    // A deleted record is skipped by the commit even when a node exists, so a
    // zero slot here does not prove the guard. The read does: no node was stored.
    let ptr = engine.alloc_shared_buffer(40);
    assert_ne!(ptr, 0, "40-byte shared buffer is allocated");
    let found = engine
        .transform3d_read_world(dead.index(), ptr)
        .map_err(Physics3DError::Core)?;
    assert_eq!(u32::from(found), 0);

    let again = engine.create_entity().map_err(Physics3DError::Core)?;
    assert_eq!(again.index(), dead.index());
    assert_ne!(again.generation(), dead.generation());
    let inherited = engine
        .transform3d_read_world(again.index(), ptr)
        .map_err(Physics3DError::Core)?;
    assert_eq!(u32::from(inherited), 0);

    let parity = commit(&mut engine)?;
    assert_eq!(u32::from(zero_slot(&engine, parity, 5)), 1);
    assert_eq!(u32::from(zero_slot(&engine, parity, dead.index())), 1);
    assert_eq!(u32::from(zero_slot(&engine, parity, again.index())), 1);
    Ok(())
}

#[test]
fn two_engines_keep_their_own_body_nodes() -> Result<(), Physics3DError> {
    let mut a = engine_with_world()?;
    let mut b = engine_with_world()?;
    let ia = a.create_entity().map_err(Physics3DError::Core)?.index();
    let ib = b.create_entity().map_err(Physics3DError::Core)?.index();
    assert_eq!(ia, ib);
    add_body(&mut a, ia, 1.0, 2.0, 3.0, DYNAMIC)?;
    add_body(&mut b, ib, 8.0, 9.0, 10.0, DYNAMIC)?;

    let pa = commit(&mut a)?;
    let pb = commit(&mut b)?;
    assert_eq!(f32_of(&a, pa, ia, 0), 1.0);
    assert_eq!(f32_of(&b, pb, ib, 0), 8.0);
    assert_ne!(a.transform3d_history_ptr(0), b.transform3d_history_ptr(0));
    Ok(())
}

#[test]
fn a_root_body_step_moves_its_clean_child() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let parent = engine.create_entity().map_err(Physics3DError::Core)?;
    let child = engine.create_entity().map_err(Physics3DError::Core)?;
    add_body(&mut engine, parent.index(), 0.0, 10.0, 0.0, DYNAMIC)?;
    engine.transform3d_add(
        child.index(),
        0.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        1.0,
        1.0,
        1.0,
    )?;
    engine
        .transform3d_set_parent(child.index(), parent.index())
        .map_err(Physics3DError::Core)?;

    let before = commit(&mut engine)?;
    assert_eq!(f32_of(&engine, before, child.index(), 4), 11.0);

    engine.physics3d_step(0.1)?;
    let state = engine.physics3d_get_body_state(parent.index())?;
    assert_eq!(state.len(), 13);
    assert_eq!(state[1].partial_cmp(&10.0), Some(Ordering::Less));
    let after = commit(&mut engine)?;
    assert_eq!(f32_of(&engine, after, child.index(), 4), state[1] + 1.0);
    Ok(())
}

#[test]
fn a_root_body_slot_matches_the_body_without_update_transforms() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let id = engine.create_entity().map_err(Physics3DError::Core)?;
    let index = id.index();
    add_body(&mut engine, index, 0.0, 10.0, 0.0, DYNAMIC)?;
    engine.physics3d_step(0.1)?;

    let state = engine.physics3d_get_body_state(index)?;
    assert_eq!(state.len(), 13);
    assert_eq!(state[1].partial_cmp(&10.0), Some(Ordering::Less));
    let parity = engine
        .transform3d_history_commit()
        .map_err(Physics3DError::Core)?;
    assert_eq!(f32_of(&engine, parity, index, 0), state[0]);
    assert_eq!(f32_of(&engine, parity, index, 4), state[1]);
    assert_eq!(f32_of(&engine, parity, index, 8), state[2]);
    Ok(())
}

/// Creates an entity and gives it a body of `kind` at `at`.
fn body_at(engine: &mut Engine, kind: u8, at: Vec3) -> Result<u32, Physics3DError> {
    let index = engine
        .create_entity()
        .map_err(Physics3DError::Core)?
        .index();
    add_body(engine, index, at.x, at.y, at.z, kind)?;
    Ok(index)
}

/// Creates an entity with a node and no body.
fn node(engine: &mut Engine, at: Vec3, turn: Quat, scale: Vec3) -> Result<u32, Physics3DError> {
    let index = engine
        .create_entity()
        .map_err(Physics3DError::Core)?
        .index();
    engine.transform3d_add(
        index, at.x, at.y, at.z, turn.x, turn.y, turn.z, turn.w, scale.x, scale.y, scale.z,
    )?;
    Ok(index)
}

fn parent(engine: &mut Engine, child: u32, parent: u32) -> Result<(), Physics3DError> {
    engine
        .transform3d_set_parent(child, parent)
        .map_err(Physics3DError::Core)
}

/// Turn of `angle` radians about the axis `(x, y, z)`.
fn turn(x: f32, y: f32, z: f32, angle: f32) -> Quat {
    let (sin, cos) = (angle / 2.0).sin_cos();
    let length = (x * x + y * y + z * z).sqrt();
    Quat::new(x * sin / length, y * sin / length, z * sin / length, cos)
}

/// Puts the body at `at` with `turned`, at rest.
fn move_body(
    engine: &mut Engine,
    index: u32,
    at: Vec3,
    turned: Quat,
) -> Result<(), Physics3DError> {
    engine.physics3d_set_body_state(
        index, at.x, at.y, at.z, turned.x, turned.y, turned.z, turned.w, 0.0, 0.0, 0.0, 0.0, 0.0,
        0.0,
    )?;
    Ok(())
}

fn node_pose(engine: &Engine, parity: u32, index: u32) -> [f32; 7] {
    [0, 4, 8, 12, 16, 20, 24].map(|offset| f32_of(engine, parity, index, offset))
}

/// Same place, and the same turn under either sign of the quaternion.
fn near(a: [f32; 7], b: [f32; 7]) -> bool {
    let place = (0..3).all(|axis| (a[axis] - b[axis]).abs() < 1e-3);
    let dot: f32 = (3..7).map(|part| a[part] * b[part]).sum();
    place && dot.abs() > 0.999_9
}

/// Commits, then tells for each body whether its node is at it in the world.
fn drawn_at_bodies(engine: &mut Engine, bodies: &[u32]) -> Result<Vec<bool>, Physics3DError> {
    let parity = commit(engine)?;
    bodies
        .iter()
        .map(|&index| {
            let state = engine.physics3d_get_body_state(index)?;
            let mut body = [0.0; 7];
            body.copy_from_slice(&state[..7]);
            Ok(near(node_pose(engine, parity, index), body))
        })
        .collect()
}

#[test]
fn writes_kinematic_not_fixed() -> Result<(), Physics3DError> {
    let mut a = engine_with_world()?;
    let mut b = engine_with_world()?;
    let k = body_at(&mut a, KINEMATIC, Vec3::new(1.0, 2.0, 3.0))?;
    let f = body_at(&mut a, FIXED, Vec3::new(4.0, 5.0, 6.0))?;
    let other = body_at(&mut b, KINEMATIC, Vec3::new(1.0, 2.0, 3.0))?;
    assert_eq!(k, other);

    let aim = turn(1.0, 1.0, 0.0, 0.7);
    a.physics3d_set_kinematic_position(k, 9.0, 8.0, 7.0, aim.x, aim.y, aim.z, aim.w)?;
    b.physics3d_set_kinematic_position(other, -1.0, -2.0, -3.0, 0.0, 0.0, 0.0, 1.0)?;
    move_body(&mut a, f, Vec3::new(20.0, 21.0, 22.0), aim)?;
    a.physics3d_step(0.1)?;
    b.physics3d_step(0.1)?;

    let parity = commit(&mut a)?;
    let at_aim = [9.0, 8.0, 7.0, aim.x, aim.y, aim.z, aim.w];
    assert_eq!(u32::from(near(node_pose(&a, parity, k), at_aim)), 1);
    let built = [4.0, 5.0, 6.0, 0.0, 0.0, 0.0, 1.0];
    assert_eq!(node_pose(&a, parity, f), built);
    let parity = commit(&mut b)?;
    assert_eq!(
        node_pose(&b, parity, other),
        [-1.0, -2.0, -3.0, 0.0, 0.0, 0.0, 1.0]
    );

    // Kinematic to dynamic and back: each kind writes its node.
    for kind in [DYNAMIC, KINEMATIC] {
        a.physics3d_set_body_kind(k, kind)?;
        move_body(&mut a, k, Vec3::new(f32::from(kind), 30.0, 0.0), aim)?;
        a.physics3d_step(0.1)?;
        assert_eq!(drawn_at_bodies(&mut a, &[k])?, [true]);
    }
    // A fixed body made kinematic starts to write.
    a.physics3d_set_body_kind(f, KINEMATIC)?;
    a.physics3d_step(0.1)?;
    assert_eq!(drawn_at_bodies(&mut a, &[f])?, [true]);
    Ok(())
}

#[test]
fn a_scaled_parent_keeps_the_body_pose() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let holder = node(
        &mut engine,
        Vec3::new(10.0, -2.0, 3.0),
        turn(1.0, 2.0, 3.0, 1.1),
        Vec3::new(2.0, -3.0, 0.5),
    )?;
    let d = body_at(&mut engine, DYNAMIC, Vec3::new(1.0, 2.0, 3.0))?;
    let k = body_at(&mut engine, KINEMATIC, Vec3::new(-4.0, 5.0, -6.0))?;
    parent(&mut engine, d, holder)?;
    parent(&mut engine, k, holder)?;
    move_body(
        &mut engine,
        d,
        Vec3::new(1.0, 2.0, 3.0),
        turn(0.0, 1.0, 1.0, 0.4),
    )?;
    engine.physics3d_step(0.1)?;

    assert_eq!(drawn_at_bodies(&mut engine, &[d, k])?, [true, true]);
    Ok(())
}

#[test]
fn moveto_under_a_scaled_parent() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let holder = node(
        &mut engine,
        Vec3::new(10.0, -2.0, 3.0),
        turn(1.0, 2.0, 3.0, 1.1),
        Vec3::new(2.0, -3.0, 0.5),
    )?;
    let k = body_at(&mut engine, KINEMATIC, Vec3::new(1.0, 2.0, 3.0))?;
    parent(&mut engine, k, holder)?;
    let aim = turn(1.0, 1.0, 0.0, 0.7);
    engine.physics3d_set_kinematic_position(k, 9.0, 8.0, 7.0, aim.x, aim.y, aim.z, aim.w)?;
    engine.physics3d_step(0.1)?;

    let parity = commit(&mut engine)?;
    let at_aim = [9.0, 8.0, 7.0, aim.x, aim.y, aim.z, aim.w];
    assert_eq!(u32::from(near(node_pose(&engine, parity, k), at_aim)), 1);
    Ok(())
}

#[test]
fn parent_bodies_are_written_first() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    let at = Vec3::new(1.0, 1.0, 1.0);
    // Chains of body, body, body: one made top down, one bottom up, so no slot order helps.
    let down = [
        body_at(&mut engine, DYNAMIC, at)?,
        body_at(&mut engine, KINEMATIC, at)?,
        body_at(&mut engine, DYNAMIC, at)?,
    ];
    let low = body_at(&mut engine, DYNAMIC, at)?;
    let middle = body_at(&mut engine, KINEMATIC, at)?;
    let up = [body_at(&mut engine, DYNAMIC, at)?, middle, low];
    for chain in [down, up] {
        parent(&mut engine, chain[1], chain[0])?;
        parent(&mut engine, chain[2], chain[1])?;
    }
    let all = [down[0], down[1], down[2], up[0], up[1], up[2]];
    for round in 0..3u8 {
        for (place, &index) in all.iter().enumerate() {
            let n = f32::from(round) * 10.0 + place as f32;
            let turned = turn(1.0, n, 2.0, 0.3 + n);
            move_body(&mut engine, index, Vec3::new(n, 2.0 * n, -n), turned)?;
            engine.physics3d_set_kinematic_position(
                index,
                n,
                2.0 * n,
                -n,
                turned.x,
                turned.y,
                turned.z,
                turned.w,
            )?;
        }
        engine.physics3d_step(0.1)?;
        assert_eq!(drawn_at_bodies(&mut engine, &all)?, [true; 6]);
    }

    // The top of one chain is despawned: the body under it, now a root, stays right.
    let top = engine.get_entity_generation(down[0]);
    engine
        .delete_entity(down[0], top)
        .map_err(Physics3DError::Core)?;
    engine.physics3d_step(0.1)?;
    assert_eq!(drawn_at_bodies(&mut engine, &down[1..])?, [true, true]);
    Ok(())
}

#[test]
fn a_zero_scale_parent_is_ignored() -> Result<(), Physics3DError> {
    let flat = [
        Vec3::new(0.0, 1.0, 1.0),
        Vec3::ZERO,
        // Its inverse, and the next, are not finite or give no finite place.
        Vec3::new(1.0, 1e-40, 1.0),
        Vec3::new(1.0, 1.0, f32::INFINITY),
    ];
    for scale in flat {
        let mut engine = engine_with_world()?;
        let holder = node(
            &mut engine,
            Vec3::new(10.0, 0.0, 0.0),
            Quat::IDENTITY,
            scale,
        )?;
        let child = body_at(&mut engine, DYNAMIC, Vec3::new(1.0, 2.0, 3.0))?;
        parent(&mut engine, child, holder)?;
        engine.physics3d_step(0.1)?;
        let parity = commit(&mut engine)?;
        let finite = node_pose(&engine, parity, child)
            .iter()
            .all(|part| part.is_finite());

        // With a scale of 1 again, the node is where its own local pose, the built one, puts it.
        engine.transform3d_set_scale(holder, 1.0, 1.0, 1.0);
        let parity = commit(&mut engine)?;
        let kept = node_pose(&engine, parity, child);
        assert_eq!(
            kept,
            [11.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0],
            "scale {scale:?}"
        );
        let sound = finite || !scale.z.is_finite();
        assert_eq!(u32::from(sound), 1, "scale {scale:?}");
    }
    Ok(())
}

/// A turn of a body that the normalisation of a node changes bit for bit.
fn unstable_turn(engine: &mut Engine, index: u32) -> Result<bool, Physics3DError> {
    for step in 1..200u8 {
        move_body(
            engine,
            index,
            Vec3::ZERO,
            turn(1.0, 2.0, 3.0, f32::from(step) * 0.031),
        )?;
        let s = engine.physics3d_get_body_state(index)?;
        let held = Quat::normalized_or_identity(s[3], s[4], s[5], s[6]);
        if held != Quat::new(s[3], s[4], s[5], s[6]) {
            return Ok(true);
        }
    }
    Ok(false)
}

#[test]
fn a_still_turned_body_writes_nothing() -> Result<(), Physics3DError> {
    let mut engine = engine_with_world()?;
    for kind in [DYNAMIC, KINEMATIC] {
        let index = body_at(&mut engine, kind, Vec3::ZERO)?;
        assert_eq!(u32::from(unstable_turn(&mut engine, index)?), 1);
        // A sleeping body is not moved by a step: its pose stays bit for bit.
        engine.physics3d_set_body_sleeping(index, true)?;
        engine.physics3d_step(0.1)?;
        commit(&mut engine)?;
        // A write would refresh the world cache of the root, and so publish this scale
        // to a commit with no `update_transforms`.
        engine.transform3d_set_scale(index, 2.0, 2.0, 2.0);
        engine.physics3d_step(0.1)?;
        let parity = engine
            .transform3d_history_commit()
            .map_err(Physics3DError::Core)?;
        assert_eq!(f32_of(&engine, parity, index, 28), 1.0, "kind {kind}");
    }
    Ok(())
}
