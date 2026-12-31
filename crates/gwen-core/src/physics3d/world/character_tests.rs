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

/// The half size of the floor of the tests, in metres, unless [`OnFloor`] sets another.
const FLOOR: f32 = 50.0;

#[cfg(test)]
thread_local! {
    static FLOOR_HALF: std::cell::Cell<f32> = const { std::cell::Cell::new(FLOOR) };
}

/// Another half size for the floor of this thread, until it drops.
struct OnFloor;

impl OnFloor {
    fn of(half: f32) -> Self {
        FLOOR_HALF.set(half);
        Self
    }
}

impl Drop for OnFloor {
    fn drop(&mut self) {
        FLOOR_HALF.set(FLOOR);
    }
}

fn floor_shape() -> ColliderBuilder {
    let half = FLOOR_HALF.get();
    ColliderBuilder::cuboid(half, 0.5, half)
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

/// The groups a collider of the game gets.
fn groups(membership: u32, filter: u32) -> InteractionGroups {
    PhysicsWorld3D::make_interaction_groups(membership, filter)
}

/// Gives the first collider of the body of `entity` the groups `of`.
fn regroup(world: &mut PhysicsWorld3D, entity: u32, of: InteractionGroups) {
    let body = &world.rigid_body_set[world.entity_handles[&entity]];
    let collider = body.colliders()[0];
    world.collider_set[collider].set_collision_groups(of);
}

#[test]
fn groups_filter_both_ways() -> Checked {
    // The hero is in group 1 and lists group 3. One side of a link is enough.
    let hero = groups(1, 4);
    let cases = [
        (groups(2, 0), false),
        (groups(2, !1), false),
        (groups(2, 1), true),
        (groups(4, 0), true),
    ];
    for dir in DIRS {
        for (wall, stops) in cases {
            let mut world = floored();
            let shape = block(2.0 * dir, 5.0, 0.5, 5.0).collision_groups(wall);
            solid(&mut world, shape);
            let shapes = vec![capsule().collision_groups(hero)];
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
            let shapes = vec![capsule().collision_groups(hero)];
            hero_with(&mut world, (0.0, REST), (0.5, 0.2), shapes)?;
            let grounded = if stops { 3 } else { 0 };
            assert_eq!(run(&mut world, 0.0, 0.0, 3)?, grounded, "floor {wall:?}");
        }
    }
    // A door that the groups exclude comes through a hero who walks along it: it does not push.
    for (hz, gravity) in setups() {
        let mut room = Room::new(hz, gravity, &[wall(9, KINEMATIC, 1.0)])?;
        regroup(&mut room.world, 9, groups(2, 0));
        regroup(&mut room.world, 0, hero);
        room.door = Vector::X * -2.0;
        let moved = moves(&mut room, (0.0, 2.0), 1.0)?;
        holds(moved.x.abs() <= 0.001, (hz, gravity, moved));
    }
    Ok(())
}

#[test]
fn a_door_one_side_links_pushes_the_hero() -> Checked {
    // The door lists the hero, then the hero lists the door.
    for (hero, door) in [(groups(1, 4), groups(2, 1)), (groups(1, 2), groups(2, 0))] {
        for (hz, gravity) in setups() {
            let mut room = Room::new(hz, gravity, &[wall(9, KINEMATIC, 1.0)])?;
            regroup(&mut room.world, 9, door);
            regroup(&mut room.world, 0, hero);
            room.door = Vector::X * -2.0;
            let moved = moves(&mut room, (0.0, 2.0), 1.0)?;
            holds(moved.x < -0.5, (hz, gravity, moved));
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
fn a_slow_capsule_climbs_a_step_at_480_hz() -> Checked {
    const HZ: f32 = 480.0;
    for dir in DIRS {
        for step in [0.1, 0.2, 0.3] {
            for vy in [0.0, -0.5, -3.0] {
                let mut world = floored();
                solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, step)));
                hero(&mut world, 0.6 * dir, REST)?;
                let (mut x, mut y) = (pos(&world, 0).x * dir, REST);
                let (mut drop, mut back) = (0.0_f32, 0.0_f32);
                // Long enough to get well past the edge, at x = 1.
                for _ in 0..(8.0 * HZ) as usize {
                    world.character_controller_move(0, 0.1 * dir, vy, 0.0, 1.0 / HZ)?;
                    world.step(1.0 / HZ)?;
                    let now = pos(&world, 0);
                    (y, drop) = (now.y, drop.max(y - now.y));
                    (x, back) = (now.x * dir, back.max(x - now.x * dir));
                }
                // On the step at the end, never a fall on the way, and never back.
                let held = x > 1.3 && y >= REST + step - 0.001 && drop <= 0.002 && back <= 0.001;
                holds(held, (dir, step, vy, x, y, drop, back));
            }
        }
    }
    Ok(())
}

#[test]
fn a_box_hero_along_a_wall_climbs_a_step_without_a_leap() -> Checked {
    // At 240 Hz, by fall speed, step and start: how far the walk gets at least. On the base a box
    // does not climb with that fall speed, and climbs without it, never by more than 11 cm at once.
    let walks = [
        (-0.5, 0.3, 0.4, 0.5),
        (-0.5, 0.3, 0.55, 0.5),
        (-0.5, 0.45, 0.4, 0.5),
        (-0.5, 0.45, 0.66, 0.5),
        (0.0, 0.45, 0.4, 2.5),
        (0.0, 0.45, 0.55, 2.5),
    ];
    for (vy, step, from, reaches) in walks {
        let mut world = floored();
        solid(&mut world, ledge(1.0, (1.0, 40.0), (0.0, step)));
        let wall = ColliderBuilder::cuboid(5.0, 2.0, 0.5);
        solid(&mut world, wall.translation(Vector::new(0.0, 2.0, 0.83)));
        hero_with(&mut world, (from, REST), (0.5, 0.2), vec![box_hero()])?;
        let (mut y, mut rise) = (REST, 0.0_f32);
        for _ in 0..8 * 240 {
            world.character_controller_move(0, 0.5, vy, 0.3, 1.0 / 240.0)?;
            world.step(1.0 / 240.0)?;
            let now = pos(&world, 0).y;
            (rise, y) = (rise.max(now - y), now);
        }
        let x = pos(&world, 0).x;
        holds(rise <= 0.15 && x >= reaches, (vy, step, from, rise, x, y));
    }
    Ok(())
}

#[test]
fn a_hero_climbs_a_low_step_under_a_low_ceiling() -> Checked {
    for dir in DIRS {
        for hz in [60.0, 144.0, 480.0] {
            for speed in [0.3, 0.5] {
                let mut world = floored();
                solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, 0.1)));
                // 4 cm over the head of a hero on the step.
                solid(&mut world, ledge(dir, (-5.0, 5.0), (1.76, 2.76)));
                hero(&mut world, 0.6 * dir, REST)?;
                for _ in 0..(6.0 * hz) as usize {
                    world.character_controller_move(0, speed * dir, -0.5, 0.0, 1.0 / hz)?;
                    world.step(1.0 / hz)?;
                }
                let at = pos(&world, 0);
                let up = at.x * dir > 1.3 && at.y >= REST + 0.099;
                holds(up, (dir, hz, speed, at));
            }
        }
    }
    Ok(())
}

#[test]
fn a_hero_climbs_a_high_step_at_30_hz_from_any_start() -> Checked {
    const HZ: f32 = 30.0;
    for dir in DIRS {
        for (step, vy) in [(0.4, -3.0), (0.45, 0.0)] {
            for from in [0.0, 0.2, 0.4, 0.55, 0.66] {
                let mut world = floored();
                solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, step)));
                hero(&mut world, from * dir, REST)?;
                for _ in 0..(6.0 * HZ) as usize {
                    world.character_controller_move(0, dir, vy, 0.0, 1.0 / HZ)?;
                    world.step(1.0 / HZ)?;
                }
                let at = pos(&world, 0);
                let up = at.x * dir > 1.3 && at.y >= REST + step - 0.001;
                holds(up, (dir, step, vy, from, at));
            }
        }
    }
    Ok(())
}

#[test]
fn a_slow_hero_walks_up_a_slope_as_fast_at_480_hz() -> Checked {
    const HZ: f32 = 480.0;
    for dir in DIRS {
        let mut world = floored();
        slope(&mut world, dir, 10.0);
        hero(&mut world, 2.5 * dir, on_slope(2.5, 10.0))?;
        heights(&mut world, (0.0, -0.5), (HZ, 48))?;
        let from = pos(&world, 0).x;
        let (_, _, drop) = heights(&mut world, (0.3 * dir / HZ, -0.5), (HZ, 960))?;
        // 60 cm of walk, less what the slope takes of a move along the floor.
        let walked = (pos(&world, 0).x - from) * dir;
        holds(walked >= 0.55 && drop <= 0.002, (dir, walked, drop));
    }
    Ok(())
}

#[test]
fn a_slow_capsule_climbs_a_step_along_a_wall_without_going_into_it() -> Checked {
    const HZ: f32 = 480.0;
    for dir in DIRS {
        for step in [0.1, 0.2, 0.3] {
            let mut world = floored();
            solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, step)));
            // A wall 2 m high beside the walk, its side toward the hero at z = 0.5.
            let wall = ColliderBuilder::cuboid(30.0, 2.0, 0.5).translation(Vector::Z);
            solid(&mut world, wall);
            hero(&mut world, 0.6 * dir, REST)?;
            let (mut top, mut side) = (REST, 0.0_f32);
            for _ in 0..(6.0 * HZ) as usize {
                // Into the wall first, then into the step along it.
                world.character_controller_move(0, 0.1 * dir, -0.5, 0.3, 1.0 / HZ)?;
                world.step(1.0 / HZ)?;
                let at = pos(&world, 0);
                (top, side) = (top.max(at.y), side.max(at.z + 0.3));
            }
            let held = top > REST + step - 0.03 && side <= 0.5;
            holds(held, (dir, step, top, side));
        }
    }
    Ok(())
}

fn box_hero() -> ColliderBuilder {
    ColliderBuilder::cuboid(0.3, 0.8, 0.3)
}

/// Walks entity 0 along `x` by `length` metres at each of `frames` frames of `1 / hz`. Returns its
/// height at the end, and the largest rise and the largest drop in one frame.
fn heights(
    world: &mut PhysicsWorld3D,
    (length, vy): (f32, f32),
    (hz, frames): (f32, usize),
) -> Checked<(f32, f32, f32)> {
    let (mut y, mut rise, mut drop) = (pos(world, 0).y, 0.0_f32, 0.0_f32);
    for _ in 0..frames {
        world.character_controller_move(0, length * hz, vy, 0.0, 1.0 / hz)?;
        world.step(1.0 / hz)?;
        let now = pos(world, 0).y;
        (rise, drop, y) = (rise.max(now - y), drop.max(y - now), now);
    }
    Ok((y, rise, drop))
}

#[test]
fn a_slow_hero_does_not_shake_on_a_slope() -> Checked {
    let rates = [
        (60.0, 0.02),
        (144.0, 0.05),
        (240.0, 0.1),
        (480.0, 0.3),
        (480.0, 0.1),
    ];
    for (round, shape) in [(true, capsule()), (false, box_hero())] {
        for (hz, speed) in rates {
            for (dir, degrees) in DIRS.into_iter().flat_map(|d| [(d, 27.0), (d, 44.0)]) {
                let mut world = floored();
                slope(&mut world, dir, degrees);
                let at = (2.0 * dir, on_slope(2.0, degrees));
                hero_with(&mut world, at, (0.5, 0.2), vec![shape.clone()])?;
                let walk = (speed * dir / hz, -3.0);
                let (_, rise, drop) = heights(&mut world, walk, (hz, hz as usize))?;
                let still = rise <= 0.002 && drop <= 0.002;
                holds(still, (round, hz, speed, dir, degrees, rise, drop));
            }
        }
    }
    Ok(())
}

#[test]
fn a_hero_with_almost_no_speed_does_not_jump_up_a_step() -> Checked {
    // No move, then just under and just over the length Rapier casts, 1e-5 m.
    for length in [0.0, 0.9e-5, 1.1e-5] {
        for (round, shape) in [(true, capsule()), (false, box_hero())] {
            for (dir, vy) in DIRS.into_iter().flat_map(|d| [(d, 0.0), (d, -3.0)]) {
                let mut world = floored();
                solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, 0.45)));
                // It touches the step.
                hero_with(
                    &mut world,
                    (0.68 * dir, REST),
                    (0.5, 0.2),
                    vec![shape.clone()],
                )?;
                let (y, rise, drop) = heights(&mut world, (length * dir, vy), (DT.recip(), 240))?;
                // A box pushed at a step jitters by 8 mm. A jump up this step is 4 cm or more.
                let still = rise <= 0.01 && drop <= 0.01 && (y - REST).abs() <= 0.002;
                holds(still, (length, round, dir, vy, y, rise, drop));
            }
        }
    }
    Ok(())
}

#[test]
fn a_hero_halfway_up_a_step_comes_down_under_the_shortest_move() -> Checked {
    const HZ: f32 = 480.0;
    for dir in DIRS {
        // No move and a move too short to cast let it down. A longer one goes on climbing.
        for (length, climbs) in [(0.0, false), (0.9e-5, false), (1.1e-5, true)] {
            let mut world = floored();
            solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, 0.2)));
            hero(&mut world, 0.6 * dir, REST)?;
            let (halfway, _, _) = heights(&mut world, (0.1 * dir / HZ, -3.0), (HZ, 768))?;
            holds(halfway > REST + 0.05, (dir, halfway));
            let (y, _, drop) = heights(&mut world, (length * dir, -3.0), (HZ, 960))?;
            let held = y >= halfway && drop <= 0.002;
            let down = y <= REST + 0.01;
            holds(
                if climbs { held } else { down },
                (dir, length, halfway, y, drop),
            );
        }
    }
    Ok(())
}

#[test]
fn a_slow_box_hero_does_not_fall_from_the_edge_of_a_step() -> Checked {
    const HZ: f32 = 480.0;
    for dir in DIRS {
        for speed in [0.1, 0.3] {
            let mut world = floored();
            solid(&mut world, ledge(dir, (1.0, 40.0), (0.0, 0.1)));
            hero_with(&mut world, (0.6 * dir, REST), (0.5, 0.2), vec![box_hero()])?;
            let (_, _, drop) = heights(&mut world, (speed * dir / HZ, -3.0), (HZ, 1920))?;
            // A box jitters by 9 mm at such an edge. Lifted onto it, it fell by 5 to 9 cm.
            holds(drop <= 0.02, (dir, speed, drop));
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

// ─── A kinematic door ───────────────────────────────────────────────────────
// The walls of entity 9 are doors: as a game does, their next position is set at each frame,
// still or not. The same walls as `FIXED` ones say what a static wall answers.

const RATES: [f32; 2] = [30.0, 60.0];
/// The loop of the guide, then gravity at each frame.
const LOOPS: [bool; 2] = [false, true];
/// The half thickness of a wall or a door.
const THIN: f32 = 0.1;
/// Where a wall starts, so that a result does not hang on one place.
const OFFSETS: [f32; 5] = [0.0, 0.007, 0.014, 0.021, 0.028];

/// A wall 2 m high, on the body of `entity`.
#[derive(Clone, Copy)]
struct Wall {
    entity: u32,
    kind: u8,
    x: f32,
    z: f32,
    half: (f32, f32),
    yaw: f32,
    /// How far along x the box is from its body.
    reach: f32,
}

/// A wall across `x`, 20 m long.
fn wall(entity: u32, kind: u8, x: f32) -> Wall {
    Wall {
        entity,
        kind,
        x,
        z: 0.0,
        half: (THIN, 10.0),
        yaw: 0.0,
        reach: 0.0,
    }
}

/// A hero of default options at the origin of a floor, between walls.
struct Room {
    world: PhysicsWorld3D,
    dt: f32,
    vy: f32,
    gravity: bool,
    /// The speed of the walls of entity 9.
    door: Vector,
    /// Their turn about the y axis of their body, in rad/s.
    spin: f32,
    /// The speed of the body of entity 8: a second door, or a lift.
    other: Vector,
    /// The x where a door that comes stops.
    stop: f32,
}

impl Room {
    fn new(hz: f32, gravity: bool, walls: &[Wall]) -> Checked<Self> {
        Self::at(0.0, hz, gravity, walls)
    }

    /// The same room, `x0` metres along x.
    fn at(x0: f32, hz: f32, gravity: bool, walls: &[Wall]) -> Checked<Self> {
        Self::of((floor_shape(), capsule()), x0, hz, gravity, walls)
    }

    /// The same room, on the floor and with the hero of `shapes`.
    fn of(
        (floor, shape): (ColliderBuilder, ColliderBuilder),
        x0: f32,
        hz: f32,
        gravity: bool,
        walls: &[Wall],
    ) -> Checked<Self> {
        let mut world = new_world();
        solid(&mut world, floor.translation(Vector::new(x0, -0.5, 0.0)));
        for wall in walls {
            let x = x0 + wall.x - wall.reach;
            body(&mut world, wall.entity, wall.kind, x, 1.0);
            let turn = Rotation::from_rotation_y(wall.yaw);
            let pose = Pose::from_parts(Vector::new(x, 1.0, wall.z), turn);
            let handle = world.entity_handles[&wall.entity];
            world.rigid_body_set[handle].set_position(pose, true);
            let offset = turn.inverse() * (Vector::X * wall.reach);
            let shape = ColliderBuilder::cuboid(wall.half.0, 1.0, wall.half.1).translation(offset);
            attach(&mut world, wall.entity, shape);
        }
        body(&mut world, 0, KINEMATIC, x0, REST);
        attach(&mut world, 0, shape);
        world.add_character_controller(0, 0.35, 45.0, SKIN, 0.2, true, true)?;
        world.step(1.0 / hz)?;
        Ok(Self {
            world,
            dt: 1.0 / hz,
            vy: 0.0,
            gravity,
            door: Vector::ZERO,
            spin: 0.0,
            other: Vector::ZERO,
            stop: f32::MIN,
        })
    }

    /// One frame of a game: the step, the door, then the hero at `(vx, vz)`. Returns the place
    /// of the hero.
    fn frame(&mut self, (vx, vz): (f32, f32)) -> Checked<Vector> {
        self.world.step(self.dt)?;
        for (entity, speed, spin, stop) in [
            (9, self.door, self.spin, self.stop),
            (8, self.other, 0.0, f32::MIN),
        ] {
            let Some(&handle) = self.world.entity_handles.get(&entity) else {
                continue;
            };
            let door = &mut self.world.rigid_body_set[handle];
            let mut next = *door.position();
            next.translation += speed * self.dt;
            next.translation.x = next.translation.x.max(stop);
            if spin != 0.0 {
                next.rotation = Rotation::from_rotation_y(spin * self.dt) * next.rotation;
            }
            door.set_next_kinematic_position(next);
        }
        let fall = self.vy - 20.0 * self.dt;
        self.vy = match (look(&self.world, 0).0 == 1.0, self.gravity) {
            (false, _) => fall,
            (true, true) => -20.0 * self.dt,
            (true, false) => 0.0,
        };
        self.world
            .character_controller_move(0, vx, self.vy, vz, self.dt)?;
        Ok(pos(&self.world, 0))
    }

    /// `seconds` of frames at `(vx, vz)`: the place of the hero after each one.
    fn walk(&mut self, velocity: (f32, f32), seconds: f32) -> Checked<Vec<Vector>> {
        let frames = (seconds / self.dt).round() as usize;
        (0..frames).map(|_| self.frame(velocity)).collect()
    }

    /// The x of the face of the door that looks at the hero.
    fn face(&self) -> f32 {
        pos(&self.world, 9).x - THIN
    }
}

/// Takes `legs` of one second in turn, `x0` metres along x. With the doors as static walls, the
/// hero is at the same places to 1 mm, at each of `rates`, in each loop and from each start offset.
fn answers_as_static(x0: f32, rates: &[f32], walls: &[Wall], legs: &[(f32, f32)]) -> Checked {
    for &hz in rates {
        for gravity in LOOPS {
            for offset in OFFSETS {
                let places = |fixed: bool| -> Checked<Vec<Vector>> {
                    let mut walls = walls.to_vec();
                    for wall in &mut walls {
                        wall.x += offset;
                        wall.kind = if fixed { FIXED } else { wall.kind };
                    }
                    let mut room = Room::at(x0, hz, gravity, &walls)?;
                    let mut places = Vec::new();
                    for leg in legs {
                        places.extend(room.walk(*leg, 1.0)?);
                    }
                    Ok(places)
                };
                let (wanted, seen) = (places(true)?, places(false)?);
                for (frame, (wanted, seen)) in wanted.iter().zip(&seen).enumerate() {
                    let case = (x0, hz, gravity, offset, legs, frame, wanted, seen);
                    holds((*wanted - *seen).length() < 0.001, case);
                }
            }
        }
    }
    Ok(())
}

#[test]
fn still_door_answers_like_a_static_wall() -> Checked {
    let door = [wall(9, KINEMATIC, 1.0)];
    // Along the door, along it while still walking into it, then away.
    let along = [(3.0, 0.0), (0.0, 3.0), (3.0, -3.0), (-3.0, 0.0)];
    answers_as_static(0.0, &RATES, &door, &along)?;
    answers_as_static(0.0, &RATES, &door, &[(3.0, 0.0), (-3.0, 0.0)])
}

#[test]
fn corner_of_door_and_wall_lets_go() -> Checked {
    let side = Wall {
        x: 0.0,
        z: 1.0,
        half: (10.0, THIN),
        ..wall(3, FIXED, 0.0)
    };
    let corner = [wall(9, KINEMATIC, 1.0), side];
    for away in [(-3.0, 0.0), (0.0, -3.0), (-3.0, -3.0)] {
        answers_as_static(0.0, &RATES, &corner, &[(3.0, 3.0), away])?;
    }
    Ok(())
}

#[test]
fn tilted_door_answers_like_a_tilted_wall() -> Checked {
    for yaw in [0.3, -0.3, 0.7, -0.7] {
        let door = Wall {
            yaw,
            ..wall(9, KINEMATIC, 1.5)
        };
        answers_as_static(0.0, &RATES, &[door], &[(3.0, 0.0), (0.0, 3.0), (-3.0, 0.0)])?;
    }
    Ok(())
}

/// Rapier reads the speed of a turned body from its two poses. Equal ones give a rounding that
/// grows with the distance from the body, or from its box, to the origin, and with the step rate.
#[test]
fn tilted_door_far_from_the_origin_answers_like_a_tilted_wall() -> Checked {
    for (far, hz) in [(100.0, 144.0), (400.0, 60.0)] {
        // Yaws near and past a half turn: not all of them round the same way.
        for yaw in [0.3, -0.7, 0.7, -2.82, -2.98] {
            // Both far, the door alone far from its body, then the body alone far from the door.
            for (x0, reach) in [(far, 0.0), (far, far), (0.0, -far)] {
                let door = Wall {
                    yaw,
                    reach,
                    ..wall(9, KINEMATIC, 1.5)
                };
                let legs = [(3.0, 0.0), (0.0, 3.0), (-3.0, 0.0)];
                answers_as_static(x0, &[hz], &[door], &legs)?;
            }
        }
    }
    Ok(())
}

/// Each rate, in each loop.
fn setups() -> impl Iterator<Item = (f32, bool)> {
    RATES
        .into_iter()
        .flat_map(|hz| LOOPS.map(|gravity| (hz, gravity)))
}

/// Each rate, in each loop, from each start offset.
fn starts() -> impl Iterator<Item = (f32, bool, f32)> {
    RATES.into_iter().flat_map(|hz| {
        LOOPS
            .into_iter()
            .flat_map(move |gravity| OFFSETS.map(|offset| (hz, gravity, offset)))
    })
}

/// A door before a hero who walked into it for `seconds`, `x0` metres along x.
fn at_door(x0: f32, hz: f32, gravity: bool, door: Wall, seconds: f32) -> Checked<Room> {
    let mut room = Room::at(x0, hz, gravity, &[door])?;
    room.walk((3.0, 0.0), seconds)?;
    Ok(room)
}

/// What the hero moves in `seconds` at `velocity`.
fn moves(room: &mut Room, velocity: (f32, f32), seconds: f32) -> Checked<Vector> {
    let from = pos(&room.world, 0);
    room.walk(velocity, seconds)?;
    Ok(pos(&room.world, 0) - from)
}

/// The door goes back from a hero who walked into it, or whom it pushed first: `made` holds for
/// what the hero then moves in one second at `velocity`.
fn door_goes_back(velocity: (f32, f32), made: impl Fn(Vector) -> bool) -> Checked {
    for (hz, gravity, offset) in starts() {
        for speed in [0.5, 1.0, 2.0, 4.0] {
            for pushed in [false, true] {
                let door = wall(9, KINEMATIC, 1.0 + offset);
                let mut room = at_door(0.0, hz, gravity, door, 1.0)?;
                if pushed {
                    room.door = Vector::X * -1.0;
                    room.walk((0.0, 0.0), 0.5)?;
                }
                room.door = Vector::X * speed;
                let moved = moves(&mut room, velocity, 1.0)?;
                holds(made(moved), (hz, gravity, offset, speed, pushed, moved));
            }
        }
    }
    Ok(())
}

#[test]
fn back_door_still_hero() -> Checked {
    door_goes_back((0.0, 0.0), |moved| moved.x <= 0.005)
}

#[test]
fn back_door_walk_along() -> Checked {
    door_goes_back((0.0, 3.0), |moved| moved.x <= 0.005 && moved.z >= 2.6)
}

#[test]
fn back_door_walk_away() -> Checked {
    door_goes_back((-3.0, 0.0), |moved| moved.x <= -2.6)
}

#[test]
fn sliding_door() -> Checked {
    for (hz, gravity, offset) in starts() {
        for away in [0.0, -3.0] {
            let door = wall(9, KINEMATIC, 1.0 + offset);
            let mut room = at_door(0.0, hz, gravity, door, 1.0)?;
            room.door = Vector::Z;
            let moved = moves(&mut room, (away, 0.0), 1.0)?;
            let left = away == 0.0 || moved.x <= -2.6;
            holds(
                moved.z.abs() <= 0.02 && left,
                (hz, gravity, offset, away, moved),
            );
        }
    }
    Ok(())
}

#[test]
fn far_sliding_door() -> Checked {
    for x0 in [0.0, 400.0] {
        for (hz, gravity, offset) in starts() {
            let door = wall(9, KINEMATIC, 1.0 + offset);
            let mut room = at_door(x0, hz, gravity, door, 1.0)?;
            room.door = Vector::Z * 0.2;
            let slid = moves(&mut room, (3.0, 0.0), 1.0)?;
            let mut room = at_door(x0, hz, gravity, door, 1.0)?;
            room.door = Vector::X * -0.2;
            let pushed = moves(&mut room, (3.0, 0.0), 1.0)?;
            let case = (x0, hz, gravity, offset, slid, pushed);
            holds(slid.z.abs() <= 0.02 && pushed.x <= -0.15, case);
        }
    }
    Ok(())
}

#[test]
fn turning_door() -> Checked {
    for (hz, gravity, offset) in starts() {
        // The hero is 1.5 m from the axis. A turn of -1 goes away from them, of 1 comes at them.
        for spin in [-1.0, 1.0] {
            let door = Wall {
                z: 1.5,
                half: (THIN, 4.0),
                ..wall(9, KINEMATIC, 0.45 + offset)
            };
            let mut room = at_door(0.0, hz, gravity, door, 0.5)?;
            room.spin = spin;
            let moved = moves(&mut room, (0.0, 0.0), 0.6)?;
            let still = moved.x.hypot(moved.z) <= 0.001;
            let answered = if spin < 0.0 { still } else { moved.x < -0.5 };
            holds(answered, (hz, gravity, offset, spin, moved));
        }
    }
    Ok(())
}

#[test]
fn a_door_that_turns_away_leaves_a_still_capsule() -> Checked {
    for (hz, gravity) in setups() {
        // Starts 0.2 mm apart: the noise of a cast shows at a few of them only.
        for start in 0..150_u8 {
            let door = Wall {
                z: 1.5,
                half: (THIN, 4.0),
                ..wall(9, KINEMATIC, 0.45 + 0.0002 * f32::from(start))
            };
            let mut room = at_door(0.0, hz, gravity, door, 0.5)?;
            room.spin = -1.0;
            let moved = moves(&mut room, (0.0, 0.0), 0.6)?;
            let still = moved.x.hypot(moved.z) <= 0.0005;
            holds(still, (hz, gravity, start, moved));
        }
    }
    Ok(())
}

#[test]
fn two_doors() -> Checked {
    for (hz, gravity, offset) in starts() {
        // The door behind the hero: still, going back, then coming.
        for behind in [0.0, -1.0, 1.0] {
            let walls = [wall(9, KINEMATIC, 1.0 + offset), wall(8, KINEMATIC, -0.3)];
            let mut room = Room::new(hz, gravity, &walls)?;
            room.walk((3.0, 0.0), 0.5)?;
            (room.door, room.other) = (Vector::X, Vector::X * behind);
            let moved = moves(&mut room, (0.0, 0.0), 1.0)?;
            let along = moves(&mut room, (0.0, 3.0), 0.5)?;
            let answered = if behind > 0.0 {
                (0.3..=0.6).contains(&moved.x)
            } else {
                moved.x.abs() <= 0.001
            };
            let case = (hz, gravity, offset, behind, moved, along);
            holds(answered && along.z >= 1.0, case);
        }
    }
    Ok(())
}

#[test]
fn door_that_comes_pushes_and_lets_go() -> Checked {
    let cases = RATES.into_iter().flat_map(|hz| {
        LOOPS.into_iter().flat_map(move |gravity| {
            [0.5, 1.0, 2.0].into_iter().flat_map(move |speed| {
                [0.0, 2.0]
                    .into_iter()
                    .flat_map(move |walk| OFFSETS.map(|k| (hz, gravity, speed, walk, k)))
            })
        })
    });
    for (hz, gravity, speed, walk, offset) in cases {
        for away in [(-2.0, 0.0), (0.0, 2.0)] {
            let case = (hz, gravity, speed, walk, offset, away);
            let mut room = Room::new(hz, gravity, &[wall(9, KINEMATIC, 1.0 + offset)])?;
            room.walk((0.0, 0.0), 0.1)?;
            room.door = Vector::X * -speed;
            for _ in 0..((1.2 / speed).max(1.0) * hz) as usize {
                let inside = room.frame((walk, 0.0))?.x + 0.3 - room.face();
                holds(inside <= 2.0 * speed * room.dt + 1.0e-4, (case, inside));
            }
            room.door = Vector::ZERO;
            let from = pos(&room.world, 0);
            let made = room
                .walk(away, 1.0)?
                .last()
                .map(|to| (from.x - to.x).max(to.z - from.z));
            holds(made.is_some_and(|m| m >= 0.8 * 2.0), (case, made));
        }
    }
    // Not pushed twice: the speed Rapier gives a hero who walks slowly into the door adds nothing.
    // The gap stays under the skin and the 0.05 m where Rapier takes them along.
    for (hz, gravity, offset) in starts() {
        for speed in [0.5, 1.0, 2.0, 4.0] {
            let mut room = Room::new(hz, gravity, &[wall(9, KINEMATIC, 1.0 + offset)])?;
            room.door = Vector::X * -speed;
            let mut met = false;
            for _ in 0..(1.5 * hz) as usize {
                let hero = room.frame((0.3, 0.0))?;
                let gap = room.face() - hero.x - 0.3;
                met |= gap <= SKIN + 0.05;
                holds(
                    !met || gap <= SKIN + 0.05 + 1.0e-4,
                    (hz, gravity, offset, speed, gap),
                );
            }
            holds(met, (hz, gravity, offset, speed));
        }
    }
    Ok(())
}

#[test]
fn door_that_comes_never_goes_through_a_hero_that_walks_along() -> Checked {
    for (hz, gravity, offset) in starts() {
        for speed in [0.5, 1.0, 2.0, 4.0] {
            for walk in [2.0, 3.0] {
                let mut room = Room::new(hz, gravity, &[wall(9, KINEMATIC, 1.0 + offset)])?;
                room.door = Vector::X * -speed;
                for _ in 0..(2.0 * hz) as usize {
                    let hero = room.frame((0.0, walk))?;
                    let inside = hero.x + 0.3 - room.face();
                    holds(inside <= 0.01, (hz, gravity, offset, speed, walk, inside));
                }
            }
        }
    }
    Ok(())
}

#[test]
fn door_that_comes_never_goes_through_a_jump_an_obstacle_or_two_doors() -> Checked {
    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Case {
        /// A static box of this half height, ahead of the hero.
        Ahead(f32),
        Jump,
        NoSlide,
        /// No step to climb and no snap to the ground.
        NoStep,
        /// The turn of the door about the y axis.
        Tilted(f32),
        /// A second door, that comes from ahead.
        Aside,
    }
    use Case::{Ahead, Aside, Jump, NoSlide, NoStep, Tilted};
    let cases = [Ahead(2.0), Ahead(0.1), Ahead(0.3), Jump, NoSlide];
    let more = [NoStep, Tilted(0.4), Tilted(-0.4), Aside];
    for case in cases.into_iter().chain(more) {
        for (hz, gravity, offset) in starts() {
            for speed in [0.5, 1.0, 2.0, 4.0] {
                let yaw = if let Tilted(yaw) = case { yaw } else { 0.0 };
                let door = Wall {
                    yaw,
                    half: (THIN, 20.0),
                    ..wall(9, KINEMATIC, 1.0 + offset)
                };
                let aside = Wall {
                    x: 0.0,
                    z: 1.2,
                    half: (10.0, THIN),
                    ..wall(8, KINEMATIC, 0.0)
                };
                let walls = [door, aside];
                let doors = if case == Aside { 2 } else { 1 };
                let mut room = Room::new(hz, gravity, &walls[..doors])?;
                (room.door, room.other) = (Vector::X * -speed, Vector::Z * -speed);
                if let Ahead(half) = case {
                    let ahead = ColliderBuilder::cuboid(10.0, half, 2.0);
                    solid(
                        &mut room.world,
                        ahead.translation(Vector::new(0.0, half, 3.0)),
                    );
                }
                if case == NoSlide || case == NoStep {
                    let (step, snap) = if case == NoStep {
                        (0.0, 0.0)
                    } else {
                        (0.35, 0.2)
                    };
                    let slide = case != NoSlide;
                    let world = &mut room.world;
                    world.add_character_controller(0, step, 45.0, SKIN, snap, slide, true)?;
                }
                let normal = Rotation::from_rotation_y(yaw) * Vector::X;
                for frame in 0..(1.5 * hz) as usize {
                    if case == Jump && frame == (0.3 * hz) as usize {
                        // In the air at once: `frame` keeps this speed.
                        (room.vy, room.world.cc_state[0]) = (7.0, 0.0);
                    }
                    let hero = room.frame((0.0, 2.0))?;
                    let mut before = (hero - pos(&room.world, 9)).dot(normal) < -THIN;
                    if case == Aside {
                        before &= hero.z < pos(&room.world, 8).z - THIN;
                    }
                    let seen = (case, hz, gravity, offset, speed, frame, hero);
                    holds(hero.is_finite() && before, seen);
                }
            }
        }
    }
    Ok(())
}

#[test]
fn hero_gets_out_of_a_stopped_door_and_climbs_the_step() -> Checked {
    for hz in RATES {
        // The legs of `scripted` in the loop of the guide: the door stops inside the hero.
        let mut room = scripted_room(hz, false)?;
        let mut top = REST;
        for (leg, (door, velocity)) in LEGS.into_iter().enumerate() {
            room.door = Vector::X * door;
            for _ in 0..hz as usize {
                let hero = room.frame(velocity)?;
                top = if leg == 4 { top.max(hero.y) } else { top };
            }
            if leg == 3 {
                let inside = pos(&room.world, 0).x + 0.3 - room.face();
                holds(inside <= 1.0e-4, (hz, inside));
            }
        }
        holds(top > REST + 0.19, (hz, top));
    }
    Ok(())
}

/// The `touched` of each entry of `slot` in the list of the last move.
fn touched(world: &PhysicsWorld3D, slot: u32) -> Vec<u32> {
    let words = listed(world);
    let entries = words[1..].as_chunks::<7>().0.iter();
    let of_slot = entries
        .take(words[0] as usize)
        .filter(|entry| entry[0] == slot);
    of_slot.map(|entry| entry[6]).collect()
}

/// Where the last move takes the hero, before the step that applies it.
fn next(world: &PhysicsWorld3D) -> Vector {
    let body = &world.rigid_body_set[world.entity_handles[&0]];
    body.next_position().translation
}

#[test]
fn push_lists_the_door_and_the_wall_it_reaches_once() -> Checked {
    /// The face of the static wall behind the hero.
    const FACE: f32 = -0.5;
    for hz in RATES {
        for (speed, offset) in [2.0, 4.0].into_iter().flat_map(|v| OFFSETS.map(|k| (v, k))) {
            // The door: from the first move that lists it, listed once, `touched` 1 on a push.
            let door = wall(9, KINEMATIC, 1.0 + offset);
            let mut room = Room::new(hz, false, &[door])?;
            room.world.character_listen(0, true)?;
            room.door = Vector::X * -speed;
            let (mut met, mut pushes) = (false, 0);
            for frame in 0..(1.5 * hz) as usize {
                room.frame((0.0, 2.0))?;
                // A push ends at the skin of the place the door has after its next step. Rapier
                // alone can take the hero along first: that move is no push.
                let gap = room.face() - next(&room.world).x - 0.3;
                let pushed = (gap - speed * room.dt - SKIN).abs() < 1.0e-4;
                let seen = touched(&room.world, 9);
                met |= !seen.is_empty();
                pushes += usize::from(pushed);
                let once = !met || seen.len() == 1;
                let case = (hz, speed, offset, frame, pushed, &seen);
                holds(once && (!pushed || seen == [1]), case);
            }
            holds(pushes > 0, (hz, speed, offset));

            // A wall behind: at the move where the push reaches it, listed once, `touched` 1.
            let back = wall(3, FIXED, FACE - THIN);
            let mut room = Room::new(hz, false, &[back, door])?;
            room.world.character_listen(0, true)?;
            room.door = Vector::X * -speed;
            let mut reached = false;
            for _ in 0..(1.5 * hz) as usize {
                room.frame((0.0, 2.0))?;
                // A cast that the wall stops leaves the skin: Rapier's carry alone ends farther.
                if next(&room.world).x - 0.3 - FACE <= SKIN + 2.0e-4 {
                    let seen = touched(&room.world, 3);
                    holds(seen == [1], (hz, speed, offset, &seen));
                    reached = true;
                    break;
                }
            }
            holds(reached, (hz, speed, offset));
        }
    }
    Ok(())
}

/// Runs of [`door_against_a_wall_never_sends_the_hero_through`] that end behind the wall on the
/// base, out of the 320 where the hero stands still or walks into the door.
const BEHIND_ON_BASE: usize = 5;

#[test]
fn door_against_a_wall_never_sends_the_hero_through() -> Checked {
    against_a_wall((floor_shape(), capsule()))
}

/// The same with a box hero of the size of the capsule, on a small floor and on the floor of the
/// other tests.
#[test]
fn door_against_a_wall_never_sends_a_box_hero_through() -> Checked {
    for half in [6.0, 50.0] {
        let floor = ColliderBuilder::cuboid(half, 0.5, half);
        against_a_wall((floor, ColliderBuilder::cuboid(0.3, 0.8, 0.3)))?;
    }
    Ok(())
}

/// A door comes at a hero in front of a static wall: it does not walk through, and it is not
/// stuck once the door stops.
#[track_caller]
fn against_a_wall(shapes: (ColliderBuilder, ColliderBuilder)) -> Checked {
    /// The face of the static wall that looks at the hero.
    const FACE: f32 = -0.5;
    let cases = [0.05, 0.1].into_iter().flat_map(|half| {
        RATES.into_iter().flat_map(move |hz| {
            LOOPS.into_iter().flat_map(move |gravity| {
                [0.5, 1.0, 2.0, 5.0].into_iter().flat_map(move |speed| {
                    // Still, into the door, then walking along it, at 2 and 3 m/s and across.
                    let walks = [(0.0, 0.0), (2.0, 0.0), (0.0, 2.0), (0.0, 3.0), (2.0, 2.0)];
                    let walks = walks.into_iter().chain([(-2.0, 2.0)]);
                    walks.flat_map(move |walk| OFFSETS.map(|k| (half, hz, gravity, speed, walk, k)))
                })
            })
        })
    });
    let (mut behind, mut walked, mut stuck) = (0, Vec::new(), Vec::new());
    for case @ (half, hz, gravity, speed, walk, offset) in cases {
        let back = Wall {
            half: (half, 10.0),
            ..wall(3, FIXED, FACE - half)
        };
        let walls = [back, wall(9, KINEMATIC, 1.0 + offset)];
        // To the wall, then stopped 0.8 m before it.
        for gap in [0.0, 0.8] {
            let mut room = Room::of(shapes.clone(), 0.0, hz, gravity, &walls)?;
            room.door = Vector::X * -speed;
            // Past the wall, or exactly `gap` before it.
            room.stop = if gap > 0.0 {
                FACE + gap + THIN
            } else {
                f32::MIN
            };
            while room.face() > FACE + gap + 1.0e-4 {
                room.frame(walk)?;
            }
            if gap == 0.0 {
                let through = pos(&room.world, 0).x < FACE - half;
                match walk.1 == 0.0 {
                    true => behind += usize::from(through),
                    false if through => walked.push(case),
                    false => {}
                }
                continue;
            }
            room.door = Vector::ZERO;
            let from = pos(&room.world, 0);
            let to = room.walk((0.0, 2.0), 1.0)?.pop();
            if from.x > FACE && to.is_none_or(|to| to.z - from.z < 0.8 * 2.0) {
                stuck.push((case, from, to));
            }
        }
    }
    holds(behind <= BEHIND_ON_BASE, behind);
    holds(walked.is_empty(), (walked.len(), walked.first()));
    holds(stuck.is_empty(), (stuck.len(), stuck.first()));
    Ok(())
}

#[test]
fn lift_that_comes_down_ends_under_the_hero() -> Checked {
    // A hero who walks while the lift comes is on top as often as on the base: 39 of 40.
    let mut walked_on_top = 0;
    for walk in [(0.0, 0.0), (0.3, 0.3)] {
        for hz in RATES {
            for gravity in LOOPS {
                for speed in [1.0, 3.0] {
                    for height in OFFSETS.map(|k| 2.5 + k * 10.0) {
                        let mut room = Room::new(hz, gravity, &[])?;
                        body(&mut room.world, 9, KINEMATIC, 0.0, height);
                        let shape = ColliderBuilder::cuboid(2.0, 0.25, 2.0);
                        attach(&mut room.world, 9, shape);
                        room.door = Vector::Y * -speed;
                        while pos(&room.world, 9).y > 0.25 {
                            room.frame(walk)?;
                        }
                        room.door = Vector::ZERO;
                        room.walk((0.0, 0.0), 2.0)?;
                        let top = pos(&room.world, 9).y + 0.25;
                        let (hero, seen) = (pos(&room.world, 0), look(&room.world, 0));
                        let on = (hero.y - top - REST).abs() < 0.02 && seen.2 == 9;
                        let case = (hz, gravity, speed, height, top, hero, seen);
                        match walk == (0.0, 0.0) {
                            true => holds(on, case),
                            false => walked_on_top += usize::from(on),
                        }
                    }
                }
            }
        }
    }
    holds(walked_on_top >= 39, walked_on_top);
    Ok(())
}

/// The list of the last listening move: a count, then 16 entries of 7 words.
fn listed(world: &PhysicsWorld3D) -> &[u32] {
    // SAFETY: the list of a live world is a count and 16 entries of 7 words.
    unsafe { std::slice::from_raw_parts(world.character_meets_ptr(), 1 + 16 * 7) }
}

/// What the move of the listening hero met, folded into `hash` with its place and the place of
/// the crate of entity 4.
fn folded(hash: u64, world: &PhysicsWorld3D) -> u64 {
    let words = listed(world);
    let met = &words[..1 + 7 * words[0] as usize];
    let places = [pos(world, 0), pos(world, 4)].map(|p| p.to_array().map(f32::to_bits));
    let all = met.iter().chain(places.as_flattened());
    all.fold(hash, |hash, &word| {
        (hash ^ u64::from(word)).wrapping_mul(0x0100_0000_01b3)
    })
}

/// The door of [`scripted`], then the walk of the hero, one second each. The door comes at a hero
/// who walks away from it, into it, then stands still. Then it stops inside them, and they walk
/// along it one way, then back.
const LEGS: [(f32, (f32, f32)); 5] = [
    (-1.0, (-2.0, 0.0)),
    (-1.0, (2.0, 0.0)),
    (-1.0, (0.0, 0.0)),
    (0.0, (0.0, -2.0)),
    (0.0, (0.0, 3.0)),
];

/// A hero who listens, with a dynamic crate, a static wall, a static step and a door.
fn scripted_room(hz: f32, gravity: bool) -> Checked<Room> {
    let side = Wall {
        x: 0.0,
        z: -1.0,
        half: (10.0, THIN),
        ..wall(3, FIXED, 0.0)
    };
    let walls = [side, wall(9, KINEMATIC, 2.5)];
    let mut room = Room::new(hz, gravity, &walls)?;
    let step = ColliderBuilder::cuboid(5.0, 0.1, 0.5);
    solid(
        &mut room.world,
        step.translation(Vector::new(0.0, 0.1, 2.0)),
    );
    body(&mut room.world, 4, DYNAMIC, -0.8, 0.15);
    let shape = ColliderBuilder::cuboid(0.15, 0.15, 0.15);
    attach(&mut room.world, 4, shape);
    // No turn: it reads a sine, and the last bit of one is not the same on every machine.
    let handle = room.world.entity_handles[&4];
    room.world.rigid_body_set[handle].lock_rotations(true, true);
    room.world.character_listen(0, true)?;
    Ok(room)
}

/// A scripted walk with a dynamic crate, a static wall, a static step, a door that comes and
/// stops, then a lift up, down and sideways. No door goes back.
fn scripted(hz: f32, gravity: bool) -> Checked<u64> {
    let mut room = scripted_room(hz, gravity)?;
    let mut hash = 0xcbf2_9ce4_8422_2325;
    // In the loop of the guide, the two legs with the stopped door inside the hero are left out:
    // what a door that comes does to such a hero is not pinned to a print.
    let legs = if gravity { LEGS.len() } else { 3 };
    for (leg, (door, velocity)) in LEGS.into_iter().take(legs).enumerate() {
        room.door = Vector::X * door;
        for _ in 0..hz as usize {
            let hero = room.frame(velocity)?;
            // The crate is pushed, never climbed.
            holds(leg > 0 || hero.y < REST + 0.05, hero);
            hash = folded(hash, &room.world);
        }
    }
    body(&mut room.world, 8, KINEMATIC, 20.0, 10.0);
    attach(&mut room.world, 8, ColliderBuilder::cuboid(3.0, 0.25, 3.0));
    let handle = room.world.entity_handles[&0];
    let on = Vector::new(20.0, 10.25 + REST, 0.0);
    room.world.rigid_body_set[handle].set_position(Pose::from_translation(on), true);
    let lifts = [Vector::Y, -Vector::Y, Vector::X, Vector::Z];
    for (lift, walk) in lifts.into_iter().zip([0.0, 1.0, 0.0, -1.0]) {
        // At rest on the lift, then carried by it.
        for (speed, velocity) in [(Vector::ZERO, 0.0), (lift, walk)] {
            room.other = speed;
            for _ in 0..hz as usize {
                room.frame((velocity, 0.0))?;
                let seen = look(&room.world, 0);
                holds(seen.2 == 8, (lift, speed, seen));
                hash = folded(hash, &room.world);
            }
        }
    }
    Ok(hash)
}

#[test]
fn static_and_dynamic_answer_to_the_bit() -> Checked {
    // At each rate in each loop. Taken again on 2026-12-31 (#2274): the casts of a capsule against
    // a box floor are repaired. Before, the walk moved by 10 cm from a floor of 50 m to one of 49 m,
    // and the recorded values held one draw of that error. Now it is the same to the bit on any
    // floor, see the test below. Taken once more the same day: parry also hits the floor late at
    // times, and a capsule then sank into it by up to 7 mm.
    const BASE: [u64; 4] = [
        18_055_106_088_789_947_546,
        12_874_806_640_061_957_840,
        7_580_749_522_221_052_150,
        14_390_672_324_787_934_193,
    ];
    let mut seen = [0; 4];
    let cases = RATES
        .into_iter()
        .flat_map(|hz| LOOPS.map(|gravity| (hz, gravity)));
    for (hash, (hz, gravity)) in seen.iter_mut().zip(cases) {
        *hash = scripted(hz, gravity)?;
    }
    assert_eq!(seen, BASE);
    Ok(())
}

#[test]
fn static_and_dynamic_answer_the_same_on_every_floor() -> Checked {
    for (hz, gravity) in setups() {
        let mut first = None;
        for half in [FLOOR, 20.0, 30.0, 49.0, 51.0, 100.0] {
            let _floor = OnFloor::of(half);
            let seen = scripted(hz, gravity)?;
            let wanted = *first.get_or_insert(seen);
            assert_eq!(seen, wanted, "floor {half}, {hz} Hz, gravity {gravity}");
        }
    }
    Ok(())
}

/// Runs `tests` on a floor of half size `half`.
fn on_floor(half: f32, tests: &[fn() -> Checked]) -> Checked {
    let _floor = OnFloor::of(half);
    tests.iter().try_for_each(|test| test())
}

/// The tests of doors and steps that hang on the floor the most.
const ON_ANY_FLOOR: [fn() -> Checked; 5] = [
    back_door_walk_away,
    door_against_a_wall_never_sends_the_hero_through,
    push_lists_the_door_and_the_wall_it_reaches_once,
    slow_walk_climbs_at_high_frame_rates,
    step_ignores_fall_speed,
];

#[test]
fn the_floor_tests_hold_on_7_m() -> Checked {
    on_floor(7.0, &ON_ANY_FLOOR)?;
    on_floor(7.0, &[door_that_comes_pushes_and_lets_go])
}

#[test]
fn the_floor_tests_hold_on_20_m() -> Checked {
    on_floor(20.0, &ON_ANY_FLOOR)?;
    let more: [fn() -> Checked; 6] = [
        a_push_is_dropped_only_by_a_solid_of_the_hero,
        groups_filter_both_ways,
        sensors_are_not_solid,
        sliding_door,
        slopes_follow_limit,
        wall_keeps_floor_normal,
    ];
    on_floor(20.0, &more)
}

#[test]
fn the_floor_tests_hold_on_200_m() -> Checked {
    on_floor(200.0, &ON_ANY_FLOOR)?;
    let more: [fn() -> Checked; 2] = [
        back_door_walk_along,
        lift_that_comes_down_ends_under_the_hero,
    ];
    on_floor(200.0, &more)
}

#[test]
fn lift_in_rotation_carries_the_hero() -> Checked {
    for dir in DIRS {
        let mut world = platform();
        hero(&mut world, 1.5, 10.0 + REST)?;
        let handle = world.entity_handles[&5];
        let mut from = pos(&world, 0);
        let mut grounded = 0;
        for frame in 0..63 {
            let mut next = *world.rigid_body_set[handle].position();
            next.rotation = Rotation::from_rotation_y(dir * DT) * next.rotation;
            world.rigid_body_set[handle].set_next_kinematic_position(next);
            world.character_controller_move(0, 0.0, -3.0, 0.0, DT)?;
            world.step(DT)?;
            if frame == 2 {
                from = pos(&world, 0);
            } else if frame > 2 {
                grounded += usize::from(look(&world, 0).2 == 5);
            }
        }
        // 1 radian about the centre of the lift.
        let axis = Vector::new(0.0, from.y, 0.0);
        let wanted = axis + Rotation::from_rotation_y(dir * 60.0 * DT) * (from - axis);
        let seen = (dir, pos(&world, 0), wanted, grounded);
        holds(
            (pos(&world, 0) - wanted).length() < 0.05 && grounded == 60,
            seen,
        );
    }
    Ok(())
}

/// A static wall across x, `thick` metres, its side toward the hero at `face`.
fn back_wall(face: f32, thick: f32) -> Wall {
    Wall {
        half: (thick / 2.0, 30.0),
        ..wall(3, FIXED, face - thick / 2.0)
    }
}

/// A door whose side toward the hero starts `start` metres from their side.
fn door_from(start: f32) -> Wall {
    Wall {
        half: (THIN, 30.0),
        ..wall(9, KINEMATIC, 0.3 + start + THIN)
    }
}

/// Walks `velocity` while the door comes at `speed` until its face reaches `face`, then goes back
/// for 0.5 s. Returns the place of the hero after each frame.
fn crushed(room: &mut Room, velocity: (f32, f32), speed: f32, face: f32) -> Checked<Vec<Vector>> {
    room.door = Vector::X * -speed;
    let mut places = Vec::new();
    while room.face() > face {
        places.push(room.frame(velocity)?);
    }
    room.door = Vector::X * speed;
    places.extend(room.walk(velocity, 0.5)?);
    Ok(places)
}

#[test]
fn a_walking_hero_a_door_crushes_on_a_wall_never_climbs_over_it() -> Checked {
    /// The side of the wall that looks at the hero: 0.02 m behind them.
    const FACE: f32 = -0.32;
    let mut failed = Vec::new();
    for case @ (walk, thick, speed, hz, start, long) in [
        (2.0, 0.1, 0.25, 120.0, 0.0, 30.0),
        (2.0, 0.1, 0.5, 60.0, 0.107, 30.0),
        (2.0, 0.2, 0.25, 60.0, 0.107, 30.0),
        (3.0, 0.1, 0.25, 120.0, 0.0, 30.0),
        // `long` is the half length of the wall and of the door.
        (3.0, 0.2, 0.25, 60.0, 0.0, 10.0),
    ] {
        let walls = [back_wall(FACE, thick), door_from(start)];
        let walls = walls.map(|w| Wall {
            half: (w.half.0, long),
            ..w
        });
        let mut room = Room::new(hz, true, &walls)?;
        let places = crushed(&mut room, (0.0, walk), speed, FACE)?;
        let bad = places.iter().find(|p| p.x < FACE - thick || p.y > 1.9);
        failed.extend(bad.map(|&at| (case, at)));
    }
    holds(failed.is_empty(), failed);
    Ok(())
}

#[test]
fn a_hero_a_door_crushes_in_a_corner_ends_behind_no_wall() -> Checked {
    /// The side of the wall across z that looks at the hero.
    const AHEAD: f32 = 0.7;
    let mut failed = Vec::new();
    for case @ (face, thick, start) in [(-0.32, 0.1, 0.007), (-0.30, 0.2, 0.0145)] {
        let ahead = Wall {
            x: 0.0,
            z: AHEAD + thick / 2.0,
            half: (30.0, thick / 2.0),
            ..wall(4, FIXED, 0.0)
        };
        let walls = [back_wall(face, thick), ahead, door_from(start)];
        let mut room = Room::new(60.0, true, &walls)?;
        let places = crushed(&mut room, (0.0, 2.0), 0.25, face)?;
        let out = |p: &&Vector| p.x < face - thick || p.z > AHEAD + thick;
        failed.extend(places.iter().find(out).map(|&at| (case, at)));
    }
    holds(failed.is_empty(), failed);
    Ok(())
}

/// Frames of a hero at 30 Hz, in the loop of the guide, who walks while the door of `walls` comes
/// at `speed`. `what` is put in the world first. Returns the x of the hero.
fn pushed_past(
    walls: &[Wall],
    what: Option<ColliderBuilder>,
    speed: f32,
    frames: usize,
) -> Checked<f32> {
    let mut room = Room::new(30.0, false, walls)?;
    // In group 1, listing group 3: with no group, the hero would meet every collider.
    regroup(&mut room.world, 0, groups(1, 4));
    if let Some(shape) = what {
        solid(&mut room.world, shape);
    }
    room.door = Vector::X * -speed;
    for _ in 0..frames {
        room.frame((0.0, 2.0))?;
    }
    Ok(pos(&room.world, 0).x)
}

#[test]
fn a_push_is_dropped_only_by_a_solid_of_the_hero() -> Checked {
    // A door at 8 m/s on a hero who does not slide, a thin wall touching them. The cast reads a
    // normal that is noise, and slides along it through the wall.
    let mut behind = Vec::new();
    for (gravity, start) in [(false, 0.0), (true, 0.0145)] {
        let walls = [back_wall(-0.30, 0.1), door_from(start)];
        let mut room = Room::new(30.0, gravity, &walls)?;
        room.world
            .add_character_controller(0, 0.35, 45.0, SKIN, 0.2, false, true)?;
        let places = crushed(&mut room, (0.0, 2.0), 8.0, -0.30)?;
        behind.extend(places.iter().find(|p| p.x < -0.4).map(|&at| (gravity, at)));
    }
    holds(behind.is_empty(), behind);

    // What the ray of a push lets through: 2 mm of a collider, just behind the hero.
    let plane =
        ColliderBuilder::cuboid(0.001, 1.0, 10.0).translation(Vector::new(-0.311, 1.0, 0.0));
    let nobody = groups(2, 0);
    let walls = [back_wall(-1.1, 0.2), door_from(0.007)];
    for what in [plane.clone().sensor(true), plane.collision_groups(nobody)] {
        let x = pushed_past(&walls, Some(what), 8.0, 4)?;
        holds((x + 0.78).abs() < 0.01, x);
    }
    // The centre of the hero is inside the door that pushes.
    let thick = Wall {
        half: (1.0, 10.0),
        ..wall(9, KINEMATIC, -0.05 + 1.0)
    };
    let x = pushed_past(&[thick], None, 2.0, 5)?;
    holds((x + 0.64).abs() < 0.01, x);
    Ok(())
}

#[test]
fn a_dropped_push_adds_nothing_to_what_the_hero_meets() -> Checked {
    // A wall of the world through the centre of the hero: every push is dropped, and the door
    // that only pushes is not met.
    let mut room = Room::new(30.0, false, &[door_from(0.5)])?;
    let through = ColliderBuilder::cuboid(0.005, 1.0, 10.0).translation(Vector::Y);
    solid(&mut room.world, through);
    room.world.character_listen(0, true)?;
    room.door = Vector::X * -12.0;
    room.frame((0.0, 2.0))?;
    room.frame((0.0, 2.0))?;
    let door = touched(&room.world, 9);
    holds(door.is_empty(), door);

    // The cast of a push slides through the first wall to a second one: dropped, so not met.
    let far = back_wall(-0.8, 0.2);
    let far = Wall { entity: 4, ..far };
    let walls = [back_wall(-0.30, 0.1), far, door_from(0.0)];
    let mut room = Room::new(30.0, false, &walls)?;
    room.world
        .add_character_controller(0, 0.35, 45.0, SKIN, 0.2, false, true)?;
    room.world.character_listen(0, true)?;
    room.door = Vector::X * -12.0;
    let mut met = Vec::new();
    for _ in 0..3 {
        room.frame((0.0, 2.0))?;
        met.extend(touched(&room.world, 4));
    }
    holds(met.is_empty(), met);
    Ok(())
}

/// A kinematic box of these half sizes on the body of entity 9, at `at`, that moves at `speed`.
fn mover(room: &mut Room, half: Vector, at: Vector, speed: Vector) {
    body(&mut room.world, 9, KINEMATIC, at.x, at.y);
    let handle = room.world.entity_handles[&9];
    room.world.rigid_body_set[handle].set_position(Pose::from_translation(at), true);
    let shape = ColliderBuilder::cuboid(half.x, half.y, half.z);
    attach(&mut room.world, 9, shape);
    room.door = speed;
}

/// Walks a hero for `frames` at 2 m/s toward a static step of `height`, its front at `front`.
/// Says whether the hero ends on it.
fn climbs(room: &mut Room, (front, height): (f32, f32), frames: usize) -> Checked<bool> {
    let step = ColliderBuilder::cuboid(10.0, height / 2.0, 2.0);
    let at = Vector::new(
        0.0,
        pos(&room.world, 0).y - REST + height / 2.0,
        front + 2.0,
    );
    solid(&mut room.world, step.translation(at));
    for _ in 0..frames {
        room.frame((0.0, 2.0))?;
    }
    Ok(pos(&room.world, 0).y > REST + height - 0.05)
}

#[test]
fn only_a_body_inside_from_the_side_that_moves_in_or_out_takes_the_step() -> Checked {
    let new = || Room::new(60.0, false, &[]);
    // A body that leaves the hero along the normal, out of a hero it has crushed on a wall.
    let mut room = Room::new(60.0, false, &[back_wall(-0.32, 0.1)])?;
    let half = Vector::splat(0.2);
    mover(
        &mut room,
        half,
        Vector::new(0.4, REST, 0.0),
        Vector::X * 0.1,
    );
    let out = climbs(&mut room, (0.5, 0.2), 60)?;
    holds(!out, ("out", pos(&room.world, 0)));

    // An enemy that goes along, 0.05 m inside the side of the hero.
    for height in [0.2, 0.3] {
        let mut room = new()?;
        let half = Vector::new(0.2, 0.5, 2.0);
        mover(
            &mut room,
            half,
            Vector::new(0.45, REST, 0.0),
            Vector::Z * 2.0,
        );
        let along = climbs(&mut room, (0.5, height), 60)?;
        holds(along, ("along", height, pos(&room.world, 0)));
    }

    // A door that is not inside yet.
    let half = Vector::new(0.1, 1.0, 10.0);
    let mut room = new()?;
    mover(
        &mut room,
        half,
        Vector::new(0.42, 1.0, 0.0),
        Vector::X * -2.0,
    );
    let ahead = climbs(&mut room, (0.35, 0.2), 30)?;
    holds(ahead, ("door ahead", pos(&room.world, 0)));

    // A hero whom a kinematic ground carries.
    let mut room = new()?;
    body(&mut room.world, 8, KINEMATIC, 0.0, -0.09);
    attach(&mut room.world, 8, ColliderBuilder::cuboid(3.0, 0.1, 6.0));
    let handle = room.world.entity_handles[&0];
    let on = Vector::new(0.0, REST + 0.01, 0.0);
    room.world.rigid_body_set[handle].set_position(Pose::from_translation(on), true);
    mover(
        &mut room,
        half,
        Vector::new(0.35, 1.0, 0.0),
        Vector::X * -2.0,
    );
    let carried = climbs(&mut room, (0.35, 0.2), 30)?;
    holds(carried, ("carried", pos(&room.world, 0)));

    // A body that comes up into the hero from below.
    let mut room = new()?;
    let half = Vector::new(0.3, 0.05, 0.2);
    mover(
        &mut room,
        half,
        Vector::new(0.0, 0.082, -0.268),
        Vector::Y * -0.1,
    );
    let below = climbs(&mut room, (0.33, 0.2), 14)?;
    holds(below, ("from below", pos(&room.world, 0)));
    Ok(())
}

/// A still hero that a door squeezes against a thin wall is never pushed through it, whichever of
/// the two enters the world first.
#[test]
fn a_door_never_pushes_a_still_hero_through_a_thin_wall() -> Checked {
    let cases = RATES.into_iter().flat_map(|hz| {
        [0.05, 0.1].into_iter().flat_map(move |half| {
            [0.0, 0.02, 0.05, 0.1].into_iter().flat_map(move |gap| {
                [0.5, 1.0, 2.0, 4.0].into_iter().flat_map(move |speed| {
                    let starts = OFFSETS.into_iter();
                    starts.flat_map(move |k| {
                        [false, true].map(|first| (hz, half, gap, speed, k, first))
                    })
                })
            })
        })
    });
    let mut through = Vec::new();
    for case @ (hz, half, gap, speed, offset, door_first) in cases {
        // The face of the wall that looks at the hero.
        let face = -0.3 - gap;
        let back = Wall {
            half: (half, 10.0),
            ..wall(3, FIXED, face - half)
        };
        let door = wall(9, KINEMATIC, 0.3 + offset + THIN);
        let walls = if door_first {
            [door, back]
        } else {
            [back, door]
        };
        let mut room = Room::new(hz, false, &walls)?;
        room.door = Vector::X * -speed;
        let mut behind = false;
        while room.face() > face {
            // Past the middle of the wall.
            behind |= room.frame((0.0, 0.0))?.x < face - half;
        }
        if behind {
            through.push(case);
        }
    }
    holds(through.is_empty(), (through.len(), through.first()));
    Ok(())
}

/// A hero whose centre starts inside a static wall is pushed out of it, though the way out crosses
/// its face.
#[test]
fn a_still_hero_that_starts_inside_a_static_wall_is_pushed_out() -> Checked {
    for dir in DIRS {
        let mut world = floored();
        // Its face is 0.05 m past the centre of the hero.
        solid(&mut world, block(-0.45 * dir, 1.0, 0.5, 1.0));
        hero(&mut world, 0.0, REST)?;
        run(&mut world, 0.0, 0.0, 1)?;
        let seen = pos(&world, 0);
        holds((seen.x * dir - 0.37).abs() < 0.001, seen);
    }
    Ok(())
}
