#![cfg(feature = "physics2d")]
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    clippy::bool_assert_comparison,
    reason = "test-only code"
)]

//! Rapier 0.36 behaviour that 0.22 does not have.
//!
//! A fixed collider far outside the dynamic-body guard must not abort a step.
//! The dynamic ball on the ground is the witness that the step still simulated.

use gwen_core::bindings::Engine;
use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsWorld, QualityPreset,
};
use std::panic::{catch_unwind, AssertUnwindSafe};

#[path = "support/pose.rs"]
mod pose;

const DT: f32 = 1.0 / 60.0;
/// Long enough for a ball dropped from `SPAWN_Y` to sit on the ground.
const STEPS: u32 = 180;
const BALL_RADIUS: f32 = 0.5;
/// Just above contact with a ground whose top is y = 0.
const SPAWN_Y: f32 = 0.55;
const FAR_X: f32 = 1.0e12;
const GROUND_SLOT: u32 = 0;
const BALL_SLOT: u32 = 1;
const FAR_SLOT: u32 = 2;

/// Ground top at y = 0. Ball centre starts at `SPAWN_Y`.
fn ground_and_ball(world: &mut PhysicsWorld) -> Result<(), Physics2DError> {
    let ground = world.add_rigid_body(
        GROUND_SLOT,
        0.0,
        -0.5,
        BodyType::Fixed,
        BodyOptions::default(),
    )?;
    world.add_box_collider(ground, 4.0, 0.5, ColliderOptions::default())?;
    let ball = world.add_rigid_body(
        BALL_SLOT,
        0.0,
        SPAWN_Y,
        BodyType::Dynamic,
        BodyOptions::default(),
    )?;
    world.add_ball_collider(ball, BALL_RADIUS, ColliderOptions::default())?;
    Ok(())
}

fn far_fixed_ball(world: &mut PhysicsWorld) -> Result<(), Physics2DError> {
    let far = world.add_rigid_body(
        FAR_SLOT,
        FAR_X,
        0.0,
        BodyType::Fixed,
        BodyOptions::default(),
    )?;
    world.add_ball_collider(far, BALL_RADIUS, ColliderOptions::default())?;
    Ok(())
}

fn step_word(world: &mut PhysicsWorld) -> &'static str {
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));
    let result = catch_unwind(AssertUnwindSafe(|| {
        for _ in 0..STEPS {
            world.step(DT)?;
        }
        Ok::<(), Physics2DError>(())
    }));
    std::panic::set_hook(prev);
    match result {
        Ok(Ok(())) => "returned",
        Ok(Err(_)) => "refused",
        Err(_) => "panicked",
    }
}

/// Settled centre of the radius-0.5 ball on a ground whose top is y = 0.
///
/// Measured 2026-10-27 on Rapier 0.36.1 (`std`, `f32`, `dim2`, no `block-solver`),
/// 4 solver iterations, 2 stabilization iterations, 1 CCD substep, last 30 of 180
/// steps at 1/60 s, including the fixed ball at x = 1e12: y = 0.49993077
/// (min = max). The same scene through `PhysicsWorld` on Rapier 0.22.0
/// settles at 0.4987237. The half-width is smaller than that measured gap.
const REST_Y: f32 = 0.49993077;
const REST_HALF_WIDTH: f32 = 0.0002;

fn rest_band_contains(y: f32) -> bool {
    (y - REST_Y).abs() <= REST_HALF_WIDTH
}

#[test]
fn a_ball_at_1e12_steps_without_panic() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, -9.81);
    ground_and_ball(&mut world)?;
    far_fixed_ball(&mut world)?;
    assert_eq!(step_word(&mut world), "returned");
    let (_x, y, _angle) = world
        .get_position(BALL_SLOT)
        .ok_or(Physics2DError::BodyNotFound { slot: BALL_SLOT })?;
    assert_eq!(
        rest_band_contains(y),
        true,
        "ground ball y {y} is outside the measured rest band"
    );
    Ok(())
}

const CAP: f32 = 1000.0;
const STEP: f32 = 1.0 / 60.0;

fn dynamic_ball(world: &mut PhysicsWorld, slot: u32) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(slot, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    world.add_ball_collider(handle, 0.2, ColliderOptions::default())?;
    Ok(())
}

fn linear_speed(world: &PhysicsWorld, slot: u32) -> Result<f32, Physics2DError> {
    let (vx, vy) = world
        .get_linear_velocity(slot)
        .ok_or(Physics2DError::BodyNotFound { slot })?;
    Ok(vx.hypot(vy))
}

/// Length `1000f32.next_up()` on the diagonal. The pre-step guard estimates
/// this pair as exactly 1000 and leaves it, so only Rapier's cap can change it.
fn cap_plus_one_velocity() -> (f32, f32) {
    let component = CAP / 2.0f32.sqrt();
    (component, component)
}

fn raised_cap_with_ball() -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    assert_eq!(world.set_max_linear_velocity(CAP), true);
    dynamic_ball(&mut world, 0)?;
    Ok(world)
}

/// 5000 m/s is above the raised cap, so this step is a real clamp.
#[test]
fn speed_after_one_step_is_capped_at_a_raised_max_linear_velocity() -> Result<(), Physics2DError> {
    let mut world = raised_cap_with_ball()?;
    assert_eq!(world.set_linear_velocity(0, 5000.0, 0.0), true);
    world.step(STEP)?;
    let speed = linear_speed(&world, 0)?;
    assert_eq!(speed, CAP, "speed {speed}");
    Ok(())
}

#[test]
fn a_body_at_exactly_the_raised_cap_keeps_its_speed() -> Result<(), Physics2DError> {
    let mut world = raised_cap_with_ball()?;
    assert_eq!(world.set_linear_velocity(0, CAP, 0.0), true);
    world.step(STEP)?;
    let speed = linear_speed(&world, 0)?;
    assert_eq!(speed, CAP, "speed {speed}");
    Ok(())
}

#[test]
fn cap_plus_one_is_clamped_to_the_raised_cap() -> Result<(), Physics2DError> {
    let mut world = raised_cap_with_ball()?;
    let (vx, vy) = cap_plus_one_velocity();
    assert_eq!(vx.hypot(vy), CAP.next_up());
    assert_eq!(world.set_linear_velocity(0, vx, vy), true);
    world.step(STEP)?;
    let speed = linear_speed(&world, 0)?;
    // Rapier scales by `cap / length`. That product is the next f32 below the cap.
    assert_eq!(speed, CAP.next_down(), "speed {speed}");
    Ok(())
}

#[test]
fn a_refused_cap_keeps_the_raised_rapier_cap() -> Result<(), Physics2DError> {
    let mut world = raised_cap_with_ball()?;
    assert_eq!(world.set_linear_velocity(0, CAP, 0.0), true);
    assert_eq!(world.set_max_linear_velocity(f32::NAN), false);
    assert_eq!(world.set_max_linear_velocity(0.0), false);
    assert_eq!(world.set_max_linear_velocity(-1.0), false);
    world.step(STEP)?;
    let speed = linear_speed(&world, 0)?;
    assert_eq!(speed, CAP, "speed {speed}");
    Ok(())
}

/// Gravity pushes a body that already sits on a lowered cap. The pre-step guard
/// leaves that speed alone, so only Rapier's per-substep cap can hold it.
#[test]
fn a_lowered_cap_is_enforced_by_the_solver_after_the_guard() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(9.81, 0.0);
    assert_eq!(world.set_max_linear_velocity(100.0), true);
    dynamic_ball(&mut world, 0)?;
    assert_eq!(world.set_linear_velocity(0, 100.0, 0.0), true);
    world.step(STEP)?;
    let speed = linear_speed(&world, 0)?;
    assert_eq!(speed, 100.0, "speed {speed}");
    Ok(())
}

#[test]
fn a_body_launched_at_1e12_is_capped_at_the_default_max_linear_velocity(
) -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    dynamic_ball(&mut world, 0)?;
    assert_eq!(world.set_linear_velocity(0, 1.0e12, 0.0), true);
    world.step(STEP)?;
    let speed = linear_speed(&world, 0)?;
    assert_eq!(speed, 400.0, "speed {speed}");
    Ok(())
}

fn fast_box_against_a_thin_wall(world: &mut PhysicsWorld) -> Result<(), Physics2DError> {
    let wall = world.add_rigid_body(2, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
    world.add_box_collider(wall, 0.05, 2.0, ColliderOptions::default())?;
    let box_handle = world.add_rigid_body(
        3,
        -6.0,
        0.0,
        BodyType::Dynamic,
        BodyOptions {
            initial_velocity: (120.0, 0.0),
            ccd_enabled: Some(false),
            ..BodyOptions::default()
        },
    )?;
    world.add_box_collider(box_handle, 0.08, 0.08, ColliderOptions::default())?;
    Ok(())
}

/// Characterisation test of a Rapier 0.36.1 default already true after P-RAP-3a.
///
/// The Low preset keeps one CCD substep. A fast box with per-body CCD off
/// still stops on a thin fixed wall.
#[test]
fn low_preset_does_not_tunnel_a_fast_box() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.set_quality_preset(QualityPreset::Low);
    fast_box_against_a_thin_wall(&mut world)?;
    for _ in 0..24 {
        world.step(1.0 / 120.0)?;
    }
    let (x, _, _) = world
        .get_position(3)
        .ok_or(Physics2DError::BodyNotFound { slot: 3 })?;
    assert_eq!(x <= 0.30, true, "x={x}");
    Ok(())
}

const FAR_SMALL_RADIUS: f32 = 0.05;
const MOVER_SLOT: u32 = 0;
const FAR_SMALL_SLOT: u32 = 1;
const BAD_SLOT: u32 = 0;
const WITNESS_SLOT: u32 = 1;

fn position_of(world: &PhysicsWorld, slot: u32) -> Result<(f32, f32), Physics2DError> {
    let (x, y, _angle) = world
        .get_position(slot)
        .ok_or(Physics2DError::BodyNotFound { slot })?;
    Ok((x, y))
}

/// A far fixed ball of radius 0.05 must not stop a second, moving body.
#[test]
fn a_moving_ball_keeps_moving_beside_a_far_ball_of_radius_005() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    dynamic_ball(&mut world, MOVER_SLOT)?;
    let far = world.add_rigid_body(
        FAR_SMALL_SLOT,
        FAR_X,
        0.0,
        BodyType::Fixed,
        BodyOptions::default(),
    )?;
    world.add_ball_collider(far, FAR_SMALL_RADIUS, ColliderOptions::default())?;
    assert_eq!(world.set_linear_velocity(MOVER_SLOT, 1.0, 0.0), true);
    world.step(DT)?;
    let (x_first, _) = position_of(&world, MOVER_SLOT)?;
    for _ in 1..60 {
        world.step(DT)?;
    }
    let (x_last, y_last) = position_of(&world, MOVER_SLOT)?;
    assert_eq!(
        x_last != x_first,
        true,
        "x stayed at {x_first} after 60 steps"
    );
    assert_eq!(
        x_last.is_finite() && y_last.is_finite(),
        true,
        "position ({x_last}, {y_last}) is not finite"
    );
    Ok(())
}

/// Two dynamic balls apart; the bad one gets `bad_vx`, the witness moves at 1 m/s.
fn bad_velocity_beside_a_witness(bad_vx: f32) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    for (slot, x) in [(BAD_SLOT, 0.0), (WITNESS_SLOT, 5.0)] {
        let handle =
            world.add_rigid_body(slot, x, 1.0, BodyType::Dynamic, BodyOptions::default())?;
        world.add_ball_collider(handle, 0.2, ColliderOptions::default())?;
    }
    assert_eq!(world.set_linear_velocity(WITNESS_SLOT, 1.0, 0.0), true);
    assert_eq!(world.set_linear_velocity(BAD_SLOT, bad_vx, 0.0), true);
    Ok(world)
}

/// After one step the bad body is disabled and the witness moved with finite values.
fn assert_bad_disabled_witness_steps(world: &mut PhysicsWorld) -> Result<(), Physics2DError> {
    world.step(DT)?;
    assert_eq!(
        world.is_body_enabled(BAD_SLOT),
        false,
        "the body with a non-finite velocity is still enabled"
    );
    assert_eq!(world.is_body_enabled(WITNESS_SLOT), true);
    let (x, y) = position_of(world, WITNESS_SLOT)?;
    let (vx, vy) = world
        .get_linear_velocity(WITNESS_SLOT)
        .ok_or(Physics2DError::BodyNotFound { slot: WITNESS_SLOT })?;
    assert_eq!(
        [x, y, vx, vy].iter().copied().all(f32::is_finite),
        true,
        "witness state ({x}, {y}, {vx}, {vy}) is not finite"
    );
    assert_eq!(x != 5.0, true, "witness x did not change: {x}");
    Ok(())
}

#[test]
fn an_infinite_velocity_body_is_disabled_and_the_other_keeps_stepping() -> Result<(), Physics2DError>
{
    let mut world = bad_velocity_beside_a_witness(f32::INFINITY)?;
    assert_bad_disabled_witness_steps(&mut world)
}

#[test]
fn a_nan_velocity_body_is_disabled_and_the_other_keeps_stepping() -> Result<(), Physics2DError> {
    let mut world = bad_velocity_beside_a_witness(f32::NAN)?;
    assert_bad_disabled_witness_steps(&mut world)
}

const CCD_WALL_SLOT: u32 = 0;
const DYNAMIC_KIND: u8 = 1;
const KINEMATIC_KIND: u8 = 2;

/// An engine with no 2D world.
fn bare_engine() -> Result<Engine, Physics2DError> {
    Engine::new(8).map_err(Physics2DError::Core)
}

/// A new weightless world with a thin kinematic wall at x = 0.
fn world_with_a_kinematic_wall(engine: &mut Engine) -> Result<(), Physics2DError> {
    engine.physics_init(0.0, 0.0, 8, None)?;
    let (x, y) = (Some(0.0), Some(0.0));
    let wall = engine.physics_add_rigid_body(
        CCD_WALL_SLOT,
        x,
        y,
        KINEMATIC_KIND,
        1.0,
        1.0,
        0.0,
        0.0,
        0.0,
        0.0,
        None,
        None,
    )?;
    engine.physics_add_box_collider(
        wall,
        0.05,
        4.0,
        0.0,
        0.5,
        0,
        Some(1.0),
        u32::MAX,
        u32::MAX,
        None,
        None,
        None,
        None,
    )
}

/// Adds a ball with no CCD option, 1 unit per step towards the wall, and steps past it.
/// `Some(true)` when the ball ends beyond the wall.
fn a_fast_ball_passes(
    engine: &mut Engine,
    slot: u32,
    y: f32,
) -> Result<Option<bool>, Physics2DError> {
    let (x, y) = (Some(-5.5), Some(y));
    let ball = engine.physics_add_rigid_body(
        slot,
        x,
        y,
        DYNAMIC_KIND,
        1.0,
        1.0,
        0.0,
        0.0,
        120.0,
        0.0,
        None,
        None,
    )?;
    engine.physics_add_ball_collider(
        ball,
        0.08,
        0.0,
        0.5,
        0,
        Some(1.0),
        u32::MAX,
        u32::MAX,
        None,
        None,
        None,
    )?;
    for _ in 0..12 {
        engine.physics_step(1.0 / 120.0)?;
    }
    Ok(pose::of(engine, slot)?.first().map(|&x| x > 0.0))
}

#[test]
fn a_non_zero_global_ccd_value_stops_a_fast_ball() -> Result<(), Physics2DError> {
    let mut passes = Vec::new();
    for value in [1, u32::MAX, 0] {
        let mut engine = bare_engine()?;
        world_with_a_kinematic_wall(&mut engine)?;
        engine.physics_set_global_ccd_enabled(value);
        passes.push(a_fast_ball_passes(&mut engine, BALL_SLOT, 0.0)?);
    }
    assert_eq!(passes, vec![Some(false), Some(false), Some(true)]);
    Ok(())
}

#[test]
fn two_engines_keep_their_own_global_ccd_value() -> Result<(), Physics2DError> {
    let (mut on, mut off) = (bare_engine()?, bare_engine()?);
    world_with_a_kinematic_wall(&mut on)?;
    world_with_a_kinematic_wall(&mut off)?;
    on.physics_set_global_ccd_enabled(1);
    off.physics_set_global_ccd_enabled(0);
    let passes = (
        a_fast_ball_passes(&mut on, BALL_SLOT, 0.0)?,
        a_fast_ball_passes(&mut off, BALL_SLOT, 0.0)?,
    );
    assert_eq!(passes, (Some(false), Some(true)));
    Ok(())
}

#[test]
fn a_global_ccd_call_with_no_world_is_dropped() -> Result<(), Physics2DError> {
    let mut engine = bare_engine()?;
    engine.physics_set_global_ccd_enabled(1);
    world_with_a_kinematic_wall(&mut engine)?;
    let after_the_dropped_call = a_fast_ball_passes(&mut engine, BALL_SLOT, 0.0)?;
    engine.physics_set_global_ccd_enabled(1);
    let after_a_later_call = a_fast_ball_passes(&mut engine, FAR_SLOT, 2.0)?;
    world_with_a_kinematic_wall(&mut engine)?;
    let after_a_new_init = a_fast_ball_passes(&mut engine, BALL_SLOT, 0.0)?;
    assert_eq!(
        (after_the_dropped_call, after_a_later_call, after_a_new_init),
        (Some(true), Some(false), Some(true))
    );
    Ok(())
}
