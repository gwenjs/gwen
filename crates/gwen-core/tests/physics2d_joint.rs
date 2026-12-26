//! `physics_add_joint` and `physics_change_joint` through a real `Engine`, real steps.

#![cfg(feature = "physics2d")]

use gwen_core::bindings::Engine;
use gwen_core::physics2d::Physics2DError;
use std::f32::consts::{FRAC_PI_2, TAU};

#[path = "support/joint.rs"]
mod joint;
use joint::*;

const G: f32 = 9.81;
const INF: f32 = f32::INFINITY;
/// The anchors of two bodies 1 m apart that meet half way, and of a `b` held from 1 m away.
const HALVES: [f32; 4] = [0.5, 0.0, -0.5, 0.0];
const WELD: [f32; 4] = [1.0, 0.0, 0.0, 0.0];

#[test]
fn pendulum_holds() -> Fallible {
    for up in [1.0_f32, -1.0] {
        let mut scene = Scene::pair(-G * up, 1.0)?;
        scene.add(REVOLUTE, (0, 1), PIVOT, &NO_LIMIT)?;
        let (mut left, mut low, mut off) = (1.0_f32, 0.0_f32, 0.0_f32);
        for _ in 0..120 {
            scene.step(1)?;
            let [x, y, _] = scene.pose(1)?;
            (left, low) = (left.min(x), low.min(y * up));
            off = off.max((x.hypot(y) - 1.0).abs());
        }
        let back = scene.pose(1)?[0];
        check(
            left < -0.9 && low < -0.9 && back > 0.0,
            (up, left, low, back),
        );
        // Measured: 0.00015 m at most.
        close(off, 0.0, 0.001, ("radius", up));
    }
    Ok(())
}

#[test]
fn kinds_allow_and_block() -> Fallible {
    // Fixed: the pair moves and turns as one.
    let mut scene = Scene::new(0.0, 1.0)?;
    scene.body(0, DYNAMIC, 0.0, 1.0)?;
    scene.body(1, DYNAMIC, 1.0, 1.0)?;
    scene.add(FIXED, (0, 1), HALVES, &[])?;
    scene.engine.physics_set_linear_velocity(1, 0.0, 2.0)?;
    scene.step(60)?;
    let ([ax, ay, a], [bx, by, b]) = (scene.pose(0)?, scene.pose(1)?);
    check(by > 0.5 && b.abs() > 0.5, ("fixed", ay, a, by, b));
    close(b, a, 0.01, "fixed angle");
    close((bx - ax).hypot(by - ay), 1.0, 0.01, "fixed distance");

    // Revolute: turns around the anchor, never leaves it.
    let mut scene = Scene::pair(0.0, 1.0)?;
    scene.add(REVOLUTE, (0, 1), PIVOT, &NO_LIMIT)?;
    scene.engine.physics_set_linear_velocity(1, 1.0, 1.0)?;
    scene.step(60)?;
    let [x, y, angle] = scene.pose(1)?;
    check(angle > 0.5, ("revolute", angle));
    close(x.hypot(y), 1.0, 0.01, "revolute radius");

    // Prismatic: slides along x, neither leaves it nor turns.
    let mut scene = Scene::pair(0.0, 1.0)?;
    scene.add(PRISMATIC, (0, 1), [0.0, -0.5, 0.0, -0.5], &ALONG_X)?;
    scene.engine.physics_set_linear_velocity(1, 1.0, 1.0)?;
    scene.step(60)?;
    let [x, y, angle] = scene.pose(1)?;
    check(x > 1.5, ("prismatic", x));
    close(y, 0.0, 0.01, "prismatic y");
    close(angle, 0.0, 0.01, "prismatic angle");

    // Distance: closer is free, farther than the length is not.
    for (speed, wanted) in [(-1.0, 0.0), (3.0, 2.0)] {
        let mut scene = Scene::pair(0.0, 1.0)?;
        scene.add(DISTANCE, (0, 1), CENTRES, &[2.0])?;
        scene.engine.physics_set_linear_velocity(1, speed, 0.0)?;
        scene.step(60)?;
        close(scene.pose(1)?[0], wanted, 0.01, ("distance", speed));
    }

    // Spring: comes back to its length, and turns freely around the anchor.
    let mut scene = Scene::pair(0.0, 2.0)?;
    scene.add(SPRING, (0, 1), CENTRES, &[1.0, 50.0, 10.0])?;
    scene.step(240)?;
    close(scene.pose(1)?[0], 1.0, 0.01, "spring length");
    scene.engine.physics_set_linear_velocity(1, 0.0, 1.0)?;
    scene.step(60)?;
    let [x, y, _] = scene.pose(1)?;
    check(y > 0.5 && x.hypot(y) < 1.1, ("spring sideways", x, y));

    // A spring of stiffness 0 and damping 0 falls as a free body does.
    let mut scene = Scene::pair(-G, 1.0)?;
    scene.body(2, DYNAMIC, 3.0, 1.0)?;
    scene.add(SPRING, (0, 1), CENTRES, &[1.0, 0.0, 0.0])?;
    scene.step(60)?;
    let (held, free) = (scene.pose(1)?[1], scene.pose(2)?[1]);
    check(free < -4.0, ("the free body", free));
    close(held, free, 1.0e-4, "spring 0 0");

    // A motor position of 0 and 0 does not brake.
    let mut scene = Scene::pair(0.0, 0.0)?;
    let id = scene.add(REVOLUTE, (0, 1), CENTRES, &NO_LIMIT)?;
    scene.change(id, VELOCITY, &[3.0, 100.0])?;
    scene.step(30)?;
    scene.change(id, POSITION, &[0.0, 0.0, 0.0])?;
    scene.step(30)?;
    close(scene.speed(1)?[2], 3.0, 0.01, "position 0 0");
    Ok(())
}

#[test]
fn limits_stop() -> Fallible {
    // A revolute pendulum stops at each limit: gravity down turns it down, gravity up, up.
    for (up, limit) in [(1.0_f32, -0.5), (-1.0, 0.7)] {
        let mut scene = Scene::pair(-G * up, 1.0)?;
        scene.add(REVOLUTE, (0, 1), PIVOT, &[-0.5, 0.7])?;
        scene.step(120)?;
        close(scene.pose(1)?[2], limit, 0.02, ("revolute", up));
    }
    // A prismatic along y stops at each limit, also when the other side is infinite, which lets go.
    #[rustfmt::skip]
    let slides = [
        (-0.5, 0.7, -G, -0.5), (-0.5, 0.7, G, 0.7),
        (-INF, 0.7, -G, -INF), (-INF, 0.7, G, 0.7),
        (-0.5, INF, -G, -0.5), (-0.5, INF, G, INF),
    ];
    for (min, max, gravity, wanted) in slides {
        let mut scene = Scene::pair(gravity, 0.0)?;
        scene.add(PRISMATIC, (0, 1), CENTRES, &[0.0, 1.0, min, max])?;
        scene.step(90)?;
        let y = scene.pose(1)?[1];
        if wanted.is_finite() {
            close(y, wanted, 0.02, ("prismatic", min, max));
        } else {
            check(y.abs() > 3.0, ("the open side", min, max, y));
        }
    }
    // The axis is local to `a`: x on a body turned a quarter is the world's y.
    let mut scene = Scene::new(-G, 1.0)?;
    scene.body(0, KINEMATIC, 0.0, 1.0)?;
    scene.body(1, DYNAMIC, 0.0, 1.0)?;
    let engine = &mut scene.engine;
    engine.physics_set_kinematic_position(0, 0.0, 0.0, FRAC_PI_2)?;
    scene.step(1)?;
    scene.add(PRISMATIC, (0, 1), CENTRES, &[1.0, 0.0, -0.5, 0.5])?;
    scene.step(90)?;
    let [x, y, angle] = scene.pose(1)?;
    close(x, 0.0, 0.02, "turned axis, x");
    close(y, -0.5, 0.02, "turned axis, y");
    close(angle, FRAC_PI_2, 0.02, "turned axis, angle");
    Ok(())
}

#[test]
fn full_turn_is_free() -> Fallible {
    // Gravity down turns the pendulum to negative angles, gravity up to positive ones.
    #[rustfmt::skip]
    let ranges = [
        ([0.0, TAU], 1.0), ([0.0, TAU], -1.0),
        ([-0.2, INF], 1.0), ([-INF, 0.2], -1.0), ([-4.0, 4.0], 1.0),
    ];
    for (limits, up) in ranges {
        let mut scene = Scene::pair(-G * up, 1.0)?;
        scene.add(REVOLUTE, (0, 1), PIVOT, &limits)?;
        let mut left = 1.0_f32;
        for _ in 0..90 {
            scene.step(1)?;
            left = left.min(scene.pose(1)?[0]);
        }
        check(left < -0.9, ("stopped", limits, up, left));
    }
    Ok(())
}

#[test]
fn velocity_respects_max_force() -> Fallible {
    // A wheel and a slider reach their speed. The weak motor, 0.001 Nm on 0.1 kg m2, barely turns the wheel.
    #[rustfmt::skip]
    let free = [
        (REVOLUTE, &NO_LIMIT[..], 3.0, 100.0, 2, 3.0),
        (PRISMATIC, &ALONG_X, 2.0, 100.0, 0, 2.0),
        (REVOLUTE, &NO_LIMIT, 3.0, 0.001, 2, 0.0),
    ];
    for (kind, numbers, speed, force, axis, wanted) in free {
        let mut scene = Scene::pair(0.0, 0.0)?;
        let id = scene.add(kind, (0, 1), CENTRES, numbers)?;
        scene.change(id, VELOCITY, &[speed, force])?;
        scene.step(120)?;
        close(scene.speed(1)?[axis], wanted, 0.03, (speed, force));
    }

    // A load of 11 kg weighs 106 N: 50 N leave it on its stop, 200 N lift it at the speed asked,
    // even a slow one: the gain is high enough against its weight.
    for (speed, force, wanted) in [(1.0, 50.0, 0.0), (1.0, 200.0, 1.0), (0.1, 200.0, 0.1)] {
        let mut scene = Scene::new(-G, 1.0)?;
        scene.body(0, STILL, 0.0, 1.0)?;
        scene.body(1, DYNAMIC, 0.0, 10.0)?;
        let lift = scene.add(PRISMATIC, (0, 1), CENTRES, &[0.0, 1.0, 0.0, INF])?;
        scene.change(lift, VELOCITY, &[speed, force])?;
        scene.step(60)?;
        close(scene.speed(1)?[1], wanted, 0.002, ("lift", speed, force));
    }

    // The other kinds have no motor: the scene with the calls steps as the one without.
    #[rustfmt::skip]
    let others =
        [(FIXED, &[][..]), (DISTANCE, &[1.5]), (SPRING, &[1.0, 20.0, 1.0])];
    for (kind, numbers) in others {
        let mut ends = Vec::new();
        for driven in [false, true] {
            let mut scene = Scene::pair(-G, 2.0)?;
            let id = scene.add(kind, (0, 1), CENTRES, numbers)?;
            check(!driven || scene.change(id, VELOCITY, &[5.0, 100.0])?, kind);
            scene.step(10)?;
            check(
                !driven || scene.change(id, POSITION, &[5.0, 100.0, 10.0])?,
                kind,
            );
            scene.step(30)?;
            ends.push(scene.pose(1)?);
        }
        assert_eq!(ends[0], ends[1], "kind {kind}");
    }
    Ok(())
}

#[test]
fn a_slow_slider_moves() -> Fallible {
    // Under Rapier's sleep threshold, motor or not.
    let mut scene = Scene::pair(0.0, 0.0)?;
    let id = scene.add(PRISMATIC, (0, 1), CENTRES, &ALONG_X)?;
    scene.change(id, VELOCITY, &[0.1, 100.0])?;
    scene.step(300)?;
    close(scene.pose(1)?[0], 0.5, 0.01, "0.1 m/s for 5 s");
    Ok(())
}

#[test]
fn speed_zero_sleeps() -> Fallible {
    let mut scene = Scene::pair(0.0, 0.0)?;
    let id = scene.add(REVOLUTE, (0, 1), CENTRES, &NO_LIMIT)?;
    for _ in 0..180 {
        scene.change(id, VELOCITY, &[0.0, 100.0])?;
        scene.step(1)?;
    }
    let asleep = scene.engine.physics_is_body_sleeping(1)?;
    check(asleep, "awake after 3 s of speed 0 at each frame");
    Ok(())
}

#[test]
fn position_reaches_and_stays() -> Fallible {
    // A target past a turn and a half is taken modulo a turn. The soft motor (stiffness 1) is
    // slow all the way. A weak velocity motor first (`true`): its maximum does not hold.
    #[rustfmt::skip]
    let cases = [
        (REVOLUTE, &NO_LIMIT[..], [1.0, 100.0, 20.0], 2, 1.0, false),
        (REVOLUTE, &NO_LIMIT, [10.0, 100.0, 20.0], 2, 10.0 - 2.0 * TAU, false),
        (PRISMATIC, &ALONG_X, [1.5, 100.0, 20.0], 0, 1.5, false),
        (PRISMATIC, &ALONG_X, [1.0, 1.0, 2.0], 0, 1.0, false),
        (REVOLUTE, &NO_LIMIT, [1.0, 100.0, 20.0], 2, 1.0, true),
        (PRISMATIC, &ALONG_X, [1.0, 100.0, 20.0], 0, 1.0, true),
    ];
    for (kind, numbers, motor, axis, wanted, weak) in cases {
        let mut scene = Scene::pair(0.0, 0.0)?;
        let id = scene.add(kind, (0, 1), CENTRES, numbers)?;
        check(!weak || scene.change(id, VELOCITY, &[1.0, 0.001])?, kind);
        scene.step(5)?;
        scene.change(id, POSITION, &motor)?;
        for frames in [600, 120] {
            scene.step(frames)?;
            close(scene.pose(1)?[axis], wanted, 0.01, (motor, weak, frames));
        }
    }
    Ok(())
}

/// Steps until both bodies sleep, makes the call, steps once: whether slot 0 and slot 1 sleep.
fn after_sleep<T>(
    scene: &mut Scene,
    call: impl FnOnce(&mut Scene) -> Result<T, Physics2DError>,
) -> Result<(T, [bool; 2]), Physics2DError> {
    let both = |scene: &Scene| -> Result<[bool; 2], Physics2DError> {
        let sleeps = |slot| scene.engine.physics_is_body_sleeping(slot);
        Ok([sleeps(0)?, sleeps(1)?])
    };
    scene.step(180)?;
    assert_eq!(both(scene)?, [true; 2], "the scene did not fall asleep");
    let answer = call(scene)?;
    scene.step(1)?;
    Ok((answer, both(scene)?))
}

fn freeze(scene: &mut Scene, (slot, generation): (u32, u32), on: bool) -> Fallible {
    let done = scene.engine.set_entity_dormant(slot, generation, on);
    check(done.map_err(Physics2DError::Core)?, "not frozen or thawed");
    Ok(())
}

/// A body of `kind` at `x` and a dynamic one 1 m on, on entities with a component row: only
/// those freeze.
fn entities(scene: &mut Scene, kind: u8, x: f32) -> Result<[(u32, u32); 2], Physics2DError> {
    let core = Physics2DError::Core;
    let type_id = scene.engine.register_component(&[0]).map_err(core)?;
    let mut ids = [(0, 0); 2];
    for (at, id) in ids.iter_mut().enumerate() {
        let entity = scene.engine.create_entity().map_err(core)?;
        *id = (entity.index(), entity.generation());
        let added = scene.engine.add_component(id.0, id.1, type_id, &[0; 4]);
        added.map_err(core)?;
        let kind = if at == 0 { kind } else { DYNAMIC };
        scene.body(id.0, kind, x + at as f32, 1.0)?;
    }
    Ok(ids)
}

#[test]
fn changes_wake_and_freeze() -> Fallible {
    // Two dynamic bodies at rest, no gravity.
    let mut scene = Scene::new(0.0, 1.0)?;
    scene.body(0, DYNAMIC, 0.0, 1.0)?;
    scene.body(1, DYNAMIC, 1.0, 1.0)?;
    let (awake, asleep) = ([false; 2], [true; 2]);
    let add = |scene: &mut Scene| scene.add(REVOLUTE, (0, 1), HALVES, &NO_LIMIT);
    let (wheel, woke) = after_sleep(&mut scene, add)?;
    assert_eq!(woke, awake, "add");
    // Motors of speed 0 and of stiffness 0 push nothing: their bodies sleep again.
    #[rustfmt::skip]
    let changes: [(u32, &[f32], [bool; 2]); 9] = [
        (DISABLE, &[], awake), (DISABLE, &[], asleep),
        (ENABLE, &[], awake), (ENABLE, &[], asleep),
        (VELOCITY, &[0.0, 5.0], awake), (VELOCITY, &[0.0, 6.0], awake),
        (POSITION, &[0.0, 0.0, 5.0], awake), (POSITION, &[0.0, 0.0, 5.0], asleep),
        (REMOVE, &[], awake),
    ];
    for (row, (change, numbers, wanted)) in changes.into_iter().enumerate() {
        let answer = after_sleep(&mut scene, |scene| scene.change(wheel, change, numbers))?;
        assert_eq!(answer, (true, wanted), "change {change}, row {row}");
    }
    let weld = scene.add(FIXED, (0, 1), HALVES, &[])?;
    // A joint without a motor changes nothing: nothing wakes.
    for change in [VELOCITY, POSITION] {
        let answer = after_sleep(&mut scene, |scene| scene.change(weld, change, &[1.0; 3]))?;
        assert_eq!(answer, (true, asleep), "weld, change {change}");
    }

    // A fixed joint holds body b up from a still body, unless it is off.
    let mut scene = Scene::new(-G, 1.0)?;
    let [a, b] = entities(&mut scene, STILL, 0.0)?;
    let height = |scene: &mut Scene| -> Result<f32, Physics2DError> {
        scene.step(30)?;
        Ok(scene.pose(b.0)?[1])
    };
    // Added to a frozen body.
    freeze(&mut scene, b, true)?;
    scene.step(1)?;
    let id = scene.add(FIXED, (a.0, b.0), WELD, &[])?;
    scene.step(5)?;
    freeze(&mut scene, b, false)?;
    close(height(&mut scene)?, 0.0, 0.05, "added while frozen");
    // Disabled while frozen: still disabled after the thaw.
    freeze(&mut scene, b, true)?;
    scene.step(1)?;
    check(scene.change(id, DISABLE, &[])?, "disable");
    scene.step(5)?;
    freeze(&mut scene, b, false)?;
    check(height(&mut scene)? < -0.5, "disabled while frozen");
    check(scene.change(id, ENABLE, &[])?, "enable");
    close(height(&mut scene)?, 0.0, 0.05, "enabled again");
    // Disabled then enabled while frozen, with no step between the freeze and the calls.
    freeze(&mut scene, b, true)?;
    check(scene.change(id, DISABLE, &[])?, "disable");
    check(scene.change(id, ENABLE, &[])?, "enable");
    scene.step(5)?;
    freeze(&mut scene, b, false)?;
    close(
        height(&mut scene)?,
        0.0,
        0.05,
        "disabled and enabled while frozen",
    );

    // Both frozen, one thaws: the joint stays off until the other does, away from the origin.
    let mut scene = Scene::new(0.0, 1.0)?;
    let [a, b] = entities(&mut scene, DYNAMIC, 100.0)?;
    scene.add(FIXED, (a.0, b.0), HALVES, &[])?;
    scene.step(5)?;
    freeze(&mut scene, a, true)?;
    freeze(&mut scene, b, true)?;
    scene.step(5)?;
    freeze(&mut scene, a, false)?;
    scene.step(60)?;
    close(scene.pose(a.0)?[0], 100.0, 0.05, "a thawed alone");
    freeze(&mut scene, b, false)?;
    scene.engine.physics_apply_impulse(b.0, 0.0, 5.0)?;
    scene.step(60)?;
    let ([_, low, _], [_, high, _]) = (scene.pose(a.0)?, scene.pose(b.0)?);
    check(
        low > 0.5 && high - low < 1.1,
        ("a follows b again", low, high),
    );
    Ok(())
}

/// Every change of `id` answers that it is gone.
fn gone(scene: &mut Scene, id: u32) -> Result<bool, Physics2DError> {
    let mut there = false;
    for change in [ENABLE, DISABLE, VELOCITY, POSITION, REMOVE] {
        there |= scene.change(id, change, &[0.0; 3])?;
    }
    Ok(!there)
}

#[test]
fn joint_goes_with_body() -> Fallible {
    for removed in [0, 1] {
        let mut scene = Scene::pair(-G, 1.0)?;
        let id = scene.add(FIXED, (0, 1), WELD, &[])?;
        scene.step(5)?;
        scene.engine.physics_remove_rigid_body(removed)?;
        check(gone(&mut scene, id)?, ("body removed", removed));
        scene.step(30)?;
        if removed == 0 {
            check(scene.pose(1)?[1] < -1.0, "b was not let go");
        }
    }
    // Nothing of ours holds a joint: a thousand of them go with each body.
    let mut scene = Scene::pair(0.0, 1.0)?;
    let mut ids = Vec::new();
    for removed in [0, 1] {
        for _ in 0..1000 {
            ids.push(scene.add(FIXED, (0, 1), WELD, &[])?);
            scene.engine.physics_remove_rigid_body(removed)?;
            scene.body(removed, DYNAMIC, removed as f32, 1.0)?;
        }
    }
    scene.step(2)?;
    let last = scene.add(FIXED, (0, 1), WELD, &[])?;
    for &id in &ids {
        check(gone(&mut scene, id)?, ("an old id names a joint", id));
    }
    check(scene.change(last, REMOVE, &[])?, "the last joint");
    Ok(())
}

#[test]
fn old_ids_name_no_joint() -> Fallible {
    let mut scene = Scene::pair(-G, 1.0)?;
    let first = scene.add(FIXED, (0, 1), WELD, &[])?;
    check(scene.change(first, REMOVE, &[])?, "remove");
    let second = scene.add(FIXED, (0, 1), WELD, &[])?;
    check(gone(&mut scene, first)?, "a removed id");
    scene.step(30)?;
    close(scene.pose(1)?[1], 0.0, 0.05, "the new joint was touched");

    // A new world starts Rapier's handles again: our ids go on.
    scene.engine.physics_init(0.0, -G, 16, None)?;
    scene.body(0, STILL, 0.0, 1.0)?;
    scene.body(1, DYNAMIC, 1.0, 1.0)?;
    let third = scene.add(FIXED, (0, 1), WELD, &[])?;
    assert_eq!([third == first, third == second], [false; 2]);
    check(gone(&mut scene, first)?, "an id of the old world");
    check(gone(&mut scene, second)?, "an id of the old world");
    scene.step(30)?;
    close(scene.pose(1)?[1], 0.0, 0.05, "the joint was touched");
    Ok(())
}

/// The code of an error, with the field or the slot it names.
fn named(result: Result<impl std::fmt::Debug, Physics2DError>) -> String {
    match result {
        Ok(value) => format!("OK {value:?}"),
        Err(Physics2DError::InvalidQuery { field, .. }) => format!("INVALID_QUERY {field}"),
        Err(Physics2DError::BodyNotFound { slot }) => format!("BODY_NOT_FOUND {slot}"),
        Err(err) => err.code().to_string(),
    }
}

/// Three bodies, a driven wheel and a weld.
fn refusing() -> Result<(Scene, u32, u32), Physics2DError> {
    let mut scene = Scene::pair(-G, 1.0)?;
    scene.body(2, DYNAMIC, 2.0, 1.0)?;
    let wheel = scene.add(REVOLUTE, (0, 1), PIVOT, &NO_LIMIT)?;
    let weld = scene.add(FIXED, (1, 2), HALVES, &[])?;
    scene.change(wheel, VELOCITY, &[1.0, 50.0])?;
    Ok((scene, wheel, weld))
}

#[test]
fn refusals_change_nothing() -> Fallible {
    let mut engine = Engine::new(16).map_err(Physics2DError::Core)?;
    let none = "PHYSICS2D:NOT_INITIALIZED";
    assert_eq!(named(engine.physics_add_joint(9, 7, 7)), none);
    assert_eq!(named(engine.physics_change_joint(1, 9)), none);

    let (mut scene, wheel, weld) = refusing()?;
    let (nan, far) = (f32::NAN, 2.0e7);
    // kind, bodies, numbers, answer: the order is kind, a, b, same body, numbers.
    #[rustfmt::skip]
    let adds = [
        (5, (7, 8), &[nan][..], "INVALID_QUERY kind"),
        (FIXED, (7, 8), &[], "BODY_NOT_FOUND 7"), (FIXED, (0, 8), &[], "BODY_NOT_FOUND 8"),
        (FIXED, (7, 7), &[], "BODY_NOT_FOUND 7"), (FIXED, (1, 1), &[], "INVALID_QUERY slot_b"),
        (REVOLUTE, (0, 1), &[nan, 0.0], "INVALID_QUERY min"),
        (REVOLUTE, (0, 1), &[0.0, nan], "INVALID_QUERY max"),
        (REVOLUTE, (0, 1), &[INF, INF], "INVALID_QUERY min"),
        (REVOLUTE, (0, 1), &[-INF, -INF], "INVALID_QUERY max"),
        (REVOLUTE, (0, 1), &[1.0, -1.0], "INVALID_QUERY max"),
        (REVOLUTE, (0, 1), &[-far, 0.0], "INVALID_QUERY min"),
        (PRISMATIC, (0, 1), &[nan, 1.0], "INVALID_QUERY axis_x"),
        (PRISMATIC, (0, 1), &[1.0, far], "INVALID_QUERY axis_y"),
        (PRISMATIC, (0, 1), &[0.0, 0.0], "INVALID_QUERY axis"),
        (PRISMATIC, (0, 1), &[1.0, 0.0, 1.0, 0.0], "INVALID_QUERY max"),
        (DISTANCE, (0, 1), &[-1.0], "INVALID_QUERY length"),
        (DISTANCE, (0, 1), &[INF], "INVALID_QUERY length"),
        (SPRING, (0, 1), &[-1.0, 1.0, 1.0], "INVALID_QUERY length"),
        (SPRING, (0, 1), &[1.0, -1.0, 1.0], "INVALID_QUERY stiffness"),
        (SPRING, (0, 1), &[1.0, 1.0, -1.0], "INVALID_QUERY damping"),
    ];
    for (kind, bodies, numbers, wanted) in adds {
        let answer = named(scene.add(kind, bodies, CENTRES, numbers));
        assert_eq!(answer, wanted, "{kind} {numbers:?}");
    }
    for (word, field) in ["ax", "ay", "bx", "by"].into_iter().enumerate() {
        let mut anchors = CENTRES;
        anchors[word] = if word < 2 { nan } else { -far };
        let answer = named(scene.add(FIXED, (0, 1), anchors, &[]));
        assert_eq!(answer, format!("INVALID_QUERY {field}"));
    }
    // id, change, numbers, answer: the order is change, gone, numbers, for a joint of any kind.
    #[rustfmt::skip]
    let changes = [
        (99, 5, [nan; 3], "INVALID_QUERY change"),
        (wheel, 5, [nan; 3], "INVALID_QUERY change"),
        (99, VELOCITY, [nan; 3], "OK false"),
        (99, POSITION, [nan; 3], "OK false"),
        (wheel, VELOCITY, [nan, 1.0, 0.0], "INVALID_QUERY velocity"),
        (wheel, VELOCITY, [1.0, -1.0, 0.0], "INVALID_QUERY max_force"),
        (wheel, VELOCITY, [1.0, INF, 0.0], "INVALID_QUERY max_force"),
        (weld, VELOCITY, [nan, 1.0, 0.0], "INVALID_QUERY velocity"),
        (wheel, POSITION, [far, 1.0, 1.0], "INVALID_QUERY target"),
        (wheel, POSITION, [1.0, -1.0, 1.0], "INVALID_QUERY stiffness"),
        (weld, POSITION, [1.0, 1.0, nan], "INVALID_QUERY damping"),
    ];
    for (id, change, numbers, wanted) in changes {
        let answer = named(scene.change(id, change, &numbers));
        assert_eq!(answer, wanted, "{id} {change} {numbers:?}");
    }
    // The refused calls left no trace: not in the steps, not in the ids.
    let (mut control, ..) = refusing()?;
    scene.step(30)?;
    control.step(30)?;
    for slot in [1, 2] {
        assert_eq!(scene.pose(slot)?, control.pose(slot)?, "slot {slot}");
    }
    let next = control.add(FIXED, (0, 2), CENTRES, &[])?;
    assert_eq!(scene.add(FIXED, (0, 2), CENTRES, &[])?, next);

    Ok(())
}

/// Adds the joint, drives it, steps 60 frames. `false` when the add refuses a number.
fn survives(
    kind: u32,
    anchors: [f32; 4],
    numbers: &[f32],
    drive: Option<(u32, [f32; 3])>,
) -> Result<bool, Physics2DError> {
    let mut scene = Scene::pair(-G, 1.0)?;
    let id = match scene.add(kind, (0, 1), anchors, numbers) {
        Ok(id) => id,
        Err(Physics2DError::InvalidQuery { .. }) => return Ok(false),
        Err(err) => return Err(err),
    };
    if let Some((change, words)) = drive {
        check(scene.change(id, change, &words)?, words);
    }
    scene.step(60)?;
    Ok(true)
}

#[test]
fn no_accepted_number_panics() -> Fallible {
    let sizes = [0.0, 1.0e-45, 1.0e-20, 2.0e-7, 1.0, 1.0e7];
    let signed = [-INF, -1.0e7, -1.0, -1.0e-45, INF];
    let slide = [1.0, 0.0, -1.0, 1.0];
    #[rustfmt::skip]
    let kinds = [
        (FIXED, &[][..]), (REVOLUTE, &[-1.0, 1.0]), (PRISMATIC, &slide),
        (DISTANCE, &[1.0]), (SPRING, &[1.0, 10.0, 1.0]),
    ];
    let mut ran = 0;
    for (kind, numbers) in kinds {
        for value in [-1.0e7, 1.0e7] {
            ran += u32::from(survives(kind, [value; 4], numbers, None)?);
            ran += u32::from(survives(kind, [value, 0.0, -value, 0.0], numbers, None)?);
        }
        // Each number takes each value; then all of them take the same one.
        for value in sizes.into_iter().chain(signed) {
            for at in 0..numbers.len() {
                let mut changed = numbers.to_vec();
                changed[at] = value;
                ran += u32::from(survives(kind, CENTRES, &changed, None)?);
            }
            let same = vec![value; numbers.len()];
            ran += u32::from(survives(kind, CENTRES, &same, None)?);
        }
    }
    for target in [-1.0e7, 1.0e-45, 1.0e7] {
        for size in sizes {
            #[rustfmt::skip]
            let drives = [
                (VELOCITY, [target, size, 0.0]), (POSITION, [target, size, size]),
                (POSITION, [target, size, 0.0]), (POSITION, [target, 0.0, size]),
            ];
            for drive in drives {
                ran += u32::from(survives(REVOLUTE, CENTRES, &NO_LIMIT, Some(drive))?);
                ran += u32::from(survives(PRISMATIC, CENTRES, &slide, Some(drive))?);
            }
        }
    }
    check(ran > 250, ("few scenes ran", ran));
    Ok(())
}

/// One scene with every kind, `unit` world units per metre: the places it ends at, in metres.
fn measured(unit: f32) -> Result<Vec<f32>, Physics2DError> {
    let mut scene = Scene::new(-G, unit)?;
    scene.body(0, STILL, 0.0, 1.0)?;
    for (slot, x) in (1..).zip([1.0, 0.0, 0.0, 2.0, 1.0, 0.0, 1.0]) {
        scene.body(slot, DYNAMIC, x, 1.0)?;
    }
    scene.add(REVOLUTE, (0, 1), PIVOT, &[-2.5, 0.5])?;
    let wheel = scene.add(REVOLUTE, (0, 2), CENTRES, &NO_LIMIT)?;
    // A torque scales by the length unit squared, a force by the length unit.
    scene.change(wheel, VELOCITY, &[3.0, 0.2 * unit * unit])?;
    let lift = scene.add(PRISMATIC, (0, 3), CENTRES, &[0.0, 1.0, -INF, INF])?;
    scene.change(lift, VELOCITY, &[unit, 22.0 * unit])?;
    scene.add(SPRING, (0, 4), CENTRES, &[unit, 30.0, 1.0])?;
    scene.add(DISTANCE, (0, 5), CENTRES, &[2.0 * unit])?;
    let slider = [1.0, 0.0, -INF, 1.2 * unit];
    let slider = scene.add(PRISMATIC, (0, 6), CENTRES, &slider)?;
    scene.change(slider, POSITION, &[1.5 * unit, 40.0, 8.0])?;
    scene.add(FIXED, (0, 7), WELD, &[])?;
    scene.step(60)?;
    let mut ends = Vec::new();
    for slot in 1..8 {
        ends.extend(scene.pose(slot)?);
    }
    Ok(ends)
}

#[test]
fn pixels_match_metres() -> Fallible {
    let (metres, pixels) = (measured(1.0)?, measured(50.0)?);
    for (at, (metre, pixel)) in metres.iter().zip(&pixels).enumerate() {
        close(*pixel, *metre, 0.01, ("body", at / 3 + 1));
    }
    Ok(())
}

#[test]
fn engines_share_no_joint() -> Fallible {
    let (mut one, mut two) = (Scene::pair(-G, 1.0)?, Scene::pair(-G, 1.0)?);
    let first = one.add(FIXED, (0, 1), WELD, &[])?;
    // Each engine counts its own ids.
    assert_eq!(two.add(FIXED, (0, 1), WELD, &[])?, first);
    check(two.change(first, REMOVE, &[])?, "remove");
    for (scene, holds) in [(&mut one, true), (&mut two, false)] {
        scene.step(30)?;
        let y = scene.pose(1)?[1];
        check((y.abs() < 0.05) == holds, ("the other engine", holds, y));
    }
    Ok(())
}
