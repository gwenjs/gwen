//! The CCD rule of a world, through `set_global_ccd_enabled`.

use super::*;

type Checked<T = ()> = Result<T, Physics2DError>;

const DT: f32 = 1.0 / 60.0;
/// A ball at this speed moves 5 in a step, so it passes a wall at 7.5 in the second one.
const FAST: f32 = 300.0;

fn new_world(value: Option<bool>) -> PhysicsWorld {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    if let Some(enabled) = value {
        world.set_global_ccd_enabled(enabled);
    }
    world
}

/// A ball of radius 0.1 at `x = 0` that goes right at `vx`.
fn add_ball(
    world: &mut PhysicsWorld,
    slot: u32,
    y: f32,
    vx: f32,
    ccd_enabled: Option<bool>,
) -> Checked {
    let opts = BodyOptions {
        initial_velocity: (vx, 0.0),
        ccd_enabled,
        ..BodyOptions::default()
    };
    let handle = world.add_rigid_body(slot, 0.0, y, BodyType::Dynamic, opts)?;
    world.add_ball_collider(handle, 0.1, ColliderOptions::default())
}

/// A thin wall at `x = 7.5` with no CCD option. A dynamic one moves at `vx`.
fn add_wall(world: &mut PhysicsWorld, slot: u32, y: f32, kind: BodyType, vx: f32) -> Checked {
    let opts = BodyOptions {
        mass: 100.0,
        initial_velocity: (vx, 0.0),
        ..BodyOptions::default()
    };
    let handle = world.add_rigid_body(slot, 7.5, y, kind, opts)?;
    world.add_box_collider(handle, 0.05, 2.0, ColliderOptions::default())
}

fn run(world: &mut PhysicsWorld, steps: u32) -> Checked {
    for _ in 0..steps {
        world.step(DT)?;
    }
    Ok(())
}

fn pose(world: &PhysicsWorld, slot: u32) -> Checked<(f32, f32, f32)> {
    let found = world.get_position(slot);
    found.ok_or(Physics2DError::BodyNotFound { slot })
}

fn passed(world: &PhysicsWorld, ball: u32, wall: u32) -> Checked<bool> {
    Ok(pose(world, ball)?.0 > pose(world, wall)?.0)
}

/// Whether a fast ball in slot 1 goes through a wall in slot 2.
fn through(
    world: &mut PhysicsWorld,
    ball_ccd: Option<bool>,
    wall: BodyType,
    wall_vx: f32,
) -> Checked<bool> {
    add_ball(world, 1, 0.0, FAST, ball_ccd)?;
    add_wall(world, 2, 0.0, wall, wall_vx)?;
    run(world, 4)?;
    passed(world, 1, 2)
}

fn ccd_of(world: &PhysicsWorld, slot: u32) -> Option<bool> {
    let handle = world.entity_to_body.get(&slot)?;
    let body = world.rigid_body_set.get(*handle)?;
    Some(body.is_ccd_enabled())
}

#[test]
fn value_on_stops_at_walls() -> Checked {
    let mut got = Vec::new();
    for value in [Some(true), Some(false), None] {
        for wall in [BodyType::Dynamic, BodyType::Kinematic] {
            got.push(through(&mut new_world(value), None, wall, -1.0)?);
        }
    }
    assert_eq!(got, [false, false, true, true, true, true]);
    Ok(())
}

#[test]
fn older_bodies_do_not_change() -> Checked {
    // Turned on: the ball of slot 1 is older than the call, the one of slot 3 is not.
    let mut world = new_world(None);
    add_ball(&mut world, 1, 0.0, FAST, None)?;
    world.set_global_ccd_enabled(true);
    add_ball(&mut world, 3, 10.0, FAST, None)?;
    add_wall(&mut world, 2, 0.0, BodyType::Dynamic, -1.0)?;
    add_wall(&mut world, 4, 10.0, BodyType::Dynamic, -1.0)?;
    run(&mut world, 4)?;
    let turned_on = [passed(&world, 1, 2)?, passed(&world, 3, 4)?];

    // Turned off: the ball of slot 1 is made while on, the one of slot 3 after.
    let mut world = new_world(Some(true));
    add_ball(&mut world, 1, 0.0, FAST, None)?;
    add_wall(&mut world, 2, 0.0, BodyType::Dynamic, -1.0)?;
    add_wall(&mut world, 4, 10.0, BodyType::Dynamic, -1.0)?;
    world.set_global_ccd_enabled(false);
    add_ball(&mut world, 3, 10.0, FAST, None)?;
    run(&mut world, 4)?;
    let turned_off = [passed(&world, 1, 2)?, passed(&world, 3, 4)?];

    assert_eq!((turned_on, turned_off), ([true, false], [false, true]));
    Ok(())
}

#[test]
fn body_option_wins() -> Checked {
    let own_false = through(
        &mut new_world(Some(true)),
        Some(false),
        BodyType::Kinematic,
        0.0,
    )?;
    let mut got = vec![own_false];
    for value in [true, false] {
        let mut world = new_world(Some(value));
        got.push(through(&mut world, Some(true), BodyType::Dynamic, -1.0)?);
    }
    assert_eq!(got, [true, false, false]);
    Ok(())
}

#[test]
fn worlds_do_not_share() -> Checked {
    let (mut on, mut off) = (new_world(Some(true)), new_world(Some(false)));
    for world in [&mut on, &mut off] {
        add_ball(world, 1, 0.0, FAST, None)?;
        add_wall(world, 2, 0.0, BodyType::Dynamic, -1.0)?;
    }
    run(&mut on, 4)?;
    run(&mut off, 4)?;
    assert_eq!([passed(&on, 1, 2)?, passed(&off, 1, 2)?], [false, true]);
    Ok(())
}

#[test]
fn own_ccd_stops_at_dynamic_wall() -> Checked {
    let mut got = Vec::new();
    for preset in [QualityPreset::High, QualityPreset::Esport] {
        for wall_vx in [-1.0, -10.0] {
            for ball_first in [true, false] {
                let mut world = new_world(Some(true));
                world.set_quality_preset(preset);
                if ball_first {
                    add_ball(&mut world, 1, 0.0, FAST, Some(true))?;
                }
                add_wall(&mut world, 2, 0.0, BodyType::Dynamic, wall_vx)?;
                if !ball_first {
                    add_ball(&mut world, 1, 0.0, FAST, Some(true))?;
                }
                run(&mut world, 4)?;
                got.push(passed(&world, 1, 2)?);
            }
        }
    }
    assert_eq!(got, [false; 8]);
    Ok(())
}

/// Slot 3 is a ball with its own `true`, 1000 away: it lands on the floor of slot 4, friction sets
/// it spinning, then it loses its collider.
fn add_spinner_with_no_collider(world: &mut PhysicsWorld) -> Checked {
    let floor = world.add_rigid_body(4, 0.0, 999.0, BodyType::Fixed, BodyOptions::default())?;
    world.add_box_collider(floor, 50.0, 0.5, ColliderOptions::default())?;
    let opts = BodyOptions {
        initial_velocity: (10.0, -10.0),
        ccd_enabled: Some(true),
        ..BodyOptions::default()
    };
    let ball = world.add_rigid_body(3, 0.0, 1000.0, BodyType::Dynamic, opts)?;
    let named = ColliderOptions {
        collider_id: 0,
        ..ColliderOptions::default()
    };
    world.add_ball_collider(ball, 0.1, named)?;
    run(world, 10)?;
    world.remove_collider(3, 0)
}

#[test]
fn far_own_ccd_takes_nothing() -> Checked {
    let mut world = new_world(Some(true));
    add_ball(&mut world, 3, 1000.0, FAST, Some(true))?;
    let beside_ball = through(&mut world, None, BodyType::Dynamic, -1.0)?;

    // With no collider it can reach nothing, even while it spins.
    let mut world = new_world(Some(true));
    add_spinner_with_no_collider(&mut world)?;
    let angle = pose(&world, 3)?.2;
    let beside_spinner = through(&mut world, None, BodyType::Dynamic, -1.0)?;
    let spins = pose(&world, 3)?.2 != angle;

    assert_eq!((beside_ball, beside_spinner, spins), (false, false, true));
    Ok(())
}

#[test]
fn ccd_only_while_fast() -> Checked {
    let mut world = new_world(Some(true));
    // Half the thickness of the ball in one step is a speed of 3.
    for (slot, speed) in [(1, 4.0), (2, 2.0), (3, 0.0)] {
        add_ball(&mut world, slot, slot as f32 * 10.0, speed, None)?;
    }
    // A long wall that only turns: its ends move more than half its thickness.
    add_wall(&mut world, 4, 40.0, BodyType::Dynamic, 0.0)?;
    if let Some(body) = world
        .entity_to_body
        .get(&4)
        .and_then(|&handle| world.rigid_body_set.get_mut(handle))
    {
        body.set_angvel(1.0, true);
    }
    run(&mut world, 1)?;
    let first = [1, 2, 3, 4].map(|slot| ccd_of(&world, slot));
    world.set_linear_velocity(1, 2.0, 0.0);
    run(&mut world, 1)?;
    assert_eq!(
        (first, ccd_of(&world, 1)),
        (
            [Some(true), Some(false), Some(false), Some(true)],
            Some(false)
        )
    );
    Ok(())
}

#[test]
fn remade_slot_follows_value() -> Checked {
    let mut world = new_world(Some(true));
    add_wall(&mut world, 2, 0.0, BodyType::Dynamic, -1.0)?;
    add_wall(&mut world, 4, 10.0, BodyType::Dynamic, -1.0)?;
    // Slot 1 is first made while off and slot 3 while on. Each is remade with the other value.
    world.set_global_ccd_enabled(false);
    add_ball(&mut world, 1, 0.0, FAST, None)?;
    world.set_global_ccd_enabled(true);
    add_ball(&mut world, 3, 10.0, FAST, None)?;
    world.remove_rigid_body(1);
    world.remove_rigid_body(3);
    add_ball(&mut world, 1, 0.0, FAST, None)?;
    world.set_global_ccd_enabled(false);
    add_ball(&mut world, 3, 10.0, FAST, None)?;
    run(&mut world, 4)?;
    assert_eq!(
        [passed(&world, 1, 2)?, passed(&world, 3, 4)?],
        [false, true]
    );
    Ok(())
}

#[test]
fn removed_body_leaves_sets() -> Checked {
    let mut world = new_world(Some(true));
    add_ball(&mut world, 1, 0.0, 0.0, None)?;
    add_ball(&mut world, 2, 10.0, 0.0, Some(true))?;
    let held = (world.default_ccd.len(), world.own_ccd.len());
    world.remove_rigid_body(1);
    world.remove_rigid_body(2);
    let left = (world.default_ccd.len(), world.own_ccd.len());
    assert_eq!((held, left), ((1, 1), (0, 0)));
    Ok(())
}

/// 300 moving bodies on a floor, every tenth a ball with its own CCD, and a ball and a wall far
/// above. `churn` adds then removes 2000 bodies before the first step, so the sets of the rule
/// grow and hold the same bodies in another order. Returns the poses of the 300, as bits, and
/// whether the ball far above passed its wall.
fn crowd(churn: bool) -> Checked<(Vec<[u32; 3]>, bool)> {
    let mut world = PhysicsWorld::new(0.0, -9.81);
    world.set_quality_preset(QualityPreset::Esport);
    world.set_global_ccd_enabled(true);
    let floor = world.add_rigid_body(500, 0.0, -0.75, BodyType::Fixed, BodyOptions::default())?;
    world.add_box_collider(floor, 60.0, 0.5, ColliderOptions::default())?;
    for slot in 0..300u32 {
        let own = slot % 10 == 0;
        let speed = if own { 120.0 } else { 40.0 };
        let opts = BodyOptions {
            initial_velocity: (if slot % 2 == 0 { speed } else { -speed }, 0.0),
            ccd_enabled: own.then_some(true),
            ..BodyOptions::default()
        };
        let x = (slot % 50) as f32 * 1.1 - 27.0;
        let y = 0.3 + (slot / 50) as f32 * 1.05;
        let handle = world.add_rigid_body(slot, x, y, BodyType::Dynamic, opts)?;
        if own {
            world.add_ball_collider(handle, 0.2, ColliderOptions::default())?;
        } else {
            world.add_box_collider(handle, 0.5, 0.5, ColliderOptions::default())?;
        }
    }
    add_ball(&mut world, 501, 200.0, FAST, None)?;
    add_wall(&mut world, 502, 200.0, BodyType::Dynamic, -1.0)?;
    if churn {
        for slot in 1000..3000 {
            world.add_rigid_body(slot, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        }
        for slot in 1000..3000 {
            world.remove_rigid_body(slot);
        }
    }
    run(&mut world, 60)?;
    let mut poses = Vec::new();
    for slot in 0..300 {
        let (x, y, angle) = pose(&world, slot)?;
        poses.push([x, y, angle].map(f32::to_bits));
    }
    Ok((poses, passed(&world, 501, 502)?))
}

#[test]
fn table_order_is_ignored() -> Checked {
    let (plain, _) = crowd(false)?;
    let (churned, ball_passed) = crowd(true)?;
    assert_eq!((plain == churned, ball_passed), (true, false));
    Ok(())
}
