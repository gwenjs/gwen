//! A dormant entity freezes its 3D rigid body, and the wake gives it back.
//!
//! Native only, through the public `Engine`. Never calls `set_body_dormant`.
//! A test entity has a component row: without one `set_entity_dormant` is
//! `Ok(false)` and freezes nothing. The step guard is triggered the way
//! `physics3d_panic_results.rs` does: a dynamic body past `MAX_WORLD_EXTENT`.
#![cfg(feature = "physics3d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "test-only code: boolean conditions are compared with assert_eq! so the failure message names the value"
)]

use gwen_core::bindings::Engine;
use gwen_core::physics3d::Physics3DError;

const ALL: u32 = 0xFFFF_FFFF;
const MAX_WORLD_EXTENT: f32 = 1.0e7;
const DT: f32 = 1.0 / 60.0;
const DYNAMIC: u8 = 1;
const GRAVITY_Y: f32 = -9.81;

/// `(x, y, z)` of a body.
type Pose = (f32, f32, f32);

fn core<T>(result: Result<T, gwen_core::CoreError>) -> Result<T, Physics3DError> {
    result.map_err(Physics3DError::Core)
}

/// An engine with a registered component and no 3D world yet.
fn bare_engine() -> Result<(Engine, u32), Physics3DError> {
    let mut engine = core(Engine::new(16))?;
    let type_id = core(engine.register_component(&[0]))?;
    Ok((engine, type_id))
}

fn world(gravity_y: f32) -> Result<(Engine, u32), Physics3DError> {
    let (mut engine, type_id) = bare_engine()?;
    engine.physics3d_init(0.0, gravity_y, 0.0, 16);
    Ok((engine, type_id))
}

/// A dynamic box of half-extent 0.5 in `slot`, moving at `velocity`.
fn add_body(
    engine: &mut Engine,
    slot: u32,
    at: Pose,
    velocity: Pose,
) -> Result<(), Physics3DError> {
    engine.physics3d_add_body(slot, at.0, at.1, at.2, DYNAMIC, 1.0, 0.0, 0.0)?;
    engine.physics3d_add_box_collider(
        slot,
        0.5,
        0.5,
        0.5,
        0.0,
        0.0,
        0.0,
        false,
        0.0,
        0.0,
        ALL,
        ALL,
        slot + 1,
        None,
        None,
    )?;
    engine.physics3d_set_linear_velocity(slot, velocity.0, velocity.1, velocity.2, 0)?;
    Ok(())
}

/// A live entity, with a component row when `row`. Returns `(index, generation)`.
fn entity(engine: &mut Engine, type_id: u32, row: bool) -> Result<(u32, u32), Physics3DError> {
    let id = core(engine.create_entity())?;
    let (index, generation) = (id.index(), id.generation());
    if row {
        assert_eq!(
            core(engine.add_component(index, generation, type_id, &[0; 4]))?,
            true,
            "the row of slot {index} was refused"
        );
    }
    Ok((index, generation))
}

/// An entity with a row and a dynamic body at `at`.
fn bodied(
    engine: &mut Engine,
    type_id: u32,
    at: Pose,
    velocity: Pose,
) -> Result<(u32, u32), Physics3DError> {
    let (index, generation) = entity(engine, type_id, true)?;
    add_body(engine, index, at, velocity)?;
    Ok((index, generation))
}

fn sleep(engine: &mut Engine, id: (u32, u32), dormant: bool) -> Result<bool, Physics3DError> {
    core(engine.set_entity_dormant(id.0, id.1, dormant))
}

fn pose_of(engine: &Engine, slot: u32) -> Result<Pose, Physics3DError> {
    let state = engine.physics3d_get_body_state(slot)?;
    assert_eq!(state.len(), 13, "state for slot {slot}");
    Ok((state[0], state[1], state[2]))
}

fn velocity_of(engine: &Engine, slot: u32) -> Result<Pose, Physics3DError> {
    let velocity = engine.physics3d_get_linear_velocity(slot)?;
    assert_eq!(velocity.len(), 3, "velocity for slot {slot}");
    Ok((velocity[0], velocity[1], velocity[2]))
}

fn steps(engine: &mut Engine, count: u32) -> Result<(), Physics3DError> {
    for _ in 0..count {
        engine.physics3d_step(DT)?;
    }
    Ok(())
}

/// Sleeps `id`, steps, and returns the pose before and after.
fn frozen_pose(engine: &mut Engine, id: (u32, u32)) -> Result<(Pose, Pose), Physics3DError> {
    let before = pose_of(engine, id.0)?;
    assert_eq!(sleep(engine, id, true)?, true, "sleep of slot {}", id.0);
    steps(engine, 5)?;
    Ok((before, pose_of(engine, id.0)?))
}

#[test]
fn guard_disabled_body_stays_disabled_after_sleep_and_wake() -> Result<(), Physics3DError> {
    let (mut engine, type_id) = world(GRAVITY_Y)?;
    let guarded = bodied(
        &mut engine,
        type_id,
        (MAX_WORLD_EXTENT.next_up(), 0.0, 0.0),
        (0.0, 0.0, 0.0),
    )?;
    let sibling = bodied(&mut engine, type_id, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    steps(&mut engine, 1)?;
    assert_eq!(
        engine.physics3d_is_body_enabled(guarded.0),
        false,
        "the step guard left the out-of-bounds body enabled"
    );

    assert_eq!(sleep(&mut engine, guarded, true)?, true);
    let (before, asleep) = frozen_pose(&mut engine, sibling)?;
    assert_eq!(
        (asleep, engine.physics3d_is_body_enabled(sibling.0)),
        (before, false),
        "the sleeping sibling moved or stayed enabled"
    );

    assert_eq!(sleep(&mut engine, guarded, false)?, true);
    assert_eq!(sleep(&mut engine, sibling, false)?, true);
    // Read before any step: a step would disable an out-of-bounds body again.
    assert_eq!(
        engine.physics3d_is_body_enabled(guarded.0),
        false,
        "the wake enabled a body the step guard had disabled"
    );
    steps(&mut engine, 5)?;
    let (_, y, _) = pose_of(&engine, sibling.0)?;
    assert_eq!(
        (engine.physics3d_is_body_enabled(sibling.0), y < before.1),
        (true, true),
        "the woken sibling is enabled and falls again"
    );
    Ok(())
}

#[test]
fn entity_without_body_keeps_result_and_bodied_sibling_freezes() -> Result<(), Physics3DError> {
    let (mut engine, type_id) = world(GRAVITY_Y)?;
    let bare = entity(&mut engine, type_id, true)?;
    let sibling = bodied(&mut engine, type_id, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;

    assert_eq!(
        sleep(&mut engine, bare, true)?,
        true,
        "a row with no body is still Ok(true)"
    );
    let (before, asleep) = frozen_pose(&mut engine, sibling)?;
    assert_eq!(
        (asleep, engine.physics3d_is_body_enabled(sibling.0)),
        (before, false),
        "the bodied sibling of the same world is not frozen"
    );
    assert_eq!(sleep(&mut engine, bare, false)?, true);
    assert_eq!(sleep(&mut engine, sibling, false)?, true);
    assert_eq!(engine.physics3d_is_body_enabled(sibling.0), true);
    Ok(())
}

#[test]
fn slot_reuse_after_dormant_removal_stays_guard_disabled() -> Result<(), Physics3DError> {
    let (mut engine, type_id) = world(GRAVITY_Y)?;
    let owner = bodied(&mut engine, type_id, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    let (before, asleep) = frozen_pose(&mut engine, owner)?;
    assert_eq!(
        (asleep, engine.physics3d_is_body_enabled(owner.0)),
        (before, false),
        "the body of the sleeping entity is not frozen"
    );

    assert_eq!(engine.physics3d_remove_body(owner.0)?, true);
    add_body(
        &mut engine,
        owner.0,
        (MAX_WORLD_EXTENT.next_up(), 0.0, 0.0),
        (0.0, 0.0, 0.0),
    )?;
    steps(&mut engine, 1)?;
    assert_eq!(
        engine.physics3d_is_body_enabled(owner.0),
        false,
        "the step guard left the new out-of-bounds body enabled"
    );

    assert_eq!(sleep(&mut engine, owner, false)?, true);
    // Read before any step: a step would disable an out-of-bounds body again.
    assert_eq!(
        engine.physics3d_is_body_enabled(owner.0),
        false,
        "the wake enabled the guard-disabled body of a reused slot"
    );
    Ok(())
}

#[test]
fn double_sleep_then_wake_enables_once_with_velocity_kept() -> Result<(), Physics3DError> {
    let (mut engine, type_id) = world(0.0)?;
    let id = bodied(&mut engine, type_id, (0.0, 0.0, 0.0), (3.0, 0.0, 0.0))?;
    let velocity = velocity_of(&engine, id.0)?;
    assert_eq!(velocity, (3.0, 0.0, 0.0), "the initial velocity");

    assert_eq!(sleep(&mut engine, id, true)?, true);
    steps(&mut engine, 1)?;
    assert_eq!(sleep(&mut engine, id, true)?, true);
    steps(&mut engine, 1)?;
    assert_eq!(
        (
            pose_of(&engine, id.0)?,
            engine.physics3d_is_body_enabled(id.0)
        ),
        ((0.0, 0.0, 0.0), false),
        "two sleeps: the body is still and disabled"
    );

    assert_eq!(sleep(&mut engine, id, false)?, true);
    assert_eq!(
        engine.physics3d_is_body_enabled(id.0),
        true,
        "one wake enables the body"
    );
    steps(&mut engine, 1)?;
    let (x, _, _) = pose_of(&engine, id.0)?;
    assert_eq!(x > 0.0, true, "the woken body moves: x is {x}");
    assert_eq!(
        velocity_of(&engine, id.0)?,
        velocity,
        "the velocity before the first sleep"
    );
    Ok(())
}

#[test]
fn two_engines_sleep_on_a_leaves_b_moving() -> Result<(), Physics3DError> {
    let (mut a, type_a) = world(GRAVITY_Y)?;
    let (mut b, type_b) = world(GRAVITY_Y)?;
    let body_a = bodied(&mut a, type_a, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    let body_b = bodied(&mut b, type_b, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    assert_eq!(body_a, body_b, "same slot and generation in both engines");

    let (before_a, after_a) = frozen_pose(&mut a, body_a)?;
    steps(&mut b, 5)?;
    let (_, y_b, _) = pose_of(&b, body_b.0)?;
    assert_eq!(
        (
            after_a,
            a.physics3d_is_body_enabled(body_a.0),
            b.physics3d_is_body_enabled(body_b.0),
            y_b < 100.0
        ),
        (before_a, false, true, true),
        "A is still, B falls"
    );
    Ok(())
}

#[test]
fn stale_generation_or_no_row_does_not_freeze_the_live_body() -> Result<(), Physics3DError> {
    let (mut engine, type_id) = world(GRAVITY_Y)?;
    let frozen = bodied(&mut engine, type_id, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    let old = bodied(&mut engine, type_id, (20.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    let (before, asleep) = frozen_pose(&mut engine, frozen)?;
    assert_eq!(
        (asleep, engine.physics3d_is_body_enabled(frozen.0)),
        (before, false),
        "the right generation freezes its body"
    );

    // Slot reuse: destroy, remove the old body, recreate on the same slot, add the live body.
    assert_eq!(engine.physics3d_remove_body(old.0)?, true);
    assert_eq!(core(engine.delete_entity(old.0, old.1))?, true);
    let live = entity(&mut engine, type_id, true)?;
    assert_eq!(live.0, old.0, "the new entity reuses the slot");
    assert_eq!(live.1 == old.1, false, "the generation moved on");
    add_body(&mut engine, live.0, (20.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    assert_eq!(
        sleep(&mut engine, old, true)?,
        false,
        "the stale generation is Ok(false)"
    );

    // An entity with no row.
    let bare = entity(&mut engine, type_id, false)?;
    add_body(&mut engine, bare.0, (40.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    assert_eq!(
        sleep(&mut engine, bare, true)?,
        false,
        "no row is Ok(false)"
    );

    steps(&mut engine, 5)?;
    let (_, live_y, _) = pose_of(&engine, live.0)?;
    let (_, bare_y, _) = pose_of(&engine, bare.0)?;
    assert_eq!(
        (
            engine.physics3d_is_body_enabled(live.0),
            live_y < 100.0,
            engine.physics3d_is_body_enabled(bare.0),
            bare_y < 100.0
        ),
        (true, true, true, true),
        "the live bodies keep moving"
    );
    Ok(())
}

#[test]
fn sleep_before_world_init_keeps_result_and_leaves_no_record() -> Result<(), Physics3DError> {
    let (mut engine, type_id) = bare_engine()?;
    let id = entity(&mut engine, type_id, true)?;
    assert_eq!(
        sleep(&mut engine, id, true)?,
        true,
        "a sleep before physics3d_init is still Ok(true)"
    );
    assert_eq!(
        sleep(&mut engine, id, false)?,
        true,
        "a wake before physics3d_init is still Ok(true)"
    );

    engine.physics3d_init(0.0, GRAVITY_Y, 0.0, 16);
    add_body(&mut engine, id.0, (0.0, 100.0, 0.0), (0.0, 0.0, 0.0))?;
    let (before, asleep) = frozen_pose(&mut engine, id)?;
    assert_eq!(
        (asleep, engine.physics3d_is_body_enabled(id.0)),
        (before, false),
        "a body added after the early sleep is not frozen"
    );
    Ok(())
}

/// The three calls that give a force or a torque, with the point above a body at the origin.
const PUSHES: [&str; 3] = ["force", "torque", "force at point"];

fn push(engine: &mut Engine, slot: u32, kind: &str) -> Result<bool, Physics3DError> {
    match kind {
        "force" => engine.physics3d_add_force(slot, 10.0, 0.0, 0.0),
        "torque" => engine.physics3d_add_torque(slot, 0.0, 10.0, 0.0),
        _ => engine.physics3d_add_force_at_point(slot, 10.0, 0.0, 0.0, 0.0, 1.0, 0.0),
    }
}

/// Whether the body has no linear and no angular velocity.
fn is_still(engine: &Engine, slot: u32) -> Result<bool, Physics3DError> {
    let linear = engine.physics3d_get_linear_velocity(slot)?;
    let angular = engine.physics3d_get_angular_velocity(slot)?;
    assert_eq!((linear.len(), angular.len()), (3, 3), "slot {slot}");
    Ok(linear.iter().chain(&angular).all(|v| v.abs() <= 1.0e-4))
}

/// A still body at the origin of a world without gravity.
fn still_body() -> Result<(Engine, (u32, u32)), Physics3DError> {
    let (mut engine, type_id) = world(0.0)?;
    let id = bodied(&mut engine, type_id, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0))?;
    Ok((engine, id))
}

#[test]
fn a_freeze_drops_pending_forces() -> Result<(), Physics3DError> {
    for kind in PUSHES {
        let (mut engine, id) = still_body()?;
        assert_eq!(push(&mut engine, id.0, kind)?, true);
        assert_eq!(sleep(&mut engine, id, true)?, true);
        assert_eq!(sleep(&mut engine, id, false)?, true);
        steps(&mut engine, 1)?;
        assert_eq!(is_still(&engine, id.0)?, true, "{kind} outlived the freeze");
        // The thawed body takes a new call.
        assert_eq!(push(&mut engine, id.0, kind)?, true);
        steps(&mut engine, 1)?;
        assert_eq!(is_still(&engine, id.0)?, false, "{kind} after the thaw");
    }
    Ok(())
}

#[test]
fn a_frozen_body_takes_no_force() -> Result<(), Physics3DError> {
    for kind in PUSHES {
        let (mut engine, id) = still_body()?;
        assert_eq!(sleep(&mut engine, id, true)?, true);
        assert_eq!(push(&mut engine, id.0, kind)?, true, "{kind} was refused");
        assert_eq!(sleep(&mut engine, id, false)?, true);
        steps(&mut engine, 1)?;
        assert_eq!(
            is_still(&engine, id.0)?,
            true,
            "{kind} pushed after the thaw"
        );
    }
    Ok(())
}
