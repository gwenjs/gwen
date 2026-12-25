#![cfg(feature = "physics2d")]
//! A 2D body takes its start pose from its transform and owns that transform afterwards.
//!
//! Native only. `verify-red` runs this target without `--features physics2d`,
//! so the file is empty in that run.

use gwen_core::bindings::Engine;
use gwen_core::physics2d::Physics2DError;

#[path = "support/pose.rs"]
mod pose;
#[path = "support/velocity.rs"]
mod velocity;

type Test = Result<(), Physics2DError>;
type Refusal = Option<(&'static str, String)>;
type Pair = Result<(u32, u32), Physics2DError>;

const KINDS: [u8; 3] = [0, 1, 2];
const FIXED: u8 = 0;
const DYNAMIC: u8 = 1;
const KINEMATIC: u8 = 2;
const DT: f32 = 1.0 / 60.0;
const EXTENT: f32 = 1.0e7;
const NONE: (Option<f32>, Option<f32>) = (None, None);

/// A world with no gravity, so a body only moves when the test moves it.
fn world() -> Result<Engine, Physics2DError> {
    let mut e = Engine::new(8).map_err(Physics2DError::Core)?;
    e.physics_init(0.0, 0.0, 8, None)?;
    Ok(e)
}

fn at(e: &mut Engine, x: f32, y: f32, rot: f32) -> Result<u32, Physics2DError> {
    let id = e.create_entity().map_err(Physics2DError::Core)?;
    e.add_entity_transform(id.index(), x, y, rot, 1.0, 1.0)?;
    Ok(id.index())
}

fn body(e: &mut Engine, slot: u32, pose: (Option<f32>, Option<f32>), kind: u8, vx: f32) -> Test {
    let (x, y) = pose;
    let added = e.physics_add_rigid_body(slot, x, y, kind, 1.0, 1.0, 0.0, 0.0, vx, 0.0, None, None);
    added.map(|_| ())
}

/// A parent at `parent` (x, y, rotation) with `scale`, and a child at local `(0, 1)`.
fn parent_and_child(e: &mut Engine, parent: (f32, f32, f32), scale: f32) -> Pair {
    let p = e.create_entity().map_err(Physics2DError::Core)?.index();
    e.add_entity_transform(p, parent.0, parent.1, parent.2, scale, scale)?;
    let c = at(e, 0.0, 1.0, 0.0)?;
    e.set_entity_parent(c, p, false)
        .map_err(Physics2DError::Core)?;
    Ok((p, c))
}

fn local(e: &Engine, slot: u32) -> (f32, f32) {
    (e.get_entity_local_x(slot), e.get_entity_local_y(slot))
}

/// Rounds to 1e-4 so a comparison tolerates the matrix round trip.
fn r4(value: f32) -> f32 {
    (value * 1e4).round() / 1e4
}

fn pose(e: &mut Engine, slot: u32) -> Result<Vec<f32>, Physics2DError> {
    Ok(pose::of(e, slot)?.into_iter().map(r4).collect())
}

fn conflicts(e: &mut Engine) -> Vec<u32> {
    let mut slots = e.physics_take_transform_conflicts();
    slots.sort_unstable();
    slots
}

/// Flag word (offset 20) of one 32-byte history slot.
fn flags_of(e: &Engine, buffer: u32, index: u32) -> u32 {
    let address = e.transform_history_ptr(buffer) + index as usize * 32 + 20;
    let mut bytes = [0u8; 4];
    // SAFETY: the history allocation of this engine holds a 32-byte slot per entity,
    // and the 4 flag bytes at offset 20 stay inside the slot of `index`.
    unsafe { std::ptr::copy_nonoverlapping(address as *const u8, bytes.as_mut_ptr(), 4) };
    u32::from_le_bytes(bytes)
}

fn refusal(result: Test) -> Refusal {
    result.err().map(|err| (err.code(), err.to_string()))
}

fn too_far(field: &str, shown: &str) -> Refusal {
    let text = format!("physics2d teleport field {field} is {shown}; it must be finite and within ±MAX_WORLD_EXTENT");
    Some(("PHYSICS2D:INVALID_POSITION", text))
}

#[test]
fn a_kinematic_body_writes_its_node_after_a_step() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 1.0, 1.0, 0.0)?;
    body(&mut e, slot, (Some(1.0), Some(1.0)), KINEMATIC, 0.0)?;
    e.physics_set_kinematic_position(slot, 7.0, 8.0, 0.0)?;
    e.physics_step(DT)?;
    assert_eq!(local(&e, slot), (7.0, 8.0));
    Ok(())
}

#[test]
fn a_kinematic_body_moved_by_a_velocity_moves_its_node_100_units_in_1_s() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 0.0, 0.0, 0.0)?;
    body(&mut e, slot, (Some(0.0), Some(0.0)), KINEMATIC, 0.0)?;
    for _ in 0..60 {
        e.physics_bulk_step_kinematics(&[slot], &[100.0], &[0.0], DT)?;
        e.physics_step(DT)?;
    }
    assert_eq!(r4(e.get_entity_local_x(slot) / 100.0), 1.0);
    Ok(())
}

#[test]
fn a_body_added_without_a_pose_takes_the_node_pose_at_the_first_step() -> Test {
    for kind in KINDS {
        let mut e = world()?;
        let slot = at(&mut e, 1.0, 1.0, 0.0)?;
        body(&mut e, slot, NONE, kind, 0.0)?;
        // The transform is written after the body is added, as `placeActor` does.
        e.set_entity_local_position(slot, 300.0, 100.0);
        e.physics_step(DT)?;
        assert_eq!(pose(&mut e, slot)?, vec![300.0, 100.0, 0.0], "kind {kind}");
    }
    Ok(())
}

#[test]
fn a_body_added_without_a_pose_reports_the_pending_pose_before_the_first_step() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 300.0, 100.0, 0.5)?;
    body(&mut e, slot, NONE, DYNAMIC, 0.0)?;
    assert_eq!(pose(&mut e, slot)?, vec![300.0, 100.0, 0.5]);
    // The read does not take the pose: a later node write is still read.
    e.set_entity_local_position(slot, 5.0, 6.0);
    assert_eq!(pose(&mut e, slot)?, vec![5.0, 6.0, 0.5]);
    Ok(())
}

#[test]
fn a_body_added_with_a_pose_moves_the_node_to_it_at_the_first_step() -> Test {
    for kind in KINDS {
        let mut e = world()?;
        let slot = at(&mut e, 1.0, 1.0, 0.5)?;
        body(&mut e, slot, (Some(7.0), Some(7.0)), kind, 0.0)?;
        assert_eq!(local(&e, slot), (1.0, 1.0), "before the step, kind {kind}");
        e.physics_step(DT)?;
        assert_eq!(local(&e, slot), (7.0, 7.0), "kind {kind}");
        assert_eq!(pose(&mut e, slot)?, vec![7.0, 7.0, 0.5], "kind {kind}");
    }
    Ok(())
}

#[test]
fn a_body_added_with_one_coordinate_only_takes_the_pose_of_its_node() -> Test {
    for given in [(Some(7.0), None), (None, Some(7.0))] {
        let mut e = world()?;
        let slot = at(&mut e, 1.0, 2.0, 0.0)?;
        body(&mut e, slot, given, DYNAMIC, 0.0)?;
        e.physics_step(DT)?;
        assert_eq!(pose(&mut e, slot)?, vec![1.0, 2.0, 0.0], "{given:?}");
        assert_eq!(local(&e, slot), (1.0, 2.0), "{given:?}");
    }
    Ok(())
}

#[test]
fn a_pose_is_taken_once() -> Test {
    let mut e = world()?;
    e.physics_set_transform_checks(1);
    let from_node = at(&mut e, 1.0, 1.0, 0.0)?;
    let explicit = at(&mut e, 3.0, 3.0, 0.0)?;
    body(&mut e, from_node, NONE, DYNAMIC, 0.0)?;
    body(&mut e, explicit, (Some(7.0), Some(7.0)), DYNAMIC, 0.0)?;
    // A write before the first step is the start pose, not a conflict.
    e.set_entity_local_position(from_node, 2.0, 2.0);
    e.set_entity_local_position(explicit, 4.0, 4.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), Vec::<u32>::new());
    e.set_entity_local_position(from_node, 50.0, 50.0);
    e.set_entity_local_position(explicit, 60.0, 60.0);
    // Read between the two steps: a body that took its pose no longer reads its node.
    assert_eq!(pose(&mut e, from_node)?, vec![2.0, 2.0, 0.0]);
    assert_eq!(pose(&mut e, explicit)?, vec![7.0, 7.0, 0.0]);
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, from_node)?, vec![2.0, 2.0, 0.0]);
    assert_eq!(pose(&mut e, explicit)?, vec![7.0, 7.0, 0.0]);
    assert_eq!(conflicts(&mut e), vec![from_node, explicit]);
    Ok(())
}

#[test]
fn a_child_body_starts_at_the_world_pose_of_its_node() -> Test {
    let mut e = world()?;
    let turn = std::f32::consts::FRAC_PI_2;
    let (_, moved) = parent_and_child(&mut e, (0.0, 10.0, 0.0), 1.0)?;
    let (_, turned) = parent_and_child(&mut e, (0.0, 10.0, turn), 1.0)?;
    body(&mut e, moved, NONE, DYNAMIC, 0.0)?;
    body(&mut e, turned, NONE, DYNAMIC, 0.0)?;
    // No `update_transforms`: the world cache of the nodes is stale.
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, moved)?, vec![0.0, 11.0, 0.0]);
    assert_eq!(pose(&mut e, turned)?, vec![-1.0, 10.0, r4(turn)]);
    Ok(())
}

#[test]
fn a_grandchild_body_starts_at_the_world_pose_of_its_node() -> Test {
    let mut e = world()?;
    let turn = std::f32::consts::FRAC_PI_2;
    // Grandparent at (10, 20) turned by pi/2, parent at local (0, 1), child at local (5, 0).
    let (_, parent) = parent_and_child(&mut e, (10.0, 20.0, turn), 1.0)?;
    let child = at(&mut e, 5.0, 0.0, 0.5)?;
    e.set_entity_parent(child, parent, false)
        .map_err(Physics2DError::Core)?;
    body(&mut e, child, NONE, DYNAMIC, 0.0)?;
    // No `update_transforms`. Parent world: (9, 20). Child: turn (5, 1) by pi/2 -> (-1, 5), then (10, 20).
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, child)?, vec![9.0, 25.0, r4(turn + 0.5)]);
    Ok(())
}

#[test]
fn a_dynamic_child_body_writes_back_a_local_pose_that_keeps_its_world_pose() -> Test {
    let mut e = world()?;
    let (parent, child) = parent_and_child(&mut e, (0.0, 10.0, 0.0), 1.0)?;
    body(&mut e, child, NONE, DYNAMIC, 2.0)?;
    e.physics_step(0.5)?;
    // The parent moves; the body stays where it is, and the node keeps the body pose.
    e.set_entity_local_position(parent, 5.0, 10.0);
    e.physics_step(0.5)?;
    e.update_transforms();
    assert_eq!(pose(&mut e, child)?, vec![2.0, 11.0, 0.0]);
    assert_eq!(local(&e, child), (-3.0, 1.0));
    assert_eq!(r4(e.get_entity_world_x(child)), 2.0);
    // A parent of scale 0 has no inverse: the local pose stays, and nothing is NaN.
    let (_, flat) = parent_and_child(&mut e, (0.0, 10.0, 0.0), 0.0)?;
    body(&mut e, flat, NONE, DYNAMIC, 2.0)?;
    e.physics_step(0.5)?;
    assert_eq!(local(&e, flat), (0.0, 1.0));
    assert_eq!(pose(&mut e, flat)?, vec![1.0, 10.0, 0.0]);
    Ok(())
}

#[test]
fn a_transform_write_on_a_dynamic_body_is_overwritten_and_reported() -> Test {
    for (kind, checks) in KINDS.into_iter().flat_map(|kind| [(kind, 1), (kind, 0)]) {
        let mut e = world()?;
        e.physics_set_transform_checks(checks);
        let slot = at(&mut e, 4.0, 4.0, 0.0)?;
        body(&mut e, slot, NONE, kind, 0.0)?;
        e.physics_step(DT)?;
        assert_eq!(conflicts(&mut e), Vec::<u32>::new());
        // Five foreign writes over five steps. The body pose wins, except for a fixed body.
        let owned = if kind == FIXED {
            (50.0, 50.0)
        } else {
            (4.0, 4.0)
        };
        for _ in 0..5 {
            e.set_entity_local_position(slot, 50.0, 50.0);
            e.physics_step(DT)?;
            assert_eq!(local(&e, slot), owned, "kind {kind}, checks {checks}");
        }
        // One report per body with the checks on, and none after a drain. None with them off.
        let reported = if checks == 1 { vec![slot] } else { vec![] };
        assert_eq!(conflicts(&mut e), reported, "kind {kind}, checks {checks}");
        e.set_entity_local_position(slot, 60.0, 60.0);
        e.physics_step(DT)?;
        assert_eq!(conflicts(&mut e), Vec::<u32>::new());
    }
    Ok(())
}

#[test]
fn checks_turned_on_after_the_bodies_exist_report_from_the_second_step() -> Test {
    let mut e = world()?;
    let (stepped, pending) = (at(&mut e, 4.0, 4.0, 0.0)?, at(&mut e, 5.0, 5.0, 0.0)?);
    body(&mut e, stepped, NONE, DYNAMIC, 1.0)?;
    e.physics_step(DT)?;
    body(&mut e, pending, NONE, DYNAMIC, 0.0)?;
    e.physics_set_transform_checks(1);
    // A write before the first step after the switch is not reported for a stepped body.
    e.set_entity_local_position(stepped, 50.0, 50.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), Vec::<u32>::new());
    e.set_entity_local_position(stepped, 60.0, 60.0);
    e.set_entity_local_position(pending, 60.0, 60.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), vec![stepped, pending]);
    // Off, then on again: the move a body made while the check was off is not a foreign write.
    let mover = at(&mut e, 10.0, 10.0, 0.0)?;
    body(&mut e, mover, NONE, DYNAMIC, 2.0)?;
    e.physics_step(DT)?;
    e.physics_set_transform_checks(0);
    e.physics_step(DT)?;
    assert_eq!(r4(local(&e, mover).0), 10.0667);
    e.physics_set_transform_checks(1);
    for _ in 0..2 {
        e.physics_step(DT)?;
        assert_eq!(conflicts(&mut e), Vec::<u32>::new());
    }
    e.set_entity_local_position(mover, 60.0, 60.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), vec![mover]);
    Ok(())
}

#[test]
fn a_new_world_keeps_the_checks_and_drops_the_reports_of_the_old_one() -> Test {
    let mut e = world()?;
    e.physics_set_transform_checks(1);
    let slot = at(&mut e, 4.0, 4.0, 0.0)?;
    body(&mut e, slot, NONE, DYNAMIC, 0.0)?;
    e.physics_step(DT)?;
    e.set_entity_local_position(slot, 50.0, 50.0);
    e.physics_step(DT)?;
    e.physics_init(0.0, 0.0, 8, None)?;
    assert_eq!(conflicts(&mut e), Vec::<u32>::new());
    body(&mut e, slot, NONE, DYNAMIC, 0.0)?;
    e.physics_step(DT)?;
    e.set_entity_local_position(slot, 60.0, 60.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), vec![slot]);
    Ok(())
}

#[test]
fn teleport_moves_the_body_and_its_node_and_marks_the_snap() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 10.0, 10.0, 0.5)?;
    body(&mut e, slot, NONE, DYNAMIC, 3.0)?;
    e.physics_step(0.1)?;
    e.update_transforms();
    e.transform_history_commit().map_err(Physics2DError::Core)?;
    e.physics_teleport_body(slot, 100.0, 200.0)?;
    // The body and the node move at once, with no step in between. Velocity is kept.
    assert_eq!(pose(&mut e, slot)?, vec![100.0, 200.0, 0.5]);
    assert_eq!(local(&e, slot), (100.0, 200.0));
    assert_eq!(velocity::of(&mut e, slot)?, vec![3.0, 0.0]);
    e.update_transforms();
    let after = e.transform_history_commit().map_err(Physics2DError::Core)?;
    assert_eq!(flags_of(&e, after, slot), 0b001 | 0b100);
    Ok(())
}

#[test]
fn teleport_before_the_first_step_sets_the_start_pose_and_reports_no_conflict() -> Test {
    let mut e = world()?;
    e.physics_set_transform_checks(1);
    let slot = at(&mut e, 1.0, 1.0, 0.5)?;
    body(&mut e, slot, NONE, DYNAMIC, 3.0)?;
    e.physics_teleport_body(slot, 100.0, 200.0)?;
    assert_eq!(local(&e, slot), (100.0, 200.0));
    e.physics_step(0.5)?;
    // The teleport is the start pose: rotation and velocity are kept, the node follows.
    assert_eq!(pose(&mut e, slot)?, vec![101.5, 200.0, 0.5]);
    assert_eq!(local(&e, slot), (101.5, 200.0));
    assert_eq!(conflicts(&mut e), Vec::<u32>::new());
    Ok(())
}

#[test]
fn teleport_refuses_a_non_finite_or_out_of_world_position_with_its_code_and_message() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 4.0, 5.0, 0.0)?;
    body(&mut e, slot, (Some(4.0), Some(5.0)), DYNAMIC, 0.0)?;
    e.physics_step(DT)?;
    let refused = [
        (f32::NAN, 0.0, too_far("x", "NaN")),
        (f32::INFINITY, 0.0, too_far("x", "inf")),
        (f32::NEG_INFINITY, 0.0, too_far("x", "-inf")),
        (EXTENT + 1.0, 0.0, too_far("x", "10000001")),
        (0.0, f32::NAN, too_far("y", "NaN")),
        (0.0, -EXTENT - 1.0, too_far("y", "-10000001")),
    ];
    for (x, y, expected) in refused {
        assert_eq!(refusal(e.physics_teleport_body(slot, x, y)), expected);
        assert_eq!(pose(&mut e, slot)?, vec![4.0, 5.0, 0.0]);
        assert_eq!(local(&e, slot), (4.0, 5.0));
    }
    assert_eq!(
        refusal(e.physics_teleport_body(slot, EXTENT, -EXTENT)),
        None
    );
    assert_eq!(pose(&mut e, slot)?, vec![EXTENT, -EXTENT, 0.0]);
    Ok(())
}

#[test]
fn teleport_without_a_body_is_refused_with_body_not_found() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 4.0, 5.0, 0.0)?;
    let text = format!("no rigid body is registered for slot {slot}");
    let refused = refusal(e.physics_teleport_body(slot, 1.0, 1.0));
    assert_eq!(refused, Some(("PHYSICS2D:BODY_NOT_FOUND", text)));
    assert_eq!(local(&e, slot), (4.0, 5.0));
    assert_eq!(
        refusal(e.physics_teleport_body(slot, f32::NAN, 1.0)),
        too_far("x", "NaN")
    );
    Ok(())
}

#[test]
fn teleport_before_init_is_refused_with_not_initialized() -> Test {
    let mut e = Engine::new(8).map_err(Physics2DError::Core)?;
    let text = "physics world is not initialized".to_string();
    let expected = Some(("PHYSICS2D:NOT_INITIALIZED", text));
    assert_eq!(refusal(e.physics_teleport_body(0, 1.0, 1.0)), expected);
    assert_eq!(refusal(e.physics_teleport_body(0, f32::NAN, 1.0)), expected);
    Ok(())
}

#[test]
fn a_removed_body_leaves_no_report_behind() -> Test {
    let mut e = world()?;
    e.physics_set_transform_checks(1);
    let kept = at(&mut e, 4.0, 4.0, 0.0)?;
    let removed = at(&mut e, 8.0, 8.0, 0.0)?;
    body(&mut e, kept, NONE, DYNAMIC, 0.0)?;
    body(&mut e, removed, NONE, DYNAMIC, 0.0)?;
    e.physics_step(DT)?;
    e.set_entity_local_position(kept, 50.0, 50.0);
    e.set_entity_local_position(removed, 60.0, 60.0);
    e.physics_step(DT)?;
    // Both bodies are reported and the reports are not drained yet.
    e.physics_remove_rigid_body(removed)?;
    assert_eq!(conflicts(&mut e), vec![kept]);
    Ok(())
}

#[test]
fn a_recycled_slot_takes_the_pose_of_its_new_entity() -> Test {
    let mut e = world()?;
    e.physics_set_transform_checks(1);
    let first = e.create_entity().map_err(Physics2DError::Core)?;
    let slot = first.index();
    e.add_entity_transform(slot, 1.0, 1.0, 0.0, 1.0, 1.0)?;
    body(&mut e, slot, NONE, DYNAMIC, 0.0)?;
    e.physics_step(DT)?;
    e.set_entity_local_position(slot, 50.0, 50.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), vec![slot]);
    e.physics_remove_rigid_body(slot)?;
    e.delete_entity(slot, first.generation())
        .map_err(Physics2DError::Core)?;
    assert_eq!(at(&mut e, 30.0, 40.0, 0.0)?, slot);
    body(&mut e, slot, NONE, DYNAMIC, 0.0)?;
    assert_eq!(pose(&mut e, slot)?, vec![30.0, 40.0, 0.0]);
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, slot)?, vec![30.0, 40.0, 0.0]);
    e.set_entity_local_position(slot, 60.0, 60.0);
    e.physics_step(DT)?;
    assert_eq!(conflicts(&mut e), vec![slot]);
    Ok(())
}

#[test]
fn two_engines_keep_their_own_pending_poses() -> Test {
    let (mut a, mut b) = (world()?, world()?);
    let (ia, ib) = (at(&mut a, 3.0, 4.0, 0.0)?, at(&mut b, 8.0, 9.0, 0.0)?);
    assert_eq!(ia, ib);
    body(&mut a, ia, NONE, DYNAMIC, 0.0)?;
    body(&mut b, ib, NONE, DYNAMIC, 0.0)?;
    assert_eq!(pose(&mut a, ia)?, vec![3.0, 4.0, 0.0]);
    assert_eq!(pose(&mut b, ib)?, vec![8.0, 9.0, 0.0]);
    b.physics_step(DT)?;
    a.set_entity_local_position(ia, 5.0, 5.0);
    a.physics_step(DT)?;
    assert_eq!(pose(&mut a, ia)?, vec![5.0, 5.0, 0.0]);
    assert_eq!(pose(&mut b, ib)?, vec![8.0, 9.0, 0.0]);
    Ok(())
}

#[test]
fn a_mirrored_root_gives_its_body_the_node_rotation_and_keeps_its_scale() -> Test {
    for given in [NONE, (Some(2.0), Some(3.0))] {
        let mut e = world()?;
        let slot = e.create_entity().map_err(Physics2DError::Core)?.index();
        e.add_entity_transform(slot, 1.0, 1.0, 0.3, -1.0, 1.0)?;
        let kid = at(&mut e, 1.0, 0.0, 0.0)?;
        e.set_entity_parent(kid, slot, false)
            .map_err(Physics2DError::Core)?;
        body(&mut e, slot, given, DYNAMIC, 0.0)?;
        let start = vec![given.0.unwrap_or(1.0), given.1.unwrap_or(1.0), 0.3];
        assert_eq!(pose(&mut e, slot)?, start, "before the step, {given:?}");
        e.physics_step(DT)?;
        assert_eq!(pose(&mut e, slot)?, start, "{given:?}");
        assert_eq!(r4(e.get_entity_local_rotation(slot)), 0.3, "{given:?}");
        // The scale is still (-1, 1): a child at local (1, 0) lands at x - cos 0.3.
        e.update_transforms();
        let lands = r4(start[0] - 0.3f32.cos());
        assert_eq!(r4(e.get_entity_world_x(kid)), lands, "{given:?}");
    }
    Ok(())
}

fn tree(e: &mut Engine, skip: u32) -> Pair {
    for _ in 0..skip {
        e.create_entity().map_err(Physics2DError::Core)?;
    }
    let (p, c) = (at(e, 0.0, 10.0, 0.0)?, at(e, 0.0, 1.0, 0.0)?);
    e.set_entity_parent(c, p, false)
        .map_err(Physics2DError::Core)?;
    Ok((p, c))
}

fn world_at(e: &Engine, slot: u32) -> (f32, f32) {
    let (x, y) = (e.get_entity_world_x(slot), e.get_entity_world_y(slot));
    (r4(x), r4(y))
}

#[test]
fn a_child_body_is_written_after_its_parent_body() -> Test {
    // The step walks its bodies in slot-hash order: some slot offsets meet the child first.
    for skip in 0..4 {
        let mut e = world()?;
        let (parent, child) = tree(&mut e, skip)?;
        body(&mut e, child, NONE, DYNAMIC, 3.0)?;
        body(&mut e, parent, NONE, DYNAMIC, 2.0)?;
        for _ in 0..3 {
            e.physics_step(0.5)?;
        }
        e.update_transforms();
        assert_eq!(pose(&mut e, child)?, vec![4.5, 11.0, 0.0], "skip {skip}");
        assert_eq!(world_at(&e, child), (4.5, 11.0), "skip {skip}");
        assert_eq!(world_at(&e, parent), (3.0, 10.0), "skip {skip}");
    }
    Ok(())
}

#[test]
fn a_child_body_with_an_explicit_pose_is_placed_after_its_parent_body() -> Test {
    let mut e = world()?;
    let (parent, child) = tree(&mut e, 0)?;
    // Fixed bodies are not written back: only the first step places the nodes, child met first.
    body(&mut e, child, (Some(5.0), Some(11.0)), FIXED, 0.0)?;
    body(&mut e, parent, (Some(5.0), Some(10.0)), FIXED, 0.0)?;
    e.physics_step(DT)?;
    e.update_transforms();
    assert_eq!(world_at(&e, child), (5.0, 11.0));
    assert_eq!(world_at(&e, parent), (5.0, 10.0));
    Ok(())
}

#[test]
fn a_refused_step_does_not_give_a_pending_body_its_pose() -> Test {
    for delta in [f32::NAN, -1.0, 1.5] {
        let message =
            format!("physics2d step delta is {delta}; it must be finite and within 0..=1");
        let refused = Some(("PHYSICS2D:INVALID_STEP_DELTA", message));
        let mut e = world()?;
        let (from_node, explicit) = (at(&mut e, 1.0, 1.0, 0.0)?, at(&mut e, 2.0, 2.0, 0.0)?);
        body(&mut e, from_node, NONE, DYNAMIC, 0.0)?;
        body(&mut e, explicit, (Some(7.0), Some(7.0)), DYNAMIC, 0.0)?;
        assert_eq!(refusal(e.physics_step(delta)), refused, "{delta}");
        assert_eq!(local(&e, explicit), (2.0, 2.0), "{delta}");
        e.set_entity_local_position(from_node, 5.0, 5.0);
        e.physics_step(DT)?;
        assert_eq!(pose(&mut e, from_node)?, vec![5.0, 5.0, 0.0], "{delta}");
        assert_eq!(local(&e, explicit), (7.0, 7.0), "{delta}");
    }
    Ok(())
}

/// A kinematic body built at `(x, y)` with angle 0, on a node turned by 1 rad.
fn turned_kinematic(e: &mut Engine, x: f32, y: f32) -> Result<u32, Physics2DError> {
    let slot = at(e, x, y, 1.0)?;
    body(e, slot, (Some(x), Some(y)), KINEMATIC, 0.0)?;
    Ok(slot)
}

#[test]
fn an_aim_at_angle_0_before_the_first_step_wins_over_the_node_angle() -> Test {
    let mut e = world()?;
    let slot = turned_kinematic(&mut e, 5.0, 3.0)?;
    e.physics_set_kinematic_position(slot, 5.0, 3.0, 0.0)?;
    // A refused step keeps the aim for the next one.
    let message = "physics2d step delta is NaN; it must be finite and within 0..=1".to_string();
    let refused = Some(("PHYSICS2D:INVALID_STEP_DELTA", message));
    assert_eq!(refusal(e.physics_step(f32::NAN)), refused);
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, slot)?, vec![5.0, 3.0, 0.0]);
    Ok(())
}

#[test]
fn an_aim_at_the_origin_wins_over_the_node_of_a_body_added_without_a_pose() -> Test {
    let mut e = world()?;
    let slot = at(&mut e, 3.0, 4.0, 1.0)?;
    body(&mut e, slot, NONE, KINEMATIC, 0.0)?;
    e.physics_set_kinematic_position(slot, 0.0, 0.0, 0.0)?;
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, slot)?, vec![0.0, 0.0, 0.0]);
    Ok(())
}

#[test]
fn a_new_body_on_the_slot_of_an_aimed_body_has_no_aim() -> Test {
    let mut e = world()?;
    let reused = turned_kinematic(&mut e, 5.0, 3.0)?;
    let aimed = turned_kinematic(&mut e, 8.0, 9.0)?;
    e.physics_set_kinematic_position(reused, 5.0, 3.0, 0.0)?;
    e.physics_set_kinematic_position(aimed, 8.0, 9.0, 0.0)?;
    e.physics_remove_rigid_body(reused)?;
    body(&mut e, reused, (Some(5.0), Some(3.0)), KINEMATIC, 0.0)?;
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, reused)?, vec![5.0, 3.0, 1.0]);
    assert_eq!(pose(&mut e, aimed)?, vec![8.0, 9.0, 0.0]);
    Ok(())
}

#[test]
fn a_teleport_before_the_first_step_drops_the_aim() -> Test {
    let mut e = world()?;
    let moved = turned_kinematic(&mut e, 5.0, 3.0)?;
    let aimed = turned_kinematic(&mut e, 8.0, 9.0)?;
    e.physics_set_kinematic_position(moved, 5.0, 3.0, 0.0)?;
    e.physics_set_kinematic_position(aimed, 8.0, 9.0, 0.0)?;
    e.physics_teleport_body(moved, 20.0, 30.0)?;
    e.physics_step(DT)?;
    assert_eq!(pose(&mut e, moved)?, vec![20.0, 30.0, 1.0]);
    assert_eq!(pose(&mut e, aimed)?, vec![8.0, 9.0, 0.0]);
    Ok(())
}
