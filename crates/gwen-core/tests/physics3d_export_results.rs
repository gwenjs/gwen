//! Observable physics3d world, body and force export behaviour through `Engine`.
//!
//! Native only. Run with `--features physics3d`. Every case reaches the exports
//! through the public `Engine` methods that JavaScript calls.

#![cfg(feature = "physics3d")]

use gwen_core::bindings::Engine;
use gwen_core::physics3d::{Physics3DError, PhysicsWorld3D};
use std::cmp::Ordering;

const NOT_INITIALIZED: &str = "PHYSICS3D:NOT_INITIALIZED";
const BODY_NOT_FOUND: &str = "PHYSICS3D:BODY_NOT_FOUND";
const BODY_ALREADY_EXISTS: &str = "PHYSICS3D:BODY_ALREADY_EXISTS";
const INVALID_BODY_KIND: &str = "PHYSICS3D:INVALID_BODY_KIND";

const ALL_BITS: u32 = 0xFFFF_FFFF;

fn engine() -> Result<Engine, Physics3DError> {
    Engine::new(8).map_err(Physics3DError::Core)
}

fn init(engine: &mut Engine) {
    engine.physics3d_init(0.0, 0.0, 0.0, 8);
}

fn code<T>(result: Result<T, Physics3DError>) -> &'static str {
    match result {
        Ok(_) => "OK",
        Err(err) => err.code(),
    }
}

/// Add a body at `(x, 2, 3)` with mass 1 and no damping.
fn add(engine: &mut Engine, slot: u32, x: f32, kind: u8) -> Result<bool, Physics3DError> {
    engine.physics3d_add_body(slot, x, 2.0, 3.0, kind, 1.0, 0.0, 0.0)
}

/// Every export name paired with the code it returned (`"OK"` on success).
type Outcomes = Vec<(&'static str, &'static str)>;

fn all_equal_to(outcomes: &Outcomes, expected: &'static str) -> Outcomes {
    outcomes.iter().map(|(name, _)| (*name, expected)).collect()
}

/// Call every converted slot-addressed export on `slot`, except the Vec getters.
fn call_slot_exports(engine: &mut Engine, slot: u32) -> Outcomes {
    vec![
        ("remove_body", code(engine.physics3d_remove_body(slot))),
        (
            "set_body_state",
            code(engine.physics3d_set_body_state(
                slot, 1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
            )),
        ),
        (
            "set_linear_velocity",
            code(engine.physics3d_set_linear_velocity(slot, 1.0, 0.0, 0.0, 0)),
        ),
        (
            "set_angular_velocity",
            code(engine.physics3d_set_angular_velocity(slot, 1.0, 0.0, 0.0, 0)),
        ),
        (
            "apply_impulse",
            code(engine.physics3d_apply_impulse(slot, 1.0, 0.0, 0.0)),
        ),
        (
            "apply_angular_impulse",
            code(engine.physics3d_apply_angular_impulse(slot, 1.0, 0.0, 0.0)),
        ),
        (
            "set_kinematic_position",
            code(engine.physics3d_set_kinematic_position(slot, 1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0)),
        ),
        (
            "add_force",
            code(engine.physics3d_add_force(slot, 1.0, 0.0, 0.0)),
        ),
        (
            "add_torque",
            code(engine.physics3d_add_torque(slot, 1.0, 0.0, 0.0)),
        ),
        (
            "add_force_at_point",
            code(engine.physics3d_add_force_at_point(slot, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0)),
        ),
        (
            "set_gravity_scale",
            code(engine.physics3d_set_gravity_scale(slot, 0.5)),
        ),
        (
            "get_gravity_scale",
            code(engine.physics3d_get_gravity_scale(slot)),
        ),
        (
            "set_ccd_enabled",
            code(engine.physics3d_set_ccd_enabled(slot, true)),
        ),
        (
            "lock_translations",
            code(engine.physics3d_lock_translations(slot, true, false, false)),
        ),
        (
            "lock_rotations",
            code(engine.physics3d_lock_rotations(slot, true, false, false)),
        ),
        (
            "set_body_sleeping",
            code(engine.physics3d_set_body_sleeping(slot, true)),
        ),
        (
            "is_body_sleeping",
            code(engine.physics3d_is_body_sleeping(slot)),
        ),
        (
            "set_body_solver_iterations",
            code(engine.physics3d_set_body_solver_iterations(slot, 4)),
        ),
        (
            "set_body_kind",
            code(engine.physics3d_set_body_kind(slot, 1)),
        ),
        ("get_body_kind", code(engine.physics3d_get_body_kind(slot))),
        (
            "get_sensor_state",
            code(engine.physics3d_get_sensor_state(slot, 1)),
        ),
        (
            "update_sensor_state",
            code(engine.physics3d_update_sensor_state(slot, 1, true, 1)),
        ),
    ]
}

/// Call every converted export that needs only a world, plus the Vec getters.
fn call_world_exports(engine: &mut Engine) -> Outcomes {
    vec![
        ("step", code(engine.physics3d_step(0.016))),
        ("set_quality", code(engine.physics3d_set_quality(2))),
        (
            "set_event_coalescing",
            code(engine.physics3d_set_event_coalescing(true)),
        ),
        ("wake_all", code(engine.physics3d_wake_all())),
        ("consume_events", code(engine.physics3d_consume_events())),
        ("has_body", code(engine.physics3d_has_body(1))),
        (
            "add_body",
            code(engine.physics3d_add_body(1, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0)),
        ),
        ("get_body_state", code(engine.physics3d_get_body_state(1))),
        (
            "get_linear_velocity",
            code(engine.physics3d_get_linear_velocity(1)),
        ),
        (
            "get_angular_velocity",
            code(engine.physics3d_get_angular_velocity(1)),
        ),
        (
            "cast_ray",
            code(engine.physics3d_cast_ray(
                0.0, 5.0, 0.0, 0.0, -1.0, 0.0, 100.0, ALL_BITS, ALL_BITS, true, NONE,
            )),
        ),
        (
            "cast_shape",
            code(engine.physics3d_cast_shape(
                0.0, 5.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 0.0, 1, 0.5, 0.0, 0.0, 100.0,
                ALL_BITS, ALL_BITS, NONE,
            )),
        ),
        (
            "project_point",
            code(engine.physics3d_project_point(0.0, 5.0, 0.0, ALL_BITS, ALL_BITS, true)),
        ),
    ]
}

#[test]
fn every_converted_export_without_a_world_returns_not_initialized() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    let mut outcomes = call_world_exports(&mut engine);
    outcomes.extend(call_slot_exports(&mut engine, 1));
    assert_eq!(outcomes.len(), 35);
    let expected = all_equal_to(&outcomes, NOT_INITIALIZED);
    assert_eq!(outcomes, expected);
    init(&mut engine);
    assert_eq!(engine.physics3d_has_body(1), Ok(false));
    Ok(())
}

#[test]
fn every_slot_export_on_a_missing_body_returns_body_not_found() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 2, 7.0, 1)?;
    let before = engine.physics3d_get_body_state(2)?;
    let outcomes = call_slot_exports(&mut engine, 1);
    assert_eq!(outcomes.len(), 22);
    let expected = all_equal_to(&outcomes, BODY_NOT_FOUND);
    assert_eq!(outcomes, expected);
    assert_eq!(engine.physics3d_has_body(1), Ok(false));
    assert_eq!(engine.physics3d_get_body_state(2)?, before);
    Ok(())
}

#[test]
fn state_and_velocity_getters_on_a_missing_body_return_an_empty_vec() -> Result<(), Physics3DError>
{
    let mut engine = engine()?;
    init(&mut engine);
    assert_eq!(engine.physics3d_get_body_state(1)?, Vec::<f32>::new());
    assert_eq!(engine.physics3d_get_linear_velocity(1)?, Vec::<f32>::new());
    assert_eq!(engine.physics3d_get_angular_velocity(1)?, Vec::<f32>::new());
    assert_eq!(engine.physics3d_has_body(1), Ok(false));
    Ok(())
}

#[test]
fn second_add_body_returns_already_exists_and_keeps_the_first_body() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    assert_eq!(add(&mut engine, 1, 3.0, 0), Ok(true));
    let before = engine.physics3d_get_body_state(1)?;
    let second = engine.physics3d_add_body(1, 9.0, 9.0, 9.0, 1, 5.0, 0.0, 0.0);
    assert_eq!(code(second), BODY_ALREADY_EXISTS);
    assert_eq!(engine.physics3d_get_body_state(1)?, before);
    assert_eq!(engine.physics3d_get_body_kind(1)?, 0);
    Ok(())
}

#[test]
fn add_body_with_an_unknown_kind_returns_invalid_body_kind_and_inserts_nothing(
) -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    assert_eq!(code(add(&mut engine, 1, 1.0, 3)), INVALID_BODY_KIND);
    assert_eq!(code(add(&mut engine, 1, 1.0, 255)), INVALID_BODY_KIND);
    assert_eq!(engine.physics3d_has_body(1), Ok(false));
    assert_eq!(engine.physics3d_get_body_state(1)?, Vec::<f32>::new());
    Ok(())
}

#[test]
fn add_body_accepts_kinds_zero_one_and_two() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    for kind in 0..=2_u8 {
        let slot = u32::from(kind);
        assert_eq!(add(&mut engine, slot, 1.0, kind), Ok(true));
        assert_eq!(engine.physics3d_get_body_kind(slot)?, kind);
    }
    let state = engine.physics3d_get_body_state(1)?;
    assert_eq!(&state[0..3], &[1.0, 2.0, 3.0]);
    Ok(())
}

#[test]
fn set_body_kind_with_an_unknown_kind_returns_invalid_body_kind_and_keeps_the_kind(
) -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 1.0, 0)?;
    assert_eq!(
        code(engine.physics3d_set_body_kind(1, 9)),
        INVALID_BODY_KIND
    );
    assert_eq!(engine.physics3d_get_body_kind(1)?, 0);
    assert_eq!(engine.physics3d_set_body_kind(1, 2), Ok(true));
    assert_eq!(engine.physics3d_get_body_kind(1)?, 2);
    Ok(())
}

#[test]
fn remove_body_returns_true_then_body_not_found() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 1.0, 1)?;
    assert_eq!(engine.physics3d_remove_body(1), Ok(true));
    assert_eq!(engine.physics3d_has_body(1), Ok(false));
    assert_eq!(code(engine.physics3d_remove_body(1)), BODY_NOT_FOUND);
    Ok(())
}

#[test]
fn set_body_state_round_trips_through_get_body_state() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 0.0, 1)?;
    let written = engine.physics3d_set_body_state(
        1, 4.0, 5.0, 6.0, 0.0, 0.0, 0.0, 1.0, 1.0, 2.0, 3.0, 0.25, 0.5, 0.75,
    )?;
    assert_eq!(u8::from(written), 1);
    assert_eq!(
        engine.physics3d_get_body_state(1)?,
        vec![4.0, 5.0, 6.0, 0.0, 0.0, 0.0, 1.0, 1.0, 2.0, 3.0, 0.25, 0.5, 0.75]
    );
    Ok(())
}

#[test]
fn velocity_setters_return_true_and_the_getters_read_the_values() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 0.0, 1)?;
    assert_eq!(
        engine.physics3d_set_linear_velocity(1, 3.0, 4.0, 5.0, 0),
        Ok(true)
    );
    assert_eq!(
        engine.physics3d_set_angular_velocity(1, 0.5, 0.0, -0.5, 0),
        Ok(true)
    );
    assert_eq!(
        engine.physics3d_get_linear_velocity(1)?,
        vec![3.0, 4.0, 5.0]
    );
    assert_eq!(
        engine.physics3d_get_angular_velocity(1)?,
        vec![0.5, 0.0, -0.5]
    );
    Ok(())
}

#[test]
fn apply_impulse_returns_true_and_raises_the_velocity() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 0.0, 1)?;
    // Rapier computes the mass properties on the first step.
    engine.physics3d_step(0.016)?;
    assert_eq!(engine.physics3d_apply_impulse(1, 2.0, 0.0, 0.0), Ok(true));
    let velocity = engine.physics3d_get_linear_velocity(1)?;
    assert_eq!(
        velocity[0].partial_cmp(&0.0),
        Some(Ordering::Greater),
        "impulse must raise vx, got {velocity:?}"
    );
    Ok(())
}

#[test]
fn gravity_scale_sleeping_locks_and_forces_return_true() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 0.0, 1)?;
    assert_eq!(engine.physics3d_get_gravity_scale(1)?, 1.0);
    assert_eq!(engine.physics3d_set_gravity_scale(1, 0.25), Ok(true));
    assert_eq!(engine.physics3d_get_gravity_scale(1)?, 0.25);
    assert_eq!(
        engine.physics3d_lock_translations(1, true, false, true),
        Ok(true)
    );
    assert_eq!(
        engine.physics3d_lock_rotations(1, true, true, true),
        Ok(true)
    );
    assert_eq!(engine.physics3d_add_force(1, 1.0, 0.0, 0.0), Ok(true));
    assert_eq!(engine.physics3d_add_torque(1, 0.0, 1.0, 0.0), Ok(true));
    assert_eq!(
        engine.physics3d_add_force_at_point(1, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0),
        Ok(true)
    );
    assert_eq!(
        engine.physics3d_apply_angular_impulse(1, 0.0, 1.0, 0.0),
        Ok(true)
    );
    assert_eq!(engine.physics3d_set_body_solver_iterations(1, 4), Ok(true));
    assert_eq!(engine.physics3d_set_body_sleeping(1, true), Ok(true));
    assert_eq!(engine.physics3d_is_body_sleeping(1), Ok(true));
    assert_eq!(engine.physics3d_set_body_sleeping(1, false), Ok(true));
    assert_eq!(engine.physics3d_is_body_sleeping(1), Ok(false));
    Ok(())
}

#[test]
fn set_kinematic_position_returns_true_and_the_next_step_reaches_it() -> Result<(), Physics3DError>
{
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 0.0, 2)?;
    assert_eq!(
        engine.physics3d_set_kinematic_position(1, 5.0, 6.0, 7.0, 0.0, 0.0, 0.0, 1.0),
        Ok(true)
    );
    engine.physics3d_step(0.016)?;
    let state = engine.physics3d_get_body_state(1)?;
    assert_eq!(&state[0..3], &[5.0, 6.0, 7.0]);
    Ok(())
}

#[test]
fn step_with_a_world_applies_gravity() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    engine.physics3d_init(0.0, -10.0, 0.0, 8);
    add(&mut engine, 1, 0.0, 1)?;
    engine.physics3d_step(0.1)?;
    let state = engine.physics3d_get_body_state(1)?;
    assert_eq!(
        state[1].partial_cmp(&2.0),
        Some(Ordering::Less),
        "y must fall below 2.0, got {}",
        state[1]
    );
    Ok(())
}

#[test]
fn world_setters_and_consume_events_return_ok_with_a_world() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    engine.physics3d_set_quality(3)?;
    engine.physics3d_set_event_coalescing(true)?;
    engine.physics3d_wake_all()?;
    engine.physics3d_consume_events()?;
    assert_eq!(engine.physics3d_get_collision_event_count(), 0);
    Ok(())
}

#[test]
fn event_getters_without_a_world_return_zero() -> Result<(), Physics3DError> {
    let engine = engine()?;
    assert_eq!(engine.physics3d_get_collision_event_count(), 0);
    assert_eq!(engine.physics3d_get_collision_events_ptr(), 0);
    Ok(())
}

#[test]
fn an_overflow_keeps_the_count_at_1024() -> Result<(), Physics3DError> {
    let mut engine = Engine::new(64).map_err(Physics3DError::Core)?;
    engine.physics3d_init(0.0, 0.0, 0.0, 64);
    // 46 sensors on one spot: 46 * 45 / 2 = 1035 pairs start in the first step.
    for slot in 0..46 {
        engine.physics3d_add_body(slot, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0)?;
        engine.physics3d_add_box_collider(
            slot, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, true, 0.5, 0.0, ALL_BITS, ALL_BITS, 0, None, None,
        )?;
    }
    engine.physics3d_step(1.0 / 60.0)?;
    assert_eq!(engine.physics3d_get_collision_event_count(), 1024);
    engine.physics3d_consume_events()?;
    assert_eq!(engine.physics3d_get_collision_event_count(), 0);
    Ok(())
}

#[test]
fn sensor_state_round_trips_for_a_registered_body() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, 0.0, 1)?;
    assert_eq!(engine.physics3d_get_sensor_state(1, 5)?, 0);
    engine.physics3d_update_sensor_state(1, 5, true, 3)?;
    assert_eq!(engine.physics3d_get_sensor_state(1, 5)?, (1_u64 << 32) | 3);
    Ok(())
}

#[test]
fn update_sensor_state_on_a_missing_body_records_nothing() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    let refused = engine.physics3d_update_sensor_state(1, 5, true, 3);
    assert_eq!(code(refused), BODY_NOT_FOUND);
    add(&mut engine, 1, 0.0, 1)?;
    assert_eq!(engine.physics3d_get_sensor_state(1, 5)?, 0);
    Ok(())
}

#[test]
fn queries_return_the_miss_array_and_hit_arrays() -> Result<(), Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    let miss = engine.physics3d_cast_ray(
        0.0, 8.0, 3.0, 0.0, -1.0, 0.0, 100.0, ALL_BITS, ALL_BITS, true, NONE,
    )?;
    assert_eq!(miss, vec![0.0]);
    add(&mut engine, 1, 0.0, 0)?;
    let attached = engine.physics3d_add_box_collider(
        1, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, false, 0.5, 0.0, ALL_BITS, ALL_BITS, 1, None, None,
    )?;
    assert_eq!(u8::from(attached), 1);
    engine.physics3d_step(0.016)?;
    let hit = engine.physics3d_cast_ray(
        0.0, 8.0, 3.0, 0.0, -1.0, 0.0, 100.0, ALL_BITS, ALL_BITS, true, NONE,
    )?;
    assert_eq!(hit.len(), 9);
    assert_eq!(hit[0], 1.0);
    assert_eq!(hit[1], 1.0);
    let projected = engine.physics3d_project_point(0.0, 8.0, 3.0, ALL_BITS, ALL_BITS, true)?;
    assert_eq!(projected.len(), 6);
    assert_eq!(projected[0], 1.0);
    let swept = engine.physics3d_cast_shape(
        0.0, 8.0, 3.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 0.0, 1, 0.25, 0.0, 0.0, 100.0, ALL_BITS,
        ALL_BITS, NONE,
    )?;
    assert_eq!(swept.len(), 15);
    let far = engine.physics3d_cast_ray(
        50.0, 8.0, 3.0, 0.0, -1.0, 0.0, 100.0, ALL_BITS, ALL_BITS, true, NONE,
    )?;
    assert_eq!(far, vec![0.0]);
    Ok(())
}

// ── The body a cast or an overlap skips ──────────────────────────────────────

/// The `ignore` value that skips nothing.
const NONE: u32 = u32::MAX;

/// Entity slot and distance of a hit; `None` on a miss.
type Hit = Option<(f32, f32)>;

fn hit_of(row: &[f32]) -> Hit {
    match row {
        [_, entity, distance, ..] => Some((*entity, *distance)),
        _ => None,
    }
}

/// The slot and the distance, to a hundredth.
fn assert_hit(hit: Hit, slot: u32, distance: f32) {
    let hundredths = |d: f32| (d * 100.0).round();
    assert_eq!(
        hit.map(|(entity, d)| (entity, hundredths(d))),
        Some((slot as f32, hundredths(distance))),
        "{hit:?}"
    );
}

/// A fixed body at `(x, 2, 3)` with a box of half size 0.5.
fn add_box(engine: &mut Engine, slot: u32, x: f32) -> Result<(), Physics3DError> {
    add(engine, slot, x, 0)?;
    engine.physics3d_add_box_collider(
        slot, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, false, 0.5, 0.0, ALL_BITS, ALL_BITS, 1, None, None,
    )?;
    Ok(())
}

/// A stepped engine with one box per `(slot, x)`.
fn engine_with_boxes(boxes: &[(u32, f32)]) -> Result<Engine, Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    for &(slot, x) in boxes {
        add_box(&mut engine, slot, x)?;
    }
    engine.physics3d_step(0.016)?;
    Ok(engine)
}

/// A ray along +x from `(0, 2, 3)`, inside a box at x = 0.
fn ray(engine: &Engine, ignore: u32) -> Result<Hit, Physics3DError> {
    let row = engine.physics3d_cast_ray(
        0.0, 2.0, 3.0, 1.0, 0.0, 0.0, 100.0, ALL_BITS, ALL_BITS, true, ignore,
    )?;
    Ok(hit_of(&row))
}

/// A ball of radius 0.25 cast along +x from `(0, 2, 3)`.
fn sweep(engine: &Engine, ignore: u32) -> Result<Hit, Physics3DError> {
    let row = engine.physics3d_cast_shape(
        0.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1, 0.25, 0.0, 0.0, 100.0, ALL_BITS,
        ALL_BITS, ignore,
    )?;
    Ok(hit_of(&row))
}

/// The same scene without the engine: `physics3d_overlap_shape` writes through a `u32`
/// pointer, which a 64-bit host cannot pass.
fn world_with_boxes(boxes: &[(u32, f32)]) -> Result<PhysicsWorld3D, Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    for &(slot, x) in boxes {
        world.add_body(slot, x, 2.0, 3.0, 0, 1.0, 0.0, 0.0);
        add_world_box(&mut world, slot, 0.0, 1)?;
    }
    world.step(0.016)?;
    Ok(world)
}

fn add_world_box(
    world: &mut PhysicsWorld3D,
    slot: u32,
    offset_x: f32,
    collider_id: u32,
) -> Result<(), Physics3DError> {
    world.add_box_collider(
        slot,
        0.5,
        0.5,
        0.5,
        offset_x,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        ALL_BITS,
        ALL_BITS,
        collider_id,
    )
}

/// The sorted slots a box spanning x = -10 to 10 writes into `N` places.
fn overlap<const N: usize>(world: &PhysicsWorld3D, ignore: u32) -> Vec<u32> {
    let mut out = [0; N];
    let count = world.overlap_shape(
        0.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 0, 10.0, 0.5, 0.5, ALL_BITS, ALL_BITS, &mut out, ignore,
    );
    let mut slots: Vec<u32> = out.into_iter().take(count as usize).collect();
    slots.sort_unstable();
    slots
}

/// The near box holds the origin of the casts; the far one is 4.5 units away.
const NEAR_AND_FAR: [(u32, f32); 2] = [(1, 0.0), (2, 5.0)];

#[test]
fn cast_ray_skips_the_ignored_body_and_hits_the_one_behind() -> Result<(), Physics3DError> {
    let engine = engine_with_boxes(&NEAR_AND_FAR)?;
    assert_hit(ray(&engine, NONE)?, 1, 0.0);
    assert_hit(ray(&engine, 1)?, 2, 4.5);
    Ok(())
}

#[test]
fn cast_shape_skips_the_ignored_body_and_hits_the_one_behind() -> Result<(), Physics3DError> {
    let engine = engine_with_boxes(&NEAR_AND_FAR)?;
    assert_hit(sweep(&engine, NONE)?, 1, 0.0);
    assert_hit(sweep(&engine, 1)?, 2, 4.25);
    Ok(())
}

#[test]
fn overlap_shape_leaves_out_the_ignored_body() -> Result<(), Physics3DError> {
    let world = world_with_boxes(&[(1, 0.0), (2, 2.0), (3, 4.0)])?;
    assert_eq!(overlap::<8>(&world, NONE), vec![1, 2, 3]);
    assert_eq!(overlap::<8>(&world, 2), vec![1, 3]);
    Ok(())
}

#[test]
fn an_ignore_slot_with_no_body_skips_nothing() -> Result<(), Physics3DError> {
    let boxes = [(1, 0.0), (2, 5.0), (3, -5.0)];
    let mut engine = engine_with_boxes(&boxes)?;
    engine.physics3d_remove_body(3)?;
    engine.physics3d_step(0.016)?;
    let mut world = world_with_boxes(&boxes)?;
    world.remove_body(3);
    world.step(0.016)?;
    // None, a slot never used, the first slot past the capacity of 8, a removed body.
    for ignore in [NONE, 0, 8, 3] {
        assert_hit(ray(&engine, ignore)?, 1, 0.0);
        assert_hit(sweep(&engine, ignore)?, 1, 0.0);
        assert_eq!(overlap::<8>(&world, ignore), vec![1, 2], "ignore {ignore}");
    }
    Ok(())
}

#[test]
fn a_body_at_slot_u32_max_is_still_found_when_ignore_is_u32_max() -> Result<(), Physics3DError> {
    let boxes = [(u32::MAX, 0.0), (2, 5.0)];
    let engine = engine_with_boxes(&boxes)?;
    let world = world_with_boxes(&boxes)?;
    assert_hit(ray(&engine, NONE)?, u32::MAX, 0.0);
    assert_hit(sweep(&engine, NONE)?, u32::MAX, 0.0);
    assert_eq!(overlap::<8>(&world, NONE), vec![2, u32::MAX]);
    Ok(())
}

#[test]
fn an_ignored_body_with_two_colliders_is_skipped_whole() -> Result<(), Physics3DError> {
    let mut engine = engine_with_boxes(&NEAR_AND_FAR)?;
    engine.physics3d_add_box_collider(
        1, 0.5, 0.5, 0.5, 2.0, 0.0, 0.0, false, 0.5, 0.0, ALL_BITS, ALL_BITS, 2, None, None,
    )?;
    engine.physics3d_step(0.016)?;
    let mut world = world_with_boxes(&NEAR_AND_FAR)?;
    add_world_box(&mut world, 1, 2.0, 2)?;
    world.step(0.016)?;
    assert_hit(ray(&engine, 1)?, 2, 4.5);
    assert_hit(sweep(&engine, 1)?, 2, 4.25);
    assert_eq!(overlap::<8>(&world, 1), vec![2]);
    Ok(())
}

#[test]
fn the_ignored_body_takes_no_place_in_the_overlap_limit() -> Result<(), Physics3DError> {
    let world = world_with_boxes(&[(1, 0.0), (2, 2.0), (3, 4.0)])?;
    // Each body in turn: one of them is the first the broad phase visits.
    for (ignore, others) in [(1, [2, 3]), (2, [1, 3]), (3, [1, 2])] {
        assert_eq!(
            overlap::<2>(&world, ignore),
            others.to_vec(),
            "ignore {ignore}"
        );
    }
    Ok(())
}

// ── A cast answers in metres for any length of direction ─────────────────────

/// The lengths each direction is given in.
const LENGTHS: [f32; 3] = [1.0, 2.0, 0.5];

const ALONG_X: [f32; 3] = [1.0, 0.0, 0.0];

/// A stepped engine with a flat wall, the body 1, its face at `x - 0.5`.
fn engine_with_wall(x: f32) -> Result<Engine, Physics3DError> {
    let mut engine = engine()?;
    init(&mut engine);
    add(&mut engine, 1, x, 0)?;
    engine.physics3d_add_box_collider(
        1, 0.5, 10.0, 10.0, 0.0, 0.0, 0.0, false, 0.5, 0.0, ALL_BITS, ALL_BITS, 1, None, None,
    )?;
    engine.physics3d_step(0.016)?;
    Ok(engine)
}

/// The row of a ray from `(0, 2, 3)`.
fn wall_ray(
    engine: &Engine,
    [dx, dy, dz]: [f32; 3],
    max_dist: f32,
) -> Result<Vec<f32>, Physics3DError> {
    engine.physics3d_cast_ray(
        0.0, 2.0, 3.0, dx, dy, dz, max_dist, ALL_BITS, ALL_BITS, true, NONE,
    )
}

/// The row of a ball of radius 0.25 cast from `(0, 2, 3)`.
fn wall_ball(
    engine: &Engine,
    [dx, dy, dz]: [f32; 3],
    max_dist: f32,
) -> Result<Vec<f32>, Physics3DError> {
    engine.physics3d_cast_shape(
        0.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, dx, dy, dz, 1, 0.25, 0.0, 0.0, max_dist, ALL_BITS,
        ALL_BITS, NONE,
    )
}

/// The unit vector along `(2, 1, 0.5)`, a direction off every axis.
fn off_axis() -> [f32; 3] {
    let length = 5.25_f32.sqrt();
    [2.0 / length, 1.0 / length, 0.5 / length]
}

/// The distance, the normal and the point of `seen` are those of `want`.
fn assert_same_answer(seen: &[f32], want: &[f32], tolerance: f32, length: f32) {
    let answer = |row: &[f32]| row.iter().skip(2).take(7).copied().collect::<Vec<_>>();
    let (seen, want) = (answer(seen), answer(want));
    let close = seen
        .iter()
        .zip(&want)
        .filter(|(a, b)| (*a - *b).abs() <= tolerance)
        .count();
    // Seven numbers each: a miss has none.
    assert_eq!(
        (seen.len(), close),
        (7, 7),
        "length {length}: {seen:?} is not {want:?}"
    );
}

#[test]
fn ray_answers_the_same_wall_for_any_direction_length() -> Result<(), Physics3DError> {
    let engine = engine_with_wall(4.0)?;
    let off_axis_distance = 3.5 * 5.25_f32.sqrt() / 2.0;
    for (direction, tolerance, distance) in
        [(ALONG_X, 0.0, 3.5), (off_axis(), 1e-4, off_axis_distance)]
    {
        let unit = wall_ray(&engine, direction, 100.0)?;
        assert_hit(hit_of(&unit), 1, distance);
        for length in LENGTHS {
            let row = wall_ray(&engine, direction.map(|c| c * length), 100.0)?;
            assert_same_answer(&row, &unit, tolerance, length);
        }
    }
    Ok(())
}

#[test]
fn shape_answers_the_same_wall_for_any_direction_length() -> Result<(), Physics3DError> {
    let engine = engine_with_wall(4.0)?;
    let off_axis_distance = 3.25 * 5.25_f32.sqrt() / 2.0;
    for (direction, tolerance, distance) in
        [(ALONG_X, 0.0, 3.25), (off_axis(), 1e-4, off_axis_distance)]
    {
        let unit = wall_ball(&engine, direction, 100.0)?;
        assert_hit(hit_of(&unit), 1, distance);
        for length in LENGTHS {
            let row = wall_ball(&engine, direction.map(|c| c * length), 100.0)?;
            assert_same_answer(&row, &unit, tolerance, length);
        }
    }
    Ok(())
}

#[test]
fn ray_max_dist_is_metres_for_any_direction_length() -> Result<(), Physics3DError> {
    // The faces are 6 and 4 metres away.
    let (far, near) = (engine_with_wall(6.5)?, engine_with_wall(4.5)?);
    for length in LENGTHS {
        let direction = ALONG_X.map(|c| c * length);
        assert_eq!(
            hit_of(&wall_ray(&far, direction, 5.0)?),
            None,
            "length {length}"
        );
        assert_hit(hit_of(&wall_ray(&near, direction, 5.0)?), 1, 4.0);
    }
    Ok(())
}

#[test]
fn shape_max_dist_is_metres_for_any_direction_length() -> Result<(), Physics3DError> {
    // The ball reaches the faces after 6 and 4 metres.
    let (far, near) = (engine_with_wall(6.75)?, engine_with_wall(4.75)?);
    for length in LENGTHS {
        let direction = ALONG_X.map(|c| c * length);
        assert_eq!(
            hit_of(&wall_ball(&far, direction, 5.0)?),
            None,
            "length {length}"
        );
        assert_hit(hit_of(&wall_ball(&near, direction, 5.0)?), 1, 4.0);
    }
    Ok(())
}

#[test]
fn huge_and_tiny_directions_answer_in_metres() -> Result<(), Physics3DError> {
    let engine = engine_with_wall(4.0)?;
    // Along the diagonal of x and y, then along x with a subnormal length.
    let diagonal = std::f32::consts::SQRT_2;
    for (direction, ray, ball) in [
        ([f32::MAX, f32::MAX, 0.0], 3.5 * diagonal, 3.25 * diagonal),
        ([1e-40, 0.0, 0.0], 3.5, 3.25),
    ] {
        assert_hit(hit_of(&wall_ray(&engine, direction, 100.0)?), 1, ray);
        assert_hit(hit_of(&wall_ball(&engine, direction, 100.0)?), 1, ball);
    }
    Ok(())
}
