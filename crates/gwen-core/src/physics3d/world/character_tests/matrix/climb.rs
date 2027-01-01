//! One test for each point of the rule by which a round hero climbs a step.

use super::run::VERDICT;
use super::scenes::{LEDGE, R};
use super::*;

const ROUND: [Hero; 3] = [Hero::Capsule, Hero::Ball, Hero::Compound];

/// The runs of every round hero at 1 and 3 m/s and at each rate, in `scene`, with a `stepHeight`
/// of 0.35 and a fall speed of `vy`.
fn runs(scene: Scene, vy: f32) -> Checked<Vec<(Cross, Seen)>> {
    let row = Row {
        name: format!("{scene:?}"),
        scene,
        limit: 0.35,
    };
    let mut all = Vec::new();
    for hero in ROUND {
        for speed in [1.0, 3.0] {
            for hz in [30.0, 60.0, 144.0, 480.0] {
                let crossing = cross(hero, speed, hz, vy, (1.0, 0));
                all.push((crossing, run(&row, crossing)?));
            }
        }
    }
    Ok(all)
}

/// Every run ends on the side of the obstacle that `scene` wants, out of the solids, no higher
/// than asked and never back.
fn crosses(scene: Scene) -> Checked {
    let bad = runs(scene, -3.0)?;
    let bad: Vec<_> = bad.iter().filter(|(_, seen)| seen.failed != 0).collect();
    holds(bad.is_empty(), (scene, bad));
    Ok(())
}

#[test]
fn step_height_counts_from_the_support_that_carries_the_hero() -> Checked {
    // Each stair is 0.3 m over the one below, the fifth 1.5 m over the floor.
    crosses(Scene::Stairs(0.3, 0.6))?;
    // The step counts from the flat the ramp ends on, not from the floor.
    crosses(Scene::RampStep(0.3))?;
    // Over `stepHeight`, a step is a wall.
    crosses(Scene::Step(0.36))
}

#[test]
fn a_stair_has_no_smallest_tread() -> Checked {
    for (rise, tread) in [(0.15, 0.1), (0.2, 0.15), (0.3, 0.1)] {
        crosses(Scene::Stairs(rise, tread))?;
    }
    Ok(())
}

#[test]
fn a_ledge_before_a_wall_is_climbed_from_the_depth_where_the_hero_stands() -> Checked {
    for depth in [LEDGE - 0.005, LEDGE + 0.005] {
        for height in [0.15, 0.3] {
            crosses(Scene::Ledge(height, depth))?;
        }
    }
    Ok(())
}

#[test]
fn a_climb_needs_room_for_the_hero_on_the_step() -> Checked {
    crosses(Scene::Ceiling(0.3, -0.01))?;
    crosses(Scene::Ceiling(0.3, 0.01))
}

#[test]
fn a_low_dynamic_crate_is_no_step() -> Checked {
    // Far under `stepHeight`: neither on the crate, nor past it over its top.
    for (crossing, seen) in runs(Scene::Crate(0.1), -3.0)? {
        holds(seen.failed & VERDICT == 0, (crossing, seen));
        holds(seen.at[1] < 0.02, (crossing, seen));
    }
    for (crossing, seen) in runs(Scene::Crate(0.3), -3.0)? {
        holds(seen.failed == 0, (crossing, seen));
        holds(seen.at[1] < 0.02, (crossing, seen));
    }
    // With no fall, the skin nudges of 4,800 frames do not add up on its edge.
    let row = Row {
        name: "crate".into(),
        scene: Scene::Crate(0.3),
        limit: 0.35,
    };
    let seen = run(&row, cross(Hero::Capsule, 0.1, 480.0, 0.0, (1.0, 0)))?;
    holds(seen.at[1] < 0.02, seen);
    Ok(())
}

#[test]
fn a_climb_rises_over_several_frames_along_the_edge() -> Checked {
    // The round bottom rolls over the edge. The most a frame rises is its first stride past the
    // contact, `reach` before the face.
    const HEIGHT: f32 = 0.3;
    let reach = (HEIGHT * (2.0 * R - HEIGHT)).sqrt();
    for (crossing, seen) in runs(Scene::Step(HEIGHT), -3.0)? {
        let before = reach - crossing.speed / crossing.hz;
        let most = HEIGHT - R + (R * R - before * before).sqrt();
        holds(seen.failed == 0, (crossing, seen));
        holds(seen.rise < most + 0.002, (most, crossing, seen));
    }
    Ok(())
}

#[test]
fn the_fall_speed_changes_no_climb() -> Checked {
    let slow = runs(Scene::Step(0.3), -0.5)?;
    for ((crossing, fast), (_, slow)) in runs(Scene::Step(0.3), -9.0)?.iter().zip(&slow) {
        let apart = (fast.along - slow.along).abs();
        holds(apart < 0.001, (crossing, apart));
    }
    Ok(())
}

#[test]
fn a_step_of_a_triangle_mesh_is_climbed_without_a_fall_back() -> Checked {
    // Triangles give the edge a noisy normal at each frame of a slow climb, and none at a few.
    for (hz, vy) in [(30.0, -3.0), (60.0, -3.0), (144.0, -0.5)] {
        let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
        let mut points = Vec::new();
        for (x, y) in [(-20.0, 0.0), (1.0, 0.0), (1.0, 0.45), (20.0, 0.45)] {
            points.extend([Vector::new(x, y, -5.0), Vector::new(x, y, 5.0)]);
        }
        let quads = [0, 2, 4].map(|a: u32| [[a, a + 1, a + 2], [a + 2, a + 1, a + 3]]);
        let mesh = ColliderBuilder::trimesh(points, quads.concat());
        solid(
            &mut world,
            mesh.map_err(|_| Physics3DError::InvalidCollider {
                reason: InvalidColliderReason::UnknownShapeKind,
            })?,
        );
        hero_with(&mut world, (0.66, REST), (0.5, 0.2), vec![capsule()])?;
        let mut last = REST;
        for _ in 0..(5.0 * hz) as usize {
            world.character_controller_move(0, 0.1, vy, 0.0, 1.0 / hz)?;
            world.step(1.0 / hz)?;
            let y = pos(&world, 0).y;
            holds(y > last - 0.01, (hz, last, y));
            last = y;
        }
        holds(last > REST + 0.44, (hz, last));
    }
    Ok(())
}

#[test]
fn a_hero_held_by_a_stopped_door_is_not_pushed_into_a_wall() -> Checked {
    // In a corner of two walls, a door comes along x, and one along z that the hero walks into.
    let across = |entity, kind, z| Wall {
        x: 0.0,
        z,
        half: (10.0, THIN),
        ..wall(entity, kind, 0.0)
    };
    let walls = [
        back_wall(-R, 2.0 * THIN),
        door_from(0.0),
        across(4, FIXED, -R - THIN),
        across(8, KINEMATIC, 0.6 + THIN),
    ];
    let mut room = Room::new(30.0, false, &walls)?;
    (room.door, room.other) = (Vector::X * -0.25, Vector::Z * -0.25);
    while room.face() > -R {
        room.frame((0.0, 2.0))?;
    }
    (room.door, room.other) = (Vector::ZERO, Vector::ZERO);
    for _ in 0..30 {
        let at = room.frame((0.0, 2.0))?;
        holds(at.x > -0.001 && at.z > -0.001, at);
    }
    Ok(())
}

/// A hero of each round shape, thrown at the face of a ledge of `height`, its feet `under` its top
/// there: from then on they only go down. `rise` is their vertical speed at the start, and they
/// fall with `pull`. Where each ends, and the most one frame lifted them with no speed up.
fn thrown(
    (height, under, step): (f32, f32, f32),
    (rise, pull, hz): (f32, f32, f32),
) -> Checked<Vec<(Hero, Vector, f32)>> {
    let mut ends = Vec::new();
    for hero in ROUND {
        let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
        // The ledge stands on nothing: its face is at x = 1, its top at `height`.
        solid(&mut world, block(3.0, height / 2.0, 2.0, height / 2.0));
        // Where the feet are when the side of the hero reaches the face.
        let reached = height - under;
        let time = if pull > 0.0 { rise / pull } else { 0.0 };
        let feet = reached - rise * time / 2.0;
        // The centre is this far over the feet: the rest height, less the skin of 0.02.
        let (x, y) = (1.0 - R - 0.01 - 3.0 * time, feet + hero.rest() - 0.02);
        hero_with(&mut world, (x, y), (step, 0.2), vec![hero.shape()])?;
        let (dt, mut vy, mut lift) = (1.0 / hz, rise, 0.0_f32);
        for _ in 0..(0.5 * hz + time * hz) as usize {
            let before = pos(&world, 0).y;
            world.character_controller_move(0, 3.0, vy, 0.0, dt)?;
            world.step(dt)?;
            if vy <= 0.0 {
                lift = lift.max(pos(&world, 0).y - before);
            }
            vy -= pull * dt;
        }
        ends.push((hero, pos(&world, 0), lift));
    }
    Ok(ends)
}

#[test]
fn a_hero_who_falls_beside_a_ledge_is_not_lifted_onto_it() -> Checked {
    for step in [0.0, 0.35] {
        for under in [0.08, 0.15, 0.25, 0.29] {
            for vy in [-0.5, -3.0] {
                for hz in [30.0, 60.0, 144.0, 480.0] {
                    for (hero, at, lift) in thrown((3.0, under, step), (vy, 0.0, hz))? {
                        let seen = (hero, step, under, vy, hz, at, lift);
                        holds(at.x < 1.0 && lift < 0.001, seen);
                    }
                }
            }
        }
    }
    Ok(())
}

#[test]
fn a_jump_that_stops_under_a_ledge_does_not_land_on_it() -> Checked {
    for hz in [30.0, 60.0, 144.0] {
        for (hero, at, lift) in thrown((1.0, 0.28, 0.1), (3.75, 9.81, hz))? {
            holds(at.x < 1.0 && lift < 0.001, (hero, hz, at, lift));
        }
    }
    Ok(())
}

#[test]
fn a_hero_can_still_end_on_a_ledge_whose_edge_comes_under_their_round_bottom() -> Checked {
    // Feet 0.02 under the top: the edge is under the round bottom, at an angle they can walk.
    for hz in [60.0, 144.0] {
        for (hero, at, _) in thrown((3.0, 0.02, 0.35), (-0.5, 0.0, hz))? {
            holds(at.x > 1.0 && at.y > 3.0, (hero, hz, at));
        }
    }
    Ok(())
}

#[test]
fn a_compound_of_two_balls_does_not_float_over_a_ridge_between_them() -> Checked {
    // Neither ball touches the ridge: it is 0.2 m wide, and they are 0.3 m apart.
    for height in [0.15, 0.25] {
        let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
        solid(
            &mut world,
            ColliderBuilder::cuboid(20.0, 0.5, 20.0).translation(Vector::Y * -0.5),
        );
        let mut points = Vec::new();
        for (x, y) in [(-0.1, 0.0), (-0.1, height), (0.1, height), (0.1, 0.0)] {
            points.extend([Vector::new(x, y, -5.0), Vector::new(x, y, 5.0)]);
        }
        let quads = [0, 2, 4].map(|a: u32| [[a, a + 1, a + 2], [a + 2, a + 1, a + 3]]);
        let mesh = ColliderBuilder::trimesh(points, quads.concat());
        solid(
            &mut world,
            mesh.map_err(|_| Physics3DError::InvalidCollider {
                reason: InvalidColliderReason::UnknownShapeKind,
            })?,
        );
        let ball = |x| {
            let at = Pose::from_translation(Vector::X * x);
            (at, SharedShape::ball(0.3))
        };
        let shape = ColliderBuilder::compound(vec![ball(-0.45), ball(0.45)]);
        hero_with(&mut world, (0.0, 0.32), (0.35, 0.2), vec![shape])?;
        for frame in 0..120 {
            let along = if frame < 60 { 0.0 } else { 1.0 };
            world.character_controller_move(0, 0.0, -3.0, along, DT)?;
            world.step(DT)?;
            let y = pos(&world, 0).y;
            holds((y - 0.32).abs() < 0.005, (height, frame, y));
            holds(world.cc_state[0] == 1.0, (height, frame));
        }
    }
    Ok(())
}
