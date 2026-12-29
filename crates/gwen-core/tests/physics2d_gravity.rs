//! `PhysicsWorld::set_gravity` and its export: the value, the refusal, the wake and the one-way
//! side. Short on purpose: the file runs under Miri.
//!
//! Native only. Run with `--features physics2d`.

#![cfg(feature = "physics2d")]
#![allow(clippy::bool_assert_comparison, reason = "test-only code")]

use gwen_core::bindings::Engine;
use gwen_core::physics2d::{BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsWorld};

const DT: f32 = 1.0 / 60.0;
/// A body at rest sleeps after 2 s: 4 steps of the longest delta are enough.
const REST_STEPS: u32 = 4;

fn body(
    world: &mut PhysicsWorld,
    slot: u32,
    kind: BodyType,
    (x, y): (f32, f32),
    (hw, hh): (f32, f32),
    is_one_way: bool,
) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(slot, x, y, kind, BodyOptions::default())?;
    let options = ColliderOptions {
        is_one_way,
        ..ColliderOptions::default()
    };
    world.add_box_collider(handle, hw, hh, options)
}

fn ball(world: &mut PhysicsWorld, slot: u32, x: f32) -> Result<(), Physics2DError> {
    body(world, slot, BodyType::Dynamic, (x, 0.0), (0.5, 0.5), false)
}

fn steps(world: &mut PhysicsWorld, count: u32, delta: f32) -> Result<(), Physics2DError> {
    for _ in 0..count {
        world.step(delta)?;
    }
    Ok(())
}

fn velocity(world: &PhysicsWorld, slot: u32) -> Result<(f32, f32), Physics2DError> {
    let velocity = world.get_linear_velocity(slot);
    velocity.ok_or(Physics2DError::BodyNotFound { slot })
}

fn y(world: &PhysicsWorld, slot: u32) -> Result<f32, Physics2DError> {
    let position = world.get_position(slot);
    Ok(position.ok_or(Physics2DError::BodyNotFound { slot })?.1)
}

/// The velocity one step adds to a body at rest.
fn pull(world: &mut PhysicsWorld) -> Result<(f32, f32), Physics2DError> {
    assert_eq!(world.set_linear_velocity(0, 0.0, 0.0), true);
    world.step(DT)?;
    let (vx, vy) = velocity(world, 0)?;
    Ok(((vx / DT).round(), (vy / DT).round()))
}

#[test]
fn set_gravity_stores_or_refuses() -> Result<(), Physics2DError> {
    let mut engine = Engine::new(4).map_err(Physics2DError::Core)?;
    assert_eq!(engine.physics_set_gravity(0.0, 1.0), 0, "no world");
    engine.physics_init(0.0, 0.0, 4, None)?;
    assert_eq!(engine.physics_set_gravity(f32::NAN, 1.0), 0);
    assert_eq!(engine.physics_set_gravity(2.0, 3.0), 1);

    let mut world = PhysicsWorld::new(0.0, 10.0);
    ball(&mut world, 0, 0.0)?;
    assert_eq!(world.set_gravity(3.0, -20.0), true);
    assert_eq!(pull(&mut world)?, (3.0, -20.0));
    for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        assert_eq!(world.set_gravity(bad, 1.0), false, "x {bad}");
        assert_eq!(world.set_gravity(1.0, bad), false, "y {bad}");
    }
    assert_eq!(pull(&mut world)?, (3.0, -20.0), "the old value stays");
    Ok(())
}

#[test]
fn a_change_wakes_only_live_sleepers() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    ball(&mut world, 0, 0.0)?;
    ball(&mut world, 1, 10.0)?;
    // 2 and 3 touch: one island.
    ball(&mut world, 2, 20.0)?;
    ball(&mut world, 3, 21.0)?;
    steps(&mut world, REST_STEPS, 1.0)?;
    assert_eq!(world.is_body_sleeping(0), Some(true), "it sleeps");
    assert_eq!(world.is_body_sleeping(1), Some(true), "it sleeps");
    assert_eq!(world.is_body_sleeping(3), Some(true), "it sleeps");
    world.set_body_dormant(1, true);
    world.set_body_dormant(2, true);

    assert_eq!(world.set_gravity(0.0, 0.0), true);
    assert_eq!(world.is_body_sleeping(0), Some(true), "the same value");

    assert_eq!(world.set_gravity(0.0, 10.0), true);
    assert_eq!(world.is_body_sleeping(0), Some(false), "a new value");
    assert_eq!(world.is_body_sleeping(1), Some(true), "a dormant body");
    assert_eq!(world.is_body_enabled(1), false, "a dormant body");
    assert_eq!(world.is_body_sleeping(3), Some(false), "its island");
    assert_eq!(world.is_body_enabled(2), false, "a dormant body");
    world.step(DT)?;
    assert_eq!(y(&world, 0)? > 0.0, true, "it falls");
    assert_eq!(y(&world, 3)? > 0.0, true, "it falls");
    assert_eq!(y(&world, 1)?, 0.0, "a dormant body does not move");
    assert_eq!(y(&world, 2)?, 0.0, "a dormant body does not move");
    Ok(())
}

#[test]
fn one_way_side_follows_the_sign() -> Result<(), Physics2DError> {
    // Gravity +Y holds the -Y side of a platform. After the flip it holds the +Y side.
    let mut world = PhysicsWorld::new(0.0, 10.0);
    body(&mut world, 0, BodyType::Fixed, (0.0, 0.0), (2.0, 0.5), true)?;
    // A step on the first sign: the side must not stay the one of that step.
    world.step(DT)?;
    assert_eq!(world.set_gravity(0.0, -10.0), true);
    body(
        &mut world,
        1,
        BodyType::Dynamic,
        (-1.0, 1.1),
        (0.4, 0.5),
        false,
    )?;
    body(
        &mut world,
        2,
        BodyType::Dynamic,
        (1.0, -1.5),
        (0.4, 0.5),
        false,
    )?;
    assert_eq!(world.set_linear_velocity(2, 0.0, 8.0), true);
    steps(&mut world, 20, DT)?;
    let held = y(&world, 1)?;
    assert_eq!((held - 1.0).abs() < 0.02, true, "held on +Y: {held}");
    let through = y(&world, 2)?;
    assert_eq!(through > 0.0, true, "through from -Y: {through}");
    Ok(())
}
