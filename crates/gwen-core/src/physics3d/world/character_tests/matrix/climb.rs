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
    assert!(bad.is_empty(), "{scene:?}: {bad:?}");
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
        assert!(seen.failed & VERDICT == 0, "{crossing:?} {seen:?}");
        assert!(seen.at[1] < 0.02, "{crossing:?} {seen:?}");
    }
    for (crossing, seen) in runs(Scene::Crate(0.3), -3.0)? {
        assert!(seen.failed == 0, "{crossing:?} {seen:?}");
        assert!(seen.at[1] < 0.02, "{crossing:?} {seen:?}");
    }
    // With no fall, the skin nudges of 4,800 frames do not add up on its edge.
    let row = Row {
        name: "crate".into(),
        scene: Scene::Crate(0.3),
        limit: 0.35,
    };
    let seen = run(&row, cross(Hero::Capsule, 0.1, 480.0, 0.0, (1.0, 0)))?;
    assert!(seen.at[1] < 0.02, "{seen:?}");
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
        assert!(seen.failed == 0, "{crossing:?} {seen:?}");
        assert!(seen.rise < most + 0.002, "{most}: {crossing:?} {seen:?}");
    }
    Ok(())
}

#[test]
fn the_fall_speed_changes_no_climb() -> Checked {
    let slow = runs(Scene::Step(0.3), -0.5)?;
    for ((crossing, fast), (_, slow)) in runs(Scene::Step(0.3), -9.0)?.iter().zip(&slow) {
        let apart = (fast.along - slow.along).abs();
        assert!(apart < 0.001, "{crossing:?}: {apart}");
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
            assert!(y > last - 0.01, "{hz} Hz: from {last} to {y}");
            last = y;
        }
        assert!(last > REST + 0.44, "{hz} Hz: {last}");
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
        assert!(at.x > -0.001 && at.z > -0.001, "{at}");
    }
    Ok(())
}
