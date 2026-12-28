//! The 2D world takes a length unit: world units per metre.
//!
//! Native only (`--features physics2d`). Each test owns its worlds and engines.
//!
//! The unit scales Rapier's tolerances, the sleep threshold, the speed cap and
//! density. No position, size or velocity is converted.

#![cfg(feature = "physics2d")]

use std::cmp::Ordering;

use gwen_core::bindings::Engine;
use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsMaterial, PhysicsWorld,
};

#[path = "support/pose.rs"]
mod pose;
#[path = "support/velocity.rs"]
mod velocity;

const DT: f32 = 1.0 / 60.0;
const GROUND_SLOT: u32 = 0;
const BODY_SLOT: u32 = 1;
const INVALID_CODE: &str = "PHYSICS2D:INVALID_LENGTH_UNIT";
/// Relative tolerance between a metre scene and the same scene scaled by the unit.
const SCALE_TOL: f32 = 1.0e-4;

fn collider() -> ColliderOptions {
    ColliderOptions {
        material: PhysicsMaterial {
            restitution: 0.0,
            friction: 0.5,
        },
        ..ColliderOptions::default()
    }
}

/// `Less` when `actual` is within `tol` of `expected`.
fn close(actual: f32, expected: f32, tol: f32) -> Ordering {
    (actual - expected).abs().total_cmp(&tol)
}

fn add_ball(
    world: &mut PhysicsWorld,
    slot: u32,
    y: f32,
    radius: f32,
    opts: BodyOptions,
) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(slot, 0.0, y, BodyType::Dynamic, opts)?;
    world.add_ball_collider(handle, radius, collider())
}

fn add_box(
    world: &mut PhysicsWorld,
    slot: u32,
    y: f32,
    half: f32,
    kind: BodyType,
) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(slot, 0.0, y, kind, BodyOptions::default())?;
    world.add_box_collider(handle, half, half, collider())
}

/// A fixed ground whose top face is at `y = 0`, `unit` world units per metre.
fn add_ground(world: &mut PhysicsWorld, unit: f32) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(
        GROUND_SLOT,
        0.0,
        -0.5 * unit,
        BodyType::Fixed,
        BodyOptions::default(),
    )?;
    world.add_box_collider(handle, 20.0 * unit, 0.5 * unit, collider())
}

fn run(world: &mut PhysicsWorld, steps: u32) -> Result<(), Physics2DError> {
    for _ in 0..steps {
        world.step(DT)?;
    }
    Ok(())
}

fn position(world: &PhysicsWorld, slot: u32) -> Result<(f32, f32, f32), Physics2DError> {
    world
        .get_position(slot)
        .ok_or(Physics2DError::BodyNotFound { slot })
}

/// Free fall of a ball of `radius` for `steps` steps from the origin.
fn fall(
    gravity_y: f32,
    unit: f32,
    radius: f32,
    steps: u32,
) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::with_length_unit(0.0, gravity_y, unit)?;
    add_ball(&mut world, BODY_SLOT, 0.0, radius, BodyOptions::default())?;
    run(&mut world, steps)?;
    Ok(world)
}

fn settled_box(
    mut world: PhysicsWorld,
    unit: f32,
    steps: u32,
) -> Result<PhysicsWorld, Physics2DError> {
    add_ground(&mut world, unit)?;
    add_box(
        &mut world,
        BODY_SLOT,
        0.6 * unit,
        0.5 * unit,
        BodyType::Dynamic,
    )?;
    run(&mut world, steps)?;
    Ok(world)
}

/// Speed of a dynamic body after one step with `impulse` along x and no gravity.
fn impulse_speed(
    unit: f32,
    impulse: f32,
    shape: fn(&mut PhysicsWorld, f32) -> Result<(), Physics2DError>,
) -> Result<f32, Physics2DError> {
    let mut world = PhysicsWorld::with_length_unit(0.0, 0.0, unit)?;
    shape(&mut world, unit)?;
    if !world.apply_impulse(BODY_SLOT, impulse, 0.0) {
        return Err(Physics2DError::BodyNotFound { slot: BODY_SLOT });
    }
    run(&mut world, 1)?;
    let (vx, _) = world
        .get_linear_velocity(BODY_SLOT)
        .ok_or(Physics2DError::BodyNotFound { slot: BODY_SLOT })?;
    Ok(vx)
}

fn unit_box(world: &mut PhysicsWorld, unit: f32) -> Result<(), Physics2DError> {
    add_box(world, BODY_SLOT, 0.0, 0.5 * unit, BodyType::Dynamic)
}

fn unit_ball(world: &mut PhysicsWorld, unit: f32) -> Result<(), Physics2DError> {
    add_ball(world, BODY_SLOT, 0.0, 0.5 * unit, BodyOptions::default())
}

fn engine_with_ball(gravity_y: f32, length_unit: Option<f32>) -> Result<Engine, Physics2DError> {
    let mut engine = Engine::new(8).map_err(Physics2DError::Core)?;
    engine.physics_init(0.0, gravity_y, 8, length_unit)?;
    let (x, y) = (Some(0.0), Some(0.0));
    let handle = engine
        .physics_add_rigid_body(BODY_SLOT, x, y, 1, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
    engine.physics_add_ball_collider(
        handle,
        25.0,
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
    Ok(engine)
}

fn engine_fall_vy(engine: &mut Engine) -> Result<f32, Physics2DError> {
    for _ in 0..60 {
        engine.physics_step(DT)?;
    }
    let velocity = velocity::of(engine, BODY_SLOT)?;
    velocity
        .get(1)
        .copied()
        .ok_or(Physics2DError::BodyNotFound { slot: BODY_SLOT })
}

/// A length-unit-50 world with a body that flies along x at `speed`, no gravity.
fn fast_world(speed: f32) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::with_length_unit(0.0, 0.0, 50.0)?;
    let fast = BodyOptions {
        gravity_scale: 0.0,
        initial_velocity: (speed, 0.0),
        ..BodyOptions::default()
    };
    world.add_rigid_body(BODY_SLOT, 0.0, 0.0, BodyType::Dynamic, fast)?;
    Ok(world)
}

#[test]
fn a_fall_at_length_unit_50_ends_at_50_times_the_y_of_the_fall_at_length_unit_1(
) -> Result<(), Physics2DError> {
    let metres = fall(-9.81, 1.0, 0.5, 60)?;
    let units = fall(-490.5, 50.0, 25.0, 60)?;
    let metres_y = position(&metres, BODY_SLOT)?.1;
    let units_y = position(&units, BODY_SLOT)?.1;
    assert_eq!(
        close(units_y / 50.0, metres_y, SCALE_TOL * metres_y.abs()),
        Ordering::Less
    );
    Ok(())
}

#[test]
fn length_unit_1_settles_a_resting_box_like_new() -> Result<(), Physics2DError> {
    let by_new = settled_box(PhysicsWorld::new(0.0, -9.81), 1.0, 120)?;
    let by_unit = settled_box(PhysicsWorld::with_length_unit(0.0, -9.81, 1.0)?, 1.0, 120)?;
    assert_eq!(
        position(&by_new, BODY_SLOT)?,
        position(&by_unit, BODY_SLOT)?
    );
    Ok(())
}

#[test]
fn density_is_per_square_metre_a_50_unit_box_weighs_one_kilogram_at_length_unit_50(
) -> Result<(), Physics2DError> {
    let metres = impulse_speed(1.0, 1.0, unit_box)?;
    let units = impulse_speed(50.0, 50.0, unit_box)?;
    assert_eq!(
        close(metres, 1.0, 1.0e-3),
        Ordering::Less,
        "metre box speed {metres}"
    );
    assert_eq!(
        close(units, 50.0, 5.0e-2),
        Ordering::Less,
        "50-unit box speed {units}"
    );
    Ok(())
}

#[test]
fn density_is_per_square_metre_a_50_unit_ball_weighs_the_area_of_a_metre_ball_at_length_unit_50(
) -> Result<(), Physics2DError> {
    let metres = impulse_speed(1.0, 1.0, unit_ball)?;
    let units = impulse_speed(50.0, 50.0, unit_ball)?;
    assert_eq!(
        close(units, 50.0 * metres, 5.0e-2 * metres),
        Ordering::Less,
        "metre ball speed {metres}, 50-unit ball speed {units}"
    );
    Ok(())
}

#[test]
fn the_default_speed_cap_is_400_times_the_length_unit() -> Result<(), Physics2DError> {
    let mut world = fast_world(30000.0)?;
    run(&mut world, 1)?;
    assert_eq!(world.get_linear_velocity(BODY_SLOT), Some((20000.0, 0.0)));
    Ok(())
}

#[test]
fn set_max_linear_velocity_is_in_world_units_and_binds_rapier_inside_a_step(
) -> Result<(), Physics2DError> {
    // One step adds 2000 to a body at rest: only Rapier's own cap stops it at 1000.
    let mut world = PhysicsWorld::with_length_unit(0.0, -120000.0, 50.0)?;
    add_ball(&mut world, BODY_SLOT, 0.0, 25.0, BodyOptions::default())?;
    assert_eq!(u32::from(world.set_max_linear_velocity(1000.0)), 1);
    run(&mut world, 1)?;
    assert_eq!(world.get_linear_velocity(BODY_SLOT), Some((0.0, -1000.0)));
    Ok(())
}

#[test]
fn set_max_linear_velocity_caps_a_fast_body_at_the_value_in_world_units(
) -> Result<(), Physics2DError> {
    let mut world = fast_world(5000.0)?;
    assert_eq!(u32::from(world.set_max_linear_velocity(1000.0)), 1);
    run(&mut world, 1)?;
    assert_eq!(world.get_linear_velocity(BODY_SLOT), Some((1000.0, 0.0)));
    Ok(())
}

#[test]
fn a_refused_length_unit_is_invalid_length_unit_with_its_value() {
    let cases = [
        (0.0, "0"),
        (-1.0, "-1"),
        (f32::NAN, "NaN"),
        (f32::INFINITY, "inf"),
        (f32::NEG_INFINITY, "-inf"),
    ];
    for (value, label) in cases {
        let refused = PhysicsWorld::with_length_unit(0.0, 0.0, value).err();
        assert_eq!(
            refused.map(|err| err.code()),
            Some(INVALID_CODE),
            "unit {label}"
        );
        assert_eq!(
            refused.map(|err| err.to_string()),
            Some(format!(
                "physics2d length unit is {label}; it must be finite and greater than 0"
            )),
            "unit {label}"
        );
    }
}

#[test]
fn physics_init_without_a_length_unit_is_length_unit_1() -> Result<(), Physics2DError> {
    let mut absent = engine_with_ball(-490.5, None)?;
    let mut one = engine_with_ball(-490.5, Some(1.0))?;
    let absent_vy = engine_fall_vy(&mut absent)?;
    let one_vy = engine_fall_vy(&mut one)?;
    assert_eq!(absent_vy, -400.0);
    assert_eq!(one_vy, -400.0);
    Ok(())
}

#[test]
fn physics_init_gives_its_length_unit_to_the_world() -> Result<(), Physics2DError> {
    let mut engine = engine_with_ball(-490.5, Some(50.0))?;
    let vy = engine_fall_vy(&mut engine)?;
    assert_eq!(close(vy, -490.5, 5.0e-2), Ordering::Less, "vy {vy}");
    Ok(())
}

#[test]
fn a_refused_physics_init_keeps_the_previous_world() -> Result<(), Physics2DError> {
    let mut engine = Engine::new(8).map_err(Physics2DError::Core)?;
    engine.physics_init(0.0, 0.0, 8, Some(50.0))?;
    let (x, y) = (Some(3.0), Some(4.0));
    engine.physics_add_rigid_body(BODY_SLOT, x, y, 1, 1.0, 1.0, 0.0, 0.0, 0.0, 0.0, None, None)?;
    let refused = engine.physics_init(0.0, 0.0, 8, Some(0.0));
    assert_eq!(refused.err().map(|err| err.code()), Some(INVALID_CODE));
    assert_eq!(pose::of(&mut engine, BODY_SLOT)?, vec![3.0, 4.0, 0.0]);
    Ok(())
}

const STACK: u32 = 8;
/// Steps after which a stack that has not slept is given up.
const STACK_STEPS: u32 = 240;
/// Largest gap, in metres, between a box of the stack at unit 50 and its twin at unit 1.
const STACK_TOL: f32 = 1.0e-4;

/// A ground and `STACK` boxes of one metre, each resting on the one below, `unit` world units
/// per metre.
fn stack(unit: f32) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::with_length_unit(0.0, -9.81 * unit, unit)?;
    add_ground(&mut world, unit)?;
    for i in 0..STACK {
        let y = (0.5 + i as f32) * unit;
        add_box(&mut world, BODY_SLOT + i, y, 0.5 * unit, BodyType::Dynamic)?;
    }
    Ok(world)
}

/// Steps until every box reads a zero velocity (Rapier zeroes a body that falls asleep).
/// Returns `STACK_STEPS` when the stack never sleeps.
fn steps_to_sleep(world: &mut PhysicsWorld) -> Result<u32, Physics2DError> {
    for step in 1..=STACK_STEPS {
        world.step(DT)?;
        if (0..STACK).all(|i| world.get_linear_velocity(BODY_SLOT + i) == Some((0.0, 0.0))) {
            return Ok(step);
        }
    }
    Ok(STACK_STEPS)
}

/// The largest gap between a box of `big`, in metres, and its twin of `small`.
fn stack_gap(big: &PhysicsWorld, unit: f32, small: &PhysicsWorld) -> Result<f32, Physics2DError> {
    let mut worst = 0.0f32;
    for i in 0..STACK {
        let y = position(big, BODY_SLOT + i)?.1 / unit;
        worst = worst.max((y - position(small, BODY_SLOT + i)?.1).abs());
    }
    Ok(worst)
}

#[test]
fn an_8_box_stack_at_length_unit_50_rests_like_the_stack_at_length_unit_1(
) -> Result<(), Physics2DError> {
    let (mut metres, mut units) = (stack(1.0)?, stack(50.0)?);
    let slept = (steps_to_sleep(&mut metres)?, steps_to_sleep(&mut units)?);
    assert_ne!(slept.0, STACK_STEPS);
    assert_eq!(slept.0, slept.1);
    assert_eq!(
        close(stack_gap(&units, 50.0, &metres)?, 0.0, STACK_TOL),
        Ordering::Less
    );
    Ok(())
}
