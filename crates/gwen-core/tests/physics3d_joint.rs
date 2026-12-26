//! Joint motors of the 3D world, on a real `PhysicsWorld3D` and real steps.
//!
//! Native only. Run with `--features physics3d`.

#![cfg(feature = "physics3d")]
#![allow(clippy::bool_assert_comparison, reason = "test-only code")]

use gwen_core::physics3d::{Physics3DError, PhysicsWorld3D};

type Fallible = Result<(), Physics3DError>;

const ALL: u32 = u32::MAX;
const DT: f32 = 1.0 / 60.0;
const FIXED: u8 = 0;
const DYNAMIC: u8 = 1;
const X: [f32; 3] = [1.0, 0.0, 0.0];
const Y: [f32; 3] = [0.0, 1.0, 0.0];
const Z: [f32; 3] = [0.0, 0.0, 1.0];

#[derive(Clone, Copy, Debug)]
enum Kind {
    Revolute,
    Prismatic,
}

/// Body 0 of kind `base` and the load, a dynamic body 1 of 1 kg, both at the origin. No collider:
/// a slider needs none.
fn bodies(gravity: f32, base: u8) -> PhysicsWorld3D {
    let mut world = PhysicsWorld3D::new(0.0, gravity, 0.0);
    assert_eq!(world.add_body(0, 0.0, 0.0, 0.0, base, 1.0, 0.0, 0.0), true);
    assert_eq!(
        world.add_body(1, 0.0, 0.0, 0.0, DYNAMIC, 1.0, 0.0, 0.0),
        true
    );
    world
}

/// [`bodies`] with a ball on each dynamic body, which gives it an inertia to turn.
fn balls(gravity: f32, base: u8) -> Result<PhysicsWorld3D, Physics3DError> {
    let mut world = bodies(gravity, base);
    let dynamic: &[u32] = if base == FIXED { &[1] } else { &[0, 1] };
    for &slot in dynamic {
        world.add_sphere_collider(slot, 0.5, 0.0, 0.0, 0.0, false, 0.5, 0.0, ALL, 0, slot)?;
    }
    Ok(world)
}

fn slider(world: &mut PhysicsWorld3D, [x, y, z]: [f32; 3]) -> Result<u32, Physics3DError> {
    world.add_prismatic_joint(0, 1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, x, y, z, false, 0.0, 0.0)
}

fn hinge(world: &mut PhysicsWorld3D) -> Result<u32, Physics3DError> {
    let [x, y, z] = Z;
    world.add_revolute_joint(0, 1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, x, y, z, false, 0.0, 0.0)
}

/// A joint of `kind` along `X` for a slider, around `Z` for a hinge.
fn joined(kind: Kind, base: u8) -> Result<(PhysicsWorld3D, u32), Physics3DError> {
    Ok(match kind {
        Kind::Revolute => {
            let mut world = balls(0.0, base)?;
            let id = hinge(&mut world)?;
            (world, id)
        }
        Kind::Prismatic => {
            let mut world = bodies(0.0, base);
            let id = slider(&mut world, X)?;
            (world, id)
        }
    })
}

fn run(world: &mut PhysicsWorld3D, frames: u32) -> Fallible {
    for _ in 0..frames {
        world.step(DT)?;
    }
    Ok(())
}

/// The state of the load: position, quaternion, linear velocity, angular velocity.
fn load(world: &PhysicsWorld3D) -> Vec<f32> {
    world.get_body_state(1)
}

/// The turn of the load around `Z`, in radians.
fn angle(world: &PhysicsWorld3D) -> f32 {
    let state = load(world);
    2.0 * state[5].atan2(state[6])
}

/// How far the joint has moved the load: metres along `X`, or radians around `Z`.
fn travel(world: &PhysicsWorld3D, kind: Kind) -> f32 {
    match kind {
        Kind::Revolute => angle(world),
        Kind::Prismatic => load(world)[0],
    }
}

fn dot(state: &[f32], at: usize, [x, y, z]: [f32; 3]) -> f32 {
    state[at] * x + state[at + 1] * y + state[at + 2] * z
}

#[track_caller]
fn near(value: f32, expected: f32, within: f32, what: &str) {
    assert_eq!(
        (value - expected).abs() <= within,
        true,
        "{what}: {value}, expected {expected} within {within}"
    );
}

#[test]
fn slider_velocity_follows_its_axis() -> Fallible {
    for axis in [X, Y, [0.0, 0.6, 0.8]] {
        for speed in [1.0, -1.0] {
            let mut world = bodies(0.0, FIXED);
            let id = slider(&mut world, axis)?;
            world.set_joint_motor_velocity(id, speed, 100.0)?;
            run(&mut world, 60)?;
            let state = load(&world);
            near(
                dot(&state, 7, axis),
                speed,
                1e-3,
                &format!("speed {axis:?}"),
            );
            near(dot(&state, 0, axis), speed, 2e-2, &format!("at {axis:?}"));
        }
    }
    Ok(())
}

#[test]
fn slider_reaches_its_target() -> Fallible {
    for before in [None, Some((1.0, 0.01))] {
        let mut world = bodies(0.0, FIXED);
        let id = slider(&mut world, X)?;
        if let Some((speed, max_force)) = before {
            world.set_joint_motor_velocity(id, speed, max_force)?;
            run(&mut world, 5)?;
        }
        world.set_joint_motor_position(id, 2.0, 100.0, 20.0)?;
        run(&mut world, 300)?;
        near(load(&world)[0], 2.0, 1e-2, &format!("after {before:?}"));
    }

    // 0 and 0 pushes nothing: the slider falls as a body with no joint does.
    let mut free = bodies(-10.0, FIXED);
    run(&mut free, 60)?;
    for before in [None, Some((0.0, 100.0))] {
        let mut world = bodies(-10.0, FIXED);
        let id = slider(&mut world, Y)?;
        if let Some((speed, max_force)) = before {
            world.set_joint_motor_velocity(id, speed, max_force)?;
        }
        world.set_joint_motor_position(id, 0.0, 0.0, 0.0)?;
        run(&mut world, 60)?;
        let fell = load(&free)[1];
        near(
            load(&world)[1],
            fell,
            1e-2,
            &format!("0/0 after {before:?}"),
        );
    }
    Ok(())
}

#[test]
fn motor_respects_its_maximum() -> Fallible {
    // The load weighs 10 N.
    let lifted = |max_force: f32| -> Result<Vec<f32>, Physics3DError> {
        let mut world = bodies(-10.0, FIXED);
        let id = slider(&mut world, Y)?;
        world.set_joint_motor_velocity(id, 1.0, max_force)?;
        run(&mut world, 60)?;
        Ok(load(&world))
    };
    near(lifted(11.0)?[8], 1.0, 1e-3, "11 N lifts at 1 m/s");
    near(lifted(9.0)?[8], -1.0, 1e-2, "9 N loses 1 m/s in a second");
    let mut free = bodies(-10.0, FIXED);
    run(&mut free, 60)?;
    for max_force in [0.0, -50.0, -f32::MAX] {
        let state = lifted(max_force)?;
        near(
            state[1],
            load(&free)[1],
            1e-2,
            &format!("slider {max_force}"),
        );
    }

    let turned = |max_force: f32| -> Result<f32, Physics3DError> {
        let (mut world, id) = joined(Kind::Revolute, FIXED)?;
        world.set_joint_motor_velocity(id, 1.0, max_force)?;
        run(&mut world, 60)?;
        Ok(angle(&world))
    };
    near(turned(100.0)?, 1.0, 2e-2, "100 N m turns at 1 rad/s");
    let barely = turned(0.001)?;
    assert_eq!(barely > 0.0 && barely < 0.05, true, "0.001 N m: {barely}");
    for max_force in [0.0, -50.0] {
        near(turned(max_force)?, 0.0, 1e-6, &format!("hinge {max_force}"));
    }
    Ok(())
}

#[test]
fn speed_zero_holds_a_slider() -> Fallible {
    // The axis goes through the centre of the load, which weighs 10 N.
    for (max_force, height, within) in [(20.0, 0.0, 1e-3), (5.0, -62.6, 0.5)] {
        let mut world = bodies(-10.0, FIXED);
        let id = slider(&mut world, Y)?;
        world.set_joint_motor_velocity(id, 0.0, max_force)?;
        run(&mut world, 300)?;
        near(load(&world)[1], height, within, "height");
    }
    Ok(())
}

#[test]
fn motor_wakes_a_body() -> Fallible {
    for kind in [Kind::Revolute, Kind::Prismatic] {
        for by_position in [false, true] {
            let (mut world, id) = joined(kind, FIXED)?;
            run(&mut world, 1)?;
            assert_eq!(world.set_body_sleeping(1, true), true);
            if by_position {
                world.set_joint_motor_position(id, 1.0, 100.0, 20.0)?;
            } else {
                world.set_joint_motor_velocity(id, 1.0, 100.0)?;
            }
            run(&mut world, 30)?;
            let moved = travel(&world, kind);
            assert_eq!(
                moved > 0.3,
                true,
                "{kind:?} position {by_position}: {moved}"
            );
        }
    }
    Ok(())
}

#[test]
fn only_a_pushing_motor_wakes() -> Fallible {
    let asleep = |world: &PhysicsWorld3D| [world.is_body_sleeping(0), world.is_body_sleeping(1)];
    for kind in [Kind::Revolute, Kind::Prismatic] {
        // Slower than the sleep threshold, and still pushed to the end.
        let (mut world, id) = joined(kind, FIXED)?;
        world.set_joint_motor_velocity(id, 0.1, 100.0)?;
        run(&mut world, 300)?;
        near(travel(&world, kind), 0.5, 5e-3, &format!("{kind:?} at 0.1"));

        // Both bodies of a motor that pushes stay awake, by speed or by stiffness.
        for by_position in [false, true] {
            let (mut world, id) = joined(kind, DYNAMIC)?;
            if by_position {
                world.set_joint_motor_position(id, 0.5, 100.0, 20.0)?;
            } else {
                world.set_joint_motor_velocity(id, 0.1, 100.0)?;
            }
            run(&mut world, 300)?;
            assert_eq!(asleep(&world), [false, false], "{kind:?} {by_position}");
        }

        // No push: speed 0, maximum 0, or no motor at all.
        for motor in [Some((0.0, 100.0)), Some((0.1, 0.0)), None] {
            let (mut world, id) = joined(kind, DYNAMIC)?;
            if let Some((speed, max_force)) = motor {
                world.set_joint_motor_velocity(id, speed, max_force)?;
            }
            run(&mut world, 300)?;
            assert_eq!(asleep(&world), [true, true], "{kind:?} {motor:?}");
        }

        // A disabled joint wakes nothing.
        let (mut world, id) = joined(kind, DYNAMIC)?;
        world.set_joint_motor_velocity(id, 0.1, 100.0)?;
        world.set_joint_enabled(id, false)?;
        run(&mut world, 1)?;
        assert_eq!(
            world.set_body_sleeping(0, true) && world.set_body_sleeping(1, true),
            true
        );
        run(&mut world, 1)?;
        assert_eq!(asleep(&world), [true, true], "{kind:?} disabled joint");

        // A disabled body stays as it was; the motor pushes the other one against it. Rapier
        // keeps a joint on a body disabled before its first step.
        let (mut world, id) = joined(kind, DYNAMIC)?;
        world.set_body_dormant(0, true);
        world.set_joint_motor_velocity(id, 0.1, 100.0)?;
        // The setter wakes both ends at this step, so the sleep comes after it.
        run(&mut world, 1)?;
        assert_eq!(world.set_body_sleeping(0, true), true);
        let held = world.get_body_state(0);
        run(&mut world, 300)?;
        assert_eq!(
            world.is_body_sleeping(0),
            true,
            "{kind:?} disabled body woken"
        );
        assert_eq!(
            world.get_body_state(0),
            held,
            "{kind:?} disabled body moved"
        );
        near(
            travel(&world, kind),
            0.5,
            5e-3,
            &format!("{kind:?} against it"),
        );
    }
    Ok(())
}

/// The numbers of the base, before the free axis got its own motor.
#[test]
fn hinge_position_ends_as_before() -> Fallible {
    // Also after a velocity motor with a tiny maximum.
    for before in [None, Some((1.0, 0.01))] {
        let (mut world, id) = joined(Kind::Revolute, FIXED)?;
        if let Some((speed, max_force)) = before {
            world.set_joint_motor_velocity(id, speed, max_force)?;
            run(&mut world, 5)?;
        }
        world.set_joint_motor_position(id, 2.0, 100.0, 20.0)?;
        run(&mut world, 120)?;
        near(angle(&world), 1.999_692, 1e-3, &format!("after {before:?}"));
    }

    // 0 and 0 brakes a hinge that turns.
    let (mut world, id) = joined(Kind::Revolute, FIXED)?;
    assert_eq!(world.set_angular_velocity(1, 0.0, 0.0, 3.0), true);
    run(&mut world, 30)?;
    world.set_joint_motor_position(id, 0.0, 0.0, 0.0)?;
    run(&mut world, 90)?;
    near(angle(&world), 1.5, 1e-3, "0/0 from 3 rad/s");

    // After a velocity motor it only has to stop: the two ways spin up at their own pace.
    let (mut world, id) = joined(Kind::Revolute, FIXED)?;
    world.set_joint_motor_velocity(id, 3.0, 100.0)?;
    run(&mut world, 30)?;
    near(load(&world)[12], 3.0, 0.1, "turning");
    world.set_joint_motor_position(id, 0.0, 0.0, 0.0)?;
    run(&mut world, 2)?;
    near(load(&world)[12], 0.0, 1e-2, "0/0 after a velocity motor");
    Ok(())
}

/// The numbers of the base: a fixed joint holds, a ball and a spring turn around `X`.
#[test]
fn other_kinds_answer_as_before() -> Fallible {
    // The turn around `X` and its speed after 1 s, for a velocity and for a position motor.
    let still = [(0.0, 0.0); 2];
    let turns = [(0.900_007, 0.999_946), (1.998_821, 0.010_678)];
    for (kind, expected) in [("fixed", still), ("ball", turns), ("spring", turns)] {
        for (by_position, (turn, speed)) in [false, true].into_iter().zip(expected) {
            let mut world = balls(0.0, FIXED)?;
            let id = match kind {
                "fixed" => world.add_fixed_joint(0, 1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)?,
                "ball" => world.add_ball_joint(0, 1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)?,
                _ => world.add_spring_joint(0, 1, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 20.0, 1.0)?,
            };
            if by_position {
                world.set_joint_motor_position(id, 2.0, 100.0, 20.0)?;
            } else {
                world.set_joint_motor_velocity(id, 1.0, 10.0)?;
            }
            run(&mut world, 60)?;
            let state = load(&world);
            let what = format!("{kind} {by_position}");
            near(2.0 * state[3].atan2(state[6]), turn, 1e-3, &what);
            near(state[10], speed, 1e-3, &what);
        }
    }
    Ok(())
}
