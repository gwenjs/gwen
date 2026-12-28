//! The 3D character controller on a real world with real steps, to +x and to -x.

use super::*;

type Checked<T = ()> = Result<T, Physics3DError>;
/// `(grounded, normal, ground entity)` of one controller slot.
type Look = (f32, Vector, u32);

const DT: f32 = 1.0 / 60.0;
const DIRS: [f32; 2] = [1.0, -1.0];
/// Centre height of a resting hero: radius 0.3, half height 0.5, skin 0.02.
const REST: f32 = 0.82;
const STATIC: u32 = GROUND_ENTITY_STATIC;
const NO_HIT: Look = (0.0, Vector::Y, u32::MAX);
const FIXED: u8 = 0;
const DYNAMIC: u8 = 1;
const KINEMATIC: u8 = 2;

fn new_world() -> PhysicsWorld3D {
    PhysicsWorld3D::new(0.0, -9.81, 0.0)
}

fn floor_shape() -> ColliderBuilder {
    ColliderBuilder::cuboid(50.0, 0.5, 50.0)
}

/// A world with a static floor, its top at `y = 0`.
fn floored() -> PhysicsWorld3D {
    let mut world = new_world();
    solid(&mut world, floor_shape().translation(Vector::Y * -0.5));
    world
}

fn solid(world: &mut PhysicsWorld3D, shape: ColliderBuilder) {
    world.collider_set.insert(shape);
}

/// A static box of half sizes `(hx, hy, 5)` centred on `(x, y)`.
fn block(x: f32, y: f32, hx: f32, hy: f32) -> ColliderBuilder {
    ColliderBuilder::cuboid(hx, hy, 5.0).translation(Vector::new(x, y, 0.0))
}

fn body(world: &mut PhysicsWorld3D, entity: u32, kind: u8, x: f32, y: f32) {
    assert_eq!(
        u8::from(world.add_body(entity, x, y, 0.0, kind, 1.0, 0.0, 0.0)),
        1
    );
}

fn attach(world: &mut PhysicsWorld3D, entity: u32, shape: ColliderBuilder) {
    let handle = world.entity_handles[&entity];
    world
        .collider_set
        .insert_with_parent(shape, handle, &mut world.rigid_body_set);
}

fn capsule() -> ColliderBuilder {
    ColliderBuilder::capsule_y(0.5, 0.3)
}

fn control(world: &mut PhysicsWorld3D, entity: u32, step: f32, snap: f32) -> Checked<u32> {
    world.add_character_controller(entity, step, 46.0, 0.02, snap, true, true)
}

/// A hero of entity 0 at `(x, y)` with the given colliders, then one step.
fn hero_with(
    world: &mut PhysicsWorld3D,
    (x, y): (f32, f32),
    (step, snap): (f32, f32),
    shapes: Vec<ColliderBuilder>,
) -> Checked {
    body(world, 0, KINEMATIC, x, y);
    for shape in shapes {
        attach(world, 0, shape);
    }
    control(world, 0, step, snap)?;
    world.step(DT)
}

fn hero(world: &mut PhysicsWorld3D, x: f32, y: f32) -> Checked {
    hero_with(world, (x, y), (0.5, 0.2), vec![capsule()])
}

fn look(world: &PhysicsWorld3D, slot: usize) -> Look {
    let s = &world.cc_state[slot * CC_STATE_STRIDE..][..CC_STATE_STRIDE];
    (s[0], Vector::new(s[1], s[2], s[3]), s[4].to_bits())
}

fn pos(world: &PhysicsWorld3D, entity: u32) -> Vector {
    world.rigid_body_set[world.entity_handles[&entity]].translation()
}

/// Moves entity 0 and steps the world, `frames` times. Returns the count of grounded frames.
fn run(world: &mut PhysicsWorld3D, vx: f32, vy: f32, frames: usize) -> Checked<usize> {
    let mut grounded = 0;
    for _ in 0..frames {
        world.character_controller_move(0, vx, vy, 0.0, DT)?;
        grounded += usize::from(look(world, 0).0 == 1.0);
        world.step(DT)?;
    }
    Ok(grounded)
}

#[track_caller]
fn holds(condition: bool, seen: impl std::fmt::Debug) {
    assert_eq!(u8::from(condition), 1, "seen: {seen:?}");
}

#[track_caller]
fn ground_is(world: &PhysicsWorld3D, normal: Vector, ground: u32) {
    let seen = look(world, 0);
    holds(
        seen.0 == 1.0 && (seen.1 - normal).length() < 0.01 && seen.2 == ground,
        seen,
    );
}

/// A slope of `degrees` that starts at `x = dir` and goes up toward `dir`.
fn slope(world: &mut PhysicsWorld3D, dir: f32, degrees: f32) {
    let (sin, cos) = degrees.to_radians().sin_cos();
    let centre = Vector::new(
        dir * (1.0 + 5.0 * cos + 0.5 * sin),
        5.0 * sin - 0.5 * cos,
        0.0,
    );
    let turn = Vector::Z * (dir * degrees.to_radians());
    solid(
        world,
        block(0.0, 0.0, 5.0, 0.5).translation(centre).rotation(turn),
    );
}

fn slope_normal(dir: f32, degrees: f32) -> Vector {
    let (sin, cos) = degrees.to_radians().sin_cos();
    Vector::new(-dir * sin, cos, 0.0)
}

/// Centre height of a hero that rests on [`slope`] at `dir * x`.
fn on_slope(x: f32, degrees: f32) -> f32 {
    let a = degrees.to_radians();
    (x - 1.0) * a.tan() + 0.32 / a.cos() + 0.5
}

#[test]
fn normal_and_entity() -> Checked {
    for dir in DIRS {
        let mut world = floored();
        hero(&mut world, 0.0, REST)?;
        run(&mut world, 0.0, -3.0, 1)?;
        ground_is(&world, Vector::Y, STATIC);
        run(&mut world, 3.0 * dir, -3.0, 5)?;
        ground_is(&world, Vector::Y, STATIC);

        let mut world = new_world();
        body(&mut world, 7, FIXED, 0.0, -0.5);
        attach(&mut world, 7, floor_shape());
        hero(&mut world, 0.0, REST)?;
        run(&mut world, 3.0 * dir, -3.0, 5)?;
        ground_is(&world, Vector::Y, 7);

        let mut world = floored();
        slope(&mut world, dir, 27.0);
        hero(&mut world, 4.0 * dir, on_slope(4.0, 27.0))?;
        run(&mut world, 0.0, -3.0, 2)?;
        ground_is(&world, slope_normal(dir, 27.0), STATIC);
        run(&mut world, 3.0 * dir, -3.0, 5)?;
        ground_is(&world, slope_normal(dir, 27.0), STATIC);
    }
    Ok(())
}

#[test]
fn air_and_jump_not_grounded() -> Checked {
    for dir in DIRS {
        for jump in [0.5, 3.0] {
            let mut world = floored();
            hero(&mut world, 0.0, REST)?;
            assert_eq!(run(&mut world, 0.0, 0.0, 3)?, 3, "at rest first");
            assert_eq!(run(&mut world, 3.0 * dir, jump, 10)?, 0, "jump {jump}");
        }
        let mut world = floored();
        solid(&mut world, block(2.0 * dir, 5.0, 0.5, 5.0));
        hero(&mut world, 0.0, 5.0)?;
        assert_eq!(run(&mut world, 0.0, 0.0, 3)?, 0, "in the air");
        assert_eq!(run(&mut world, 6.0 * dir, -0.5, 30)?, 0, "by a wall");
        holds(pos(&world, 0).x * dir > 1.1, pos(&world, 0));
    }
    Ok(())
}

#[test]
fn grounded_with_no_fall_speed() -> Checked {
    for dir in DIRS {
        for (vx, vy) in [(0.0, 0.0), (3.0 * dir, 0.0), (0.0, -3.0), (3.0 * dir, -3.0)] {
            let mut world = floored();
            hero(&mut world, 0.0, REST)?;
            assert_eq!(run(&mut world, vx, vy, 30)?, 30, "vx {vx} vy {vy}");
        }
    }
    Ok(())
}

#[test]
fn wall_keeps_floor_normal() -> Checked {
    for dir in DIRS {
        for vy in [0.0, -3.0] {
            let mut world = floored();
            solid(&mut world, block(2.0 * dir, 5.0, 0.5, 5.0));
            hero(&mut world, 0.0, REST)?;
            run(&mut world, 3.0 * dir, vy, 60)?;
            holds(pos(&world, 0).x * dir > 1.1, pos(&world, 0));
            ground_is(&world, Vector::Y, STATIC);

            let mut world = floored();
            body(&mut world, 3, DYNAMIC, dir, 0.4);
            attach(&mut world, 3, ColliderBuilder::cuboid(0.4, 0.4, 0.4));
            hero(&mut world, 0.0, REST)?;
            assert_eq!(run(&mut world, 3.0 * dir, vy, 40)?, 40, "vy {vy}");
            holds(pos(&world, 3).x * dir > 1.2, pos(&world, 3));
            ground_is(&world, Vector::Y, STATIC);
        }

        // A slope beside the hero does not take over the floor, whichever is looked at first.
        for slope_first in [true, false] {
            let mut world = new_world();
            if slope_first {
                slope(&mut world, dir, 27.0);
            }
            solid(&mut world, floor_shape().translation(Vector::Y * -0.5));
            if !slope_first {
                slope(&mut world, dir, 27.0);
            }
            hero(&mut world, 0.9 * dir, REST)?;
            run(&mut world, 0.0, 0.0, 1)?;
            ground_is(&world, Vector::Y, STATIC);
        }

        // A low dynamic box on a platform is pushed as on a floor, never climbed.
        let floor = crate_push(dir, floor_shape().translation(Vector::Y * 9.5), false)?;
        let platform = crate_push(dir, ColliderBuilder::cuboid(8.0, 0.5, 2.0), true)?;
        holds((platform - floor).abs() < 0.1, (floor, platform));
    }
    Ok(())
}

/// Walks a hero into a low dynamic box, on a ground with its top at `y = 10`, and returns how
/// far it went.
fn crate_push(dir: f32, ground: ColliderBuilder, kinematic: bool) -> Checked<f32> {
    let mut world = new_world();
    if kinematic {
        body(&mut world, 5, KINEMATIC, 0.0, 9.5);
        attach(&mut world, 5, ground);
    } else {
        solid(&mut world, ground);
    }
    body(&mut world, 3, DYNAMIC, dir, 10.2);
    attach(&mut world, 3, ColliderBuilder::cuboid(0.2, 0.2, 0.2));
    hero(&mut world, 0.0, 10.0 + REST)?;
    let vy = if kinematic { -3.0 } else { 0.0 };
    run(&mut world, 3.0 * dir, vy, 40)?;
    Ok(pos(&world, 0).x)
}

#[test]
fn sensors_are_not_solid() -> Checked {
    for dir in DIRS {
        let mut world = floored();
        solid(&mut world, block(2.0 * dir, 5.0, 0.5, 5.0).sensor(true));
        hero(&mut world, 0.0, REST)?;
        run(&mut world, 3.0 * dir, -3.0, 80)?;
        holds(pos(&world, 0).x * dir > 3.5, pos(&world, 0));

        let mut world = new_world();
        solid(&mut world, block(0.0, -0.5, 50.0, 0.5).sensor(true));
        hero(&mut world, 0.0, REST)?;
        assert_eq!(run(&mut world, 3.0 * dir, 0.0, 3)?, 0, "a sensor floor");

        let mut world = floored();
        let shapes = vec![ColliderBuilder::ball(1.5).sensor(true), capsule()];
        hero_with(&mut world, (0.0, 2.0), (0.0, 0.2), shapes)?;
        run(&mut world, 3.0 * dir, -3.0, 40)?;
        holds(pos(&world, 0).y < 0.9, pos(&world, 0));
    }
    Ok(())
}

#[test]
fn groups_filter_both_ways() -> Checked {
    let groups =
        |of: Group, with: Group| InteractionGroups::new(of, with, InteractionTestMode::And);
    let (one, two, three) = (Group::GROUP_1, Group::GROUP_2, Group::GROUP_3);
    let cases = [
        (groups(two, Group::ALL), false),
        (groups(three, Group::ALL - one), false),
        (groups(three, Group::ALL), true),
    ];
    for dir in DIRS {
        for (wall, stops) in cases {
            let mut world = floored();
            let shape = block(2.0 * dir, 5.0, 0.5, 5.0).collision_groups(wall);
            solid(&mut world, shape);
            let shapes = vec![capsule().collision_groups(groups(one, Group::ALL - two))];
            hero_with(&mut world, (0.0, REST), (0.5, 0.2), shapes)?;
            run(&mut world, 3.0 * dir, -3.0, 80)?;
            holds(
                (pos(&world, 0).x * dir < 1.3) == stops,
                (wall, pos(&world, 0)),
            );

            let mut world = new_world();
            solid(
                &mut world,
                floor_shape()
                    .translation(Vector::Y * -0.5)
                    .collision_groups(wall),
            );
            let shapes = vec![capsule().collision_groups(groups(one, Group::ALL - two))];
            hero_with(&mut world, (0.0, REST), (0.5, 0.2), shapes)?;
            let grounded = if stops { 3 } else { 0 };
            assert_eq!(run(&mut world, 0.0, 0.0, 3)?, grounded, "floor {wall:?}");
        }
    }
    Ok(())
}

#[test]
fn step_ignores_fall_speed() -> Checked {
    for dir in DIRS {
        for (speed, vy) in [3.0, 6.0]
            .into_iter()
            .flat_map(|v| [(v, 0.0), (v, -0.5), (v, -3.0)])
        {
            for from in [0.0, 0.013, 0.03, 0.05, 0.07, 0.09] {
                for (height, climbs) in [(0.4, true), (0.6, false)] {
                    let mut world = floored();
                    solid(
                        &mut world,
                        block(3.0 * dir, height / 2.0, 1.0, height / 2.0),
                    );
                    hero(&mut world, -dir * from, REST)?;
                    // Three metres of walk: onto the step, never past it.
                    run(&mut world, speed * dir, vy, (180.0 / speed) as usize)?;
                    let at = pos(&world, 0);
                    let up = at.x * dir > 2.0 && at.y > REST + 0.35;
                    let case = (dir, speed, vy, from, height, at);
                    holds(up == climbs && (climbs || at.x * dir < 1.7), case);
                }
            }
        }
    }
    Ok(())
}

#[test]
fn slow_walk_climbs_at_high_frame_rates() -> Checked {
    for dir in DIRS {
        for (hz, speed, step) in [(144.0, 0.3, 0.3), (144.0, 0.5, 0.3), (480.0, 0.3, 0.25)] {
            for vy in [-0.5, -3.0] {
                let mut world = floored();
                solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, step)));
                hero(&mut world, 0.0, REST)?;
                let mut top = REST;
                for _ in 0..(8.0 * hz) as usize {
                    world.character_controller_move(0, speed * dir, vy, 0.0, 1.0 / hz)?;
                    world.step(1.0 / hz)?;
                    top = top.max(pos(&world, 0).y);
                }
                holds(top > REST + step - 0.03, (dir, hz, speed, vy, top));
            }
        }
    }
    Ok(())
}

#[test]
fn slopes_follow_limit() -> Checked {
    for dir in DIRS {
        for vy in [0.0, -3.0] {
            let mut world = floored();
            slope(&mut world, dir, 27.0);
            hero(&mut world, 0.0, REST)?;
            assert_eq!(run(&mut world, 3.0 * dir, vy, 80)?, 80, "27, vy {vy}");
            holds(pos(&world, 0).y > 1.5, pos(&world, 0));

            let mut world = floored();
            slope(&mut world, dir, 56.0);
            hero(&mut world, 0.0, REST)?;
            run(&mut world, 3.0 * dir, vy, 80)?;
            holds(pos(&world, 0).y < 1.2, pos(&world, 0));
        }
        let mut world = floored();
        slope(&mut world, dir, 56.0);
        hero(&mut world, 3.0 * dir, on_slope(3.0, 56.0))?;
        run(&mut world, 0.0, 0.0, 2)?;
        ground_is(&world, slope_normal(dir, 56.0), STATIC);
        let from = pos(&world, 0);
        run(&mut world, 0.0, -3.0, 30)?;
        holds(from.y - pos(&world, 0).y > 0.5, (from, pos(&world, 0)));
    }
    Ok(())
}

#[test]
fn snap_down_slope() -> Checked {
    for dir in DIRS {
        for (snap, vy, stays) in [
            (0.2, 0.0, true),
            (0.2, -3.0, true),
            (0.0, 0.0, false),
            (0.0, -3.0, true),
        ] {
            let mut world = floored();
            slope(&mut world, dir, 27.0);
            let start = (5.0 * dir, on_slope(5.0, 27.0));
            hero_with(&mut world, start, (0.5, snap), vec![capsule()])?;
            let grounded = run(&mut world, -3.0 * dir, vy, 40)?;
            let down = start.1 - pos(&world, 0).y;
            let kept = grounded == 40 && down > 0.8;
            let left = grounded < 5 && down < 0.1;
            holds(
                if stays { kept } else { left },
                (dir, snap, vy, grounded, down),
            );
        }
    }
    Ok(())
}

/// A platform of entity 5 with its top at `y = 10`, and nothing else.
fn platform() -> PhysicsWorld3D {
    let mut world = new_world();
    body(&mut world, 5, KINEMATIC, 0.0, 9.5);
    attach(&mut world, 5, ColliderBuilder::cuboid(8.0, 0.5, 2.0));
    world
}

/// Moves the platform at `velocity`, the heroes at `(vx, vy)`, then steps. Returns how many
/// heroes are grounded.
fn ride(
    world: &mut PhysicsWorld3D,
    velocity: Vector,
    (vx, vy): (f32, f32),
    heroes: u32,
) -> Checked<usize> {
    let handle = world.entity_handles[&5];
    let next = world.rigid_body_set[handle].translation() + velocity * DT;
    world.rigid_body_set[handle].set_next_kinematic_translation(next);
    let mut grounded = 0;
    for entity in 0..heroes {
        world.character_controller_move(entity, vx, vy, 0.0, DT)?;
        grounded += usize::from(look(world, entity as usize).0 == 1.0);
    }
    world.step(DT)?;
    Ok(grounded)
}

#[test]
fn platform_carries_once() -> Checked {
    for dir in DIRS {
        for velocity in [
            Vector::X * 2.0 * dir,
            Vector::Y * 2.0,
            // Rises farther in one step than the hero looks for a ground.
            Vector::Y * 4.0,
            Vector::Y * -2.0,
            Vector::ZERO,
        ] {
            for (vx, vy) in [(0.0, 0.0), (0.0, -3.0), (3.0 * dir, 0.0), (3.0 * dir, -3.0)] {
                let mut world = platform();
                hero(&mut world, 0.0, 10.0 + REST)?;
                for _ in 0..3 {
                    ride(&mut world, velocity, (vx, vy), 1)?;
                }
                let from = pos(&world, 0);
                let mut grounded = 0;
                for _ in 0..60 {
                    grounded += ride(&mut world, velocity, (vx, vy), 1)?;
                }
                let moved = pos(&world, 0) - from;
                let wanted = velocity + Vector::X * vx;
                let case = (velocity, vx, vy, moved, grounded);
                holds(
                    (moved - wanted).abs().max_element() < 0.01 && grounded == 60,
                    case,
                );
                assert_eq!(look(&world, 0).2, 5);
            }
        }
    }
    Ok(())
}

#[test]
fn carried_wall_and_pair() -> Checked {
    for dir in DIRS {
        let velocity = Vector::X * 2.0 * dir;
        let mut world = platform();
        solid(&mut world, block(1.5 * dir, 11.1, 0.1, 1.0));
        hero(&mut world, 0.0, 10.0 + REST)?;
        for _ in 0..60 {
            ride(&mut world, velocity, (0.0, 0.0), 1)?;
        }
        let x = pos(&world, 0).x * dir;
        holds(x > 1.0 && x < 1.09, x);

        let mut world = platform();
        hero(&mut world, -0.8, 10.0 + REST)?;
        body(&mut world, 1, KINEMATIC, 0.8, 10.0 + REST);
        attach(&mut world, 1, capsule());
        assert_eq!(control(&mut world, 1, 0.5, 0.2), Ok(1));
        world.step(DT)?;
        for _ in 0..3 {
            ride(&mut world, velocity, (0.0, 0.0), 2)?;
        }
        let from = [pos(&world, 0), pos(&world, 1)];
        for _ in 0..60 {
            assert_eq!(ride(&mut world, velocity, (0.0, 0.0), 2)?, 2);
        }
        for (entity, from) in (0..).zip(from) {
            let moved = pos(&world, entity) - from;
            holds((moved - velocity).length() < 0.01, (entity, moved));
        }
    }
    Ok(())
}

#[test]
fn lost_ground_gives_no_hit() -> Checked {
    for dir in DIRS {
        let mut world = new_world();
        body(&mut world, 7, FIXED, 0.0, -0.5);
        attach(&mut world, 7, floor_shape());
        hero(&mut world, 0.0, REST)?;
        assert_eq!(control(&mut world, 0, 0.5, 0.2), Ok(0), "the same slot");
        assert_eq!(run(&mut world, 3.0 * dir, 0.0, 2)?, 2, "at rest first");
        assert_eq!(u8::from(world.remove_body(7)), 1);
        world.step(DT)?;
        run(&mut world, 3.0 * dir, -3.0, 1)?;
        assert_eq!(look(&world, 0), NO_HIT, "the ground is gone");

        for shapes in [vec![], vec![capsule().sensor(true)]] {
            let mut world = floored();
            hero_with(&mut world, (0.0, REST), (0.5, 0.2), vec![capsule()])?;
            assert_eq!(run(&mut world, 0.0, 0.0, 1)?, 1, "at rest first");
            assert_eq!(u8::from(world.remove_body(0)), 1);
            body(&mut world, 0, KINEMATIC, 0.0, REST);
            for shape in shapes {
                attach(&mut world, 0, shape);
            }
            world.step(DT)?;
            run(&mut world, 3.0 * dir, -3.0, 3)?;
            assert_eq!(look(&world, 0), NO_HIT, "nothing solid on the hero");
            assert_eq!(pos(&world, 0), Vector::new(0.0, REST, 0.0));
        }
    }
    Ok(())
}

/// Walks at `vx` and jumps at `vy` under gravity. Returns the highest and the last centre.
fn leap(
    world: &mut PhysicsWorld3D,
    vx: f32,
    mut vy: f32,
    dt: f32,
    frames: usize,
) -> Checked<(f32, f32)> {
    let mut top = f32::MIN;
    for _ in 0..frames {
        world.character_controller_move(0, vx, vy, 0.0, dt)?;
        world.step(dt)?;
        vy -= 9.81 * dt;
        top = top.max(pos(world, 0).y);
    }
    Ok((top, pos(world, 0).y))
}

#[test]
fn platform_lets_a_jump_leave() -> Checked {
    for dir in DIRS {
        for (hz, jump) in [(60.0, 3.0), (120.0, 5.0), (144.0, 6.0)] {
            let mut world = floored();
            hero(&mut world, 0.0, REST)?;
            let floor = leap(&mut world, 3.0 * dir, jump, 1.0 / hz, hz as usize / 3)?.0 - REST;
            let mut world = platform();
            hero(&mut world, 0.0, 10.0 + REST)?;
            let top = leap(&mut world, 3.0 * dir, jump, 1.0 / hz, hz as usize / 3)?.0;
            let rise = top - 10.0 - REST;
            holds(
                floor > 0.4 && (rise - floor).abs() < 0.05,
                (hz, floor, rise),
            );
        }
    }
    Ok(())
}

/// A static box between `from` and `to` in `dir * x`, and between `low` and `high` in `y`.
fn ledge(dir: f32, (from, to): (f32, f32), (low, high): (f32, f32)) -> ColliderBuilder {
    let (x, y) = (dir * (from + to) / 2.0, (low + high) / 2.0);
    block(x, y, (to - from) / 2.0, (high - low) / 2.0)
}

#[test]
fn airborne_hero_falls_past_a_ledge_it_cannot_climb() -> Checked {
    for dir in DIRS {
        // Heavy dynamic boxes: the auto-step refuses them, whatever their height.
        for height in [0.8, 0.9, 1.0] {
            let mut world = floored();
            body(&mut world, 3, DYNAMIC, 1.6 * dir, height / 2.0);
            let shape = ColliderBuilder::cuboid(0.5, height / 2.0, 0.5).density(1000.0);
            attach(&mut world, 3, shape);
            hero(&mut world, 0.0, REST)?;
            let last = leap(&mut world, 3.0 * dir, 3.0, DT, 180)?.1;
            holds(last < REST + 0.05, ("dynamic", height, last));
        }
        for gap in [0.5, 0.8, 1.1] {
            let mut world = floored();
            solid(&mut world, ledge(dir, (0.3 + gap, 4.0), (0.0, 1.0)));
            hero(&mut world, 0.0, REST)?;
            let last = leap(&mut world, 3.0 * dir, 3.0, DT, 180)?.1;
            holds(last < REST + 0.05, ("static", gap, last));
        }
        // A sill too narrow to stand on, then a ledge under a ceiling too low to step.
        let sill = [
            ledge(dir, (1.0, 2.0), (0.0, 10.0)),
            ledge(dir, (0.95, 1.0), (0.85, 0.9)),
        ];
        let ceiling = [
            ledge(dir, (1.0, 4.0), (0.0, 0.8)),
            ledge(dir, (-4.0, 4.0), (2.05, 3.0)),
        ];
        for shapes in [sill, ceiling] {
            let mut world = floored();
            for shape in shapes {
                solid(&mut world, shape);
            }
            hero(&mut world, 0.0, 1.22)?;
            run(&mut world, 3.0 * dir, -3.0, 90)?;
            holds(pos(&world, 0).y < REST + 0.05, pos(&world, 0));
        }
        // A step within reach, but from the air: no ground under, so the fall holds.
        let mut world = floored();
        solid(&mut world, ledge(dir, (0.6, 40.0), (0.0, 0.8)));
        hero(&mut world, 0.0, 1.3)?;
        run(&mut world, 3.0 * dir, -3.0, 180)?;
        holds(pos(&world, 0).y < REST + 0.05, pos(&world, 0));
        // Just above the floor, under a ceiling, with no snap: a push alone does not float.
        let mut world = floored();
        solid(&mut world, ledge(dir, (0.3, 4.0), (0.0, 0.45)));
        solid(&mut world, ledge(dir, (-4.0, 4.0), (1.7, 3.0)));
        let start = (0.0, REST + 0.05);
        hero_with(&mut world, start, (0.5, 0.0), vec![capsule()])?;
        run(&mut world, 3.0 * dir, -3.0, 90)?;
        holds(pos(&world, 0).y < REST + 0.01, pos(&world, 0));
    }
    Ok(())
}

#[test]
fn equal_grounds_give_the_nearest() -> Checked {
    for dir in DIRS {
        for (thick, plate_first) in [0.02, 0.04, 0.045]
            .into_iter()
            .flat_map(|t| [(t, true), (t, false)])
        {
            let mut world = new_world();
            if !plate_first {
                solid(&mut world, floor_shape().translation(Vector::Y * -0.5));
            }
            body(&mut world, 5, KINEMATIC, 0.0, thick / 2.0);
            attach(
                &mut world,
                5,
                ColliderBuilder::cuboid(8.0, thick / 2.0, 2.0),
            );
            if plate_first {
                solid(&mut world, floor_shape().translation(Vector::Y * -0.5));
            }
            hero(&mut world, 0.0, thick + REST)?;
            let velocity = Vector::X * dir;
            for _ in 0..3 {
                ride(&mut world, velocity, (0.0, 0.0), 1)?;
            }
            let from = pos(&world, 0).x;
            for _ in 0..60 {
                ride(&mut world, velocity, (0.0, 0.0), 1)?;
            }
            let moved = (pos(&world, 0).x - from) * dir;
            let case = (thick, plate_first, moved, look(&world, 0));
            holds((moved - 1.0).abs() < 0.01 && look(&world, 0).2 == 5, case);
        }
    }
    Ok(())
}

#[test]
fn one_way_and_no_entity_meets() -> Checked {
    for dir in DIRS {
        // The hero is not entity 0: a collider of the world has the user data of that slot.
        let mut world = floored();
        body(&mut world, 4, KINEMATIC, 0.0, REST);
        attach(&mut world, 4, capsule());
        control(&mut world, 4, 0.5, 0.2)?;
        solid(&mut world, block(0.62 * dir, 1.0, 0.3, 1.0));
        world.character_listen(4, true)?;
        world.step(DT)?;
        world.character_controller_move(4, 3.0 * dir, -3.0, 0.0, DT)?;
        let listed = |world: &PhysicsWorld3D| {
            // SAFETY: the list of a live world is at least 8 words.
            let words = unsafe { std::slice::from_raw_parts(world.character_meets_ptr(), 8) };
            (words[0], words[1], words[7])
        };
        assert_eq!(look(&world, 0).2, STATIC, "on the world");
        assert_eq!(listed(&world).0, 0, "no entity, no entry");

        body(&mut world, 7, FIXED, -0.62 * dir, 1.0);
        world.add_box_collider(7, 0.3, 1.0, 1.0, 0.0, 0.0, 0.0, false, 0.5, 0.0, 1, 1, 0)?;
        world.set_one_way(7, 0, Some(1))?;
        world.step(DT)?;
        world.character_controller_move(4, -3.0 * dir, -3.0, 0.0, DT)?;
        assert_eq!(listed(&world), (1, 7, 1), "a one-way collider");
    }
    Ok(())
}

// ─── A lift that goes down ──────────────────────────────────────────────────
// The gap is the bottom of the hero minus the top of the lift, after a step. The hole is what a
// lift falls in one frame: speed x dt.

const SKIN: f32 = 0.02;
/// How far Rapier looks for `grounded`: the skin and 0.05 more.
const REACH: f32 = 0.07;
const TOL: f32 = 0.005;

/// A hero of default options on the lift of entity 5, with the loop of the guide.
struct Lift {
    world: PhysicsWorld3D,
    half: f32,
    dt: f32,
    vy: f32,
    /// The speed across the lift.
    vx: f32,
    jump: bool,
}

/// What one frame of a [`Lift`] leaves.
#[derive(Debug)]
struct Frame {
    /// Grounded, and on the lift.
    on: bool,
    gap: f32,
    fell: f32,
    x: f32,
}

impl Lift {
    /// A hero at rest on a lift `2 * half` thick.
    fn new(hz: f32, half: f32, snap: f32) -> Checked<Self> {
        let mut world = new_world();
        body(&mut world, 5, KINEMATIC, 0.0, 0.0);
        attach(&mut world, 5, ColliderBuilder::cuboid(2.0, half, 2.0));
        body(&mut world, 0, KINEMATIC, 0.0, half + REST);
        attach(&mut world, 0, capsule());
        world.add_character_controller(0, 0.35, 45.0, SKIN, snap, true, true)?;
        world.step(1.0 / hz)?;
        let mut lift = Self {
            world,
            half,
            dt: 1.0 / hz,
            vy: 0.0,
            vx: 0.0,
            jump: false,
        };
        let rest = lift.run(Vector::ZERO, 5)?;
        holds(rest[4].on, &rest);
        Ok(lift)
    }

    /// One frame of a game: the step, then the lift at `velocity` and the hero at `(vx, vy)`.
    fn step_with(&mut self, velocity: Vector, vy: f32) -> Checked<Frame> {
        let before = pos(&self.world, 5);
        self.world.step(self.dt)?;
        let handle = self.world.entity_handles[&5];
        let next = self.world.rigid_body_set[handle].translation() + velocity * self.dt;
        self.world.rigid_body_set[handle].set_next_kinematic_translation(next);
        self.world
            .character_controller_move(0, self.vx, vy, 0.0, self.dt)?;
        let (under, hero) = (pos(&self.world, 5), pos(&self.world, 0));
        let seen = look(&self.world, 0);
        Ok(Frame {
            on: seen.0 == 1.0 && seen.2 == 5,
            gap: hero.y - 0.8 - (under.y + self.half),
            fell: before.y - under.y,
            x: hero.x - under.x,
        })
    }

    /// `frames` of the loop of the guide with the lift at `velocity`.
    fn run(&mut self, velocity: Vector, frames: usize) -> Checked<Vec<Frame>> {
        let mut read = Vec::new();
        for _ in 0..frames {
            let jump = if std::mem::take(&mut self.jump) {
                5.0
            } else {
                0.0
            };
            self.vy = match look(&self.world, 0).0 == 1.0 {
                true => jump,
                false => self.vy - 20.0 * self.dt,
            };
            read.push(self.step_with(velocity, self.vy)?);
        }
        Ok(read)
    }

    /// Asks one jump: how high it goes, and in how many of its first 20 frames it is on the lift.
    fn leap(&mut self, velocity: Vector) -> Checked<(f32, usize)> {
        let start = pos(&self.world, 0).y;
        self.jump = true;
        let (mut top, mut on) = (start, 0);
        for frame in 0..40 {
            let read = self.run(velocity, 1)?;
            on += usize::from(frame < 20 && read[0].on);
            top = top.max(pos(&self.world, 0).y);
        }
        Ok((top - start, on))
    }
}

/// The first frame where the lift y changed.
#[track_caller]
fn first_fall(frames: &[Frame]) -> usize {
    let first = frames.iter().take_while(|f| f.fell <= 1.0e-6).count();
    holds(first < frames.len(), "the lift goes down");
    first
}

fn within(gap: f32, low: f32, high: f32) -> bool {
    gap >= low - TOL && gap <= high + TOL
}

/// On the lift at every frame, and at the skin from the frame after its first fall.
#[track_caller]
fn stays_at_skin(frames: &[Frame], hole: f32) {
    let first = first_fall(frames);
    for (i, frame) in frames.iter().enumerate() {
        let high = if i == first { SKIN + hole } else { SKIN };
        let gap = i < first || within(frame.gap, SKIN, high);
        holds(frame.on && gap, (hole, i, frame));
    }
}

/// On the lift at every frame, one hole and the skin over it from its first fall.
#[track_caller]
fn keeps_gap(frames: &[Frame], hole: f32) {
    let first = first_fall(frames);
    for (i, frame) in frames.iter().enumerate() {
        let gap = i < first || within(frame.gap, SKIN + hole, SKIN + hole);
        holds(frame.on && gap, (hole, i, frame));
    }
}

#[test]
fn lift_down_keeps_the_hero_at_every_speed() -> Checked {
    for hz in [30.0, 60.0] {
        for speed in [1.0, 3.0, 5.0] {
            let mut lift = Lift::new(hz, 0.25, 0.2)?;
            stays_at_skin(&lift.run(Vector::Y * -speed, 60)?, speed / hz);
        }
    }
    Ok(())
}

#[test]
fn thin_lift_down_keeps_the_hero() -> Checked {
    let mut lift = Lift::new(30.0, 0.05, 0.2)?;
    stays_at_skin(&lift.run(Vector::Y * -5.0, 60)?, 5.0 / 30.0);
    Ok(())
}

#[test]
fn lift_that_stops_and_goes_keeps_the_hero() -> Checked {
    for hz in [30.0, 60.0] {
        let hole = 5.0 / hz;
        let mut lift = Lift::new(hz, 0.25, 0.2)?;
        let mut frames = lift.run(Vector::Y * -5.0, 20)?;
        frames.extend(lift.run(Vector::ZERO, 20)?);
        frames.extend(lift.run(Vector::Y * -5.0, 20)?);
        let (mut moving, mut changes) = (false, 0);
        for (i, frame) in frames.iter().enumerate() {
            let now = frame.fell > 1.0e-6;
            let changed = now != moving;
            changes += usize::from(changed);
            moving = now;
            // Stopping, the hero may be inside the lift; going on, one hole over it.
            let low = if changed && !now { SKIN - hole } else { SKIN };
            let high = if changed && now { SKIN + hole } else { SKIN };
            holds(frame.on && within(frame.gap, low, high), (hz, i, frame));
        }
        assert_eq!(changes, 3, "goes, stops, goes on at {hz}");
    }
    Ok(())
}

#[test]
fn lift_down_and_sideways_keeps_the_hero() -> Checked {
    for dir in DIRS {
        for hz in [30.0, 60.0] {
            let mut lift = Lift::new(hz, 0.25, 0.2)?;
            let frames = lift.run(Vector::new(2.0 * dir, -5.0, 0.0), 60)?;
            stays_at_skin(&frames, 5.0 / hz);
            holds(frames.iter().all(|f| f.x.abs() < 0.1), (dir, hz, &frames));
        }
    }
    Ok(())
}

#[test]
fn lift_down_without_snap_keeps_the_gap() -> Checked {
    for hz in [30.0, 60.0] {
        for speed in [3.0, 5.0] {
            let mut lift = Lift::new(hz, 0.25, 0.0)?;
            keeps_gap(&lift.run(Vector::Y * -speed, 60)?, speed / hz);
        }
    }
    Ok(())
}

#[test]
fn snap_closes_the_gap_only_up_to_its_distance() -> Checked {
    let hole = 5.0 / 30.0;
    let mut over = Lift::new(30.0, 0.25, 0.17)?;
    stays_at_skin(&over.run(Vector::Y * -5.0, 60)?, hole);
    let mut under = Lift::new(30.0, 0.25, 0.16)?;
    keeps_gap(&under.run(Vector::Y * -5.0, 60)?, hole);
    Ok(())
}

/// What `grounded` reads after a move of zero with the hero `gap` over a box of entity 5 that is
/// a body of `kind` going up at `speed`, while a lift goes down somewhere else.
fn looks(kind: u8, speed: f32, gap: f32) -> Checked<bool> {
    let mut world = new_world();
    for (entity, kind, x) in [(5, kind, 0.0), (6, KINEMATIC, 20.0)] {
        body(&mut world, entity, kind, x, 0.0);
        attach(&mut world, entity, ColliderBuilder::cuboid(2.0, 0.25, 2.0));
    }
    hero(&mut world, 0.0, 30.0)?;
    if kind == DYNAMIC {
        holds(world.set_linear_velocity(5, 0.0, speed, 0.0), speed);
    }
    for _ in 0..3 {
        for (entity, kind, speed) in [(5, kind, speed), (6, KINEMATIC, -5.0)] {
            if kind == KINEMATIC {
                let handle = world.entity_handles[&entity];
                let next = world.rigid_body_set[handle].translation() + Vector::Y * speed * DT;
                world.rigid_body_set[handle].set_next_kinematic_translation(next);
            }
        }
        world.step(DT)?;
    }
    let top = pos(&world, 5).y + 0.25;
    let handle = world.entity_handles[&0];
    world.rigid_body_set[handle].set_translation(Vector::new(0.0, top + 0.8 + gap, 0.0), true);
    world.character_controller_move(0, 0.0, 0.0, 0.0, DT)?;
    Ok(look(&world, 0).0 == 1.0)
}

#[test]
fn reach_grows_only_toward_a_falling_lift() -> Checked {
    holds(looks(FIXED, 0.0, REACH - TOL)?, "a floor, near");
    for (kind, speed) in [
        (FIXED, 0.0),
        (KINEMATIC, 0.0),
        (KINEMATIC, 5.0),
        (DYNAMIC, -5.0),
    ] {
        holds(!looks(kind, speed, REACH + TOL)?, (kind, speed));
    }
    let far = REACH + 5.0 * DT;
    holds(!looks(KINEMATIC, -5.0, far + TOL)?, "past the fall");
    holds(looks(KINEMATIC, -5.0, far - TOL)?, "within the fall");
    Ok(())
}

#[test]
fn jump_leaves_a_falling_lift() -> Checked {
    // A floor is a lift that never moves: this number is what the base reads.
    let (floor, on) = Lift::new(60.0, 0.25, 0.2)?.leap(Vector::ZERO)?;
    holds((floor - 0.666_666_7).abs() < 1.0e-5 && on == 0, (floor, on));
    for speed in [1.0, 3.0, 5.0] {
        let mut lift = Lift::new(60.0, 0.25, 0.2)?;
        lift.run(Vector::Y * -speed, 10)?;
        let (rise, on) = lift.leap(Vector::Y * -speed)?;
        let wanted = floor - 2.0 * speed * DT;
        holds((rise - wanted).abs() < TOL && on == 0, (speed, rise, on));
    }

    // A move up too slow to leave the reach in one frame: the snap does not pull it back.
    let mut lift = Lift::new(60.0, 0.25, 0.2)?;
    lift.run(Vector::Y * -1.0, 10)?;
    let mut top = 0.0_f32;
    for _ in 0..5 {
        top = top.max(lift.step_with(Vector::Y * -1.0, 1.0)?.gap);
    }
    holds(top > SKIN + 4.0 * DT, top);
    Ok(())
}

#[test]
fn hero_climbs_a_step_on_a_falling_lift() -> Checked {
    const HALF: f32 = 0.25;
    // Each case: the step, the step height, the rate, the lift speed, the walk speed and `vy`.
    // Without a `vy`, the loop of the guide runs: 0 on the ground.
    let mut cases = Vec::new();
    for hz in [30.0, 60.0] {
        for speed in [0.0, 1.0, 3.0, 5.0] {
            for (walk, vy) in [(2.0, 0.0), (2.0, -3.0), (3.0, 0.0), (3.0, -3.0)] {
                cases.push((0.3, 0.35, hz, speed, walk, Some(vy)));
            }
        }
    }
    // A step 1 cm under the step height is climbed in bursts: no gap is closed between two.
    cases.extend([2.0, 3.0].map(|walk| (0.34, 0.35, 120.0, 2.0, walk, Some(-8.0))));
    // A higher step height: with `vy` at 0 the hero is held at the edge between two bursts.
    cases.push((0.4, 0.5, 60.0, 3.0, 3.0, None));
    for dir in DIRS {
        for &(step, height, hz, speed, walk, vy) in &cases {
            for from in [0.0, 0.013, 0.03, 0.05, 0.07, 0.09] {
                let mut lift = Lift::new(hz, HALF, 0.2)?;
                lift.world.remove_character_controller(0)?;
                lift.world
                    .add_character_controller(0, height, 45.0, SKIN, 0.2, true, true)?;
                // A step whose face is 1 m from the hero, on the lift itself.
                let face = ColliderBuilder::cuboid(4.0, step / 2.0, 2.0);
                let at = Vector::new(5.0 * dir, HALF + step / 2.0, 0.0);
                attach(&mut lift.world, 5, face.translation(at));
                let handle = lift.world.entity_handles[&0];
                let start = Vector::new(-dir * from, HALF + REST, 0.0);
                lift.world.rigid_body_set[handle].set_translation(start, true);
                lift.vx = walk * dir;
                let down = Vector::Y * -speed;
                let mut read = None;
                for _ in 0..(2.0 * hz) as usize {
                    read = match vy {
                        Some(vy) => Some(lift.step_with(down, vy)?),
                        None => lift.run(down, 1)?.pop(),
                    };
                }
                let over = pos(&lift.world, 0) - pos(&lift.world, 5);
                let up = over.x * dir > 1.5 && (over.y - HALF - step - REST).abs() < 0.03;
                let case = (dir, step, height, hz, speed, walk, vy, from, over, read);
                holds(up && look(&lift.world, 0).2 == 5, case);
            }
        }
    }
    Ok(())
}
