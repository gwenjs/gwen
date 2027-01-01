//! A round hero and the triangles of a mesh or of a heightfield.

use super::run::{cross, run, Row};
use super::scenes::{Hero, Scene};
use super::*;
use crate::physics3d::world::character_cast::RoundCasts;
use rapier3d::parry::query::{QueryDispatcher, ShapeCastHit, ShapeCastOptions, ShapeCastStatus};
use rapier3d::parry::utils::Array2;
use std::panic::{catch_unwind, AssertUnwindSafe};

const RADIUS: f32 = 0.3;
const SKIN: f32 = 0.02;
/// Of a time, a point and a normal.
const NEAR: f32 = 1.0e-4;
/// Half sizes of a ground, in metres.
const HALVES: [f32; 5] = [5.0, 10.0, 50.0, 200.0, 500.0];

fn unbuilt<E>(_: E) -> Physics3DError {
    Physics3DError::InvalidCollider {
        reason: InvalidColliderReason::UnknownShapeKind,
    }
}

/// The corners of a square of half size `half` turned around z by `degrees`.
fn corners(half: f32, degrees: f32) -> Vec<Vector> {
    let turn = Rotation::from_rotation_z(degrees.to_radians());
    let at = |(x, z): (f32, f32)| turn * Vector::new(x * half, 0.0, z * half);
    [(-1.0, -1.0), (-1.0, 1.0), (1.0, -1.0), (1.0, 1.0)]
        .map(at)
        .to_vec()
}

/// The first of the two triangles of a flat square, where `x + z` is under zero, as a mesh.
fn flat(half: f32) -> Checked<SharedShape> {
    SharedShape::trimesh(corners(half, 0.0), vec![[0, 1, 2]]).map_err(unbuilt)
}

fn heights() -> Array2<f32> {
    Array2::new(2, 2, vec![0.0; 4])
}

/// A round hero, and the lowest and the highest centre of its round parts.
type Shaped = (SharedShape, Vector, Vector);

/// A capsule, a ball, and a compound of two capsules whose lower one is turned by 0.3 rad.
fn rounds() -> [Shaped; 3] {
    let turn = Rotation::from_rotation_z(0.3);
    let part = |y: f32, turn: Rotation| {
        let at = Pose::from_parts(Vector::Y * y, turn);
        (at, SharedShape::capsule_y(0.25, RADIUS))
    };
    let compound = vec![part(0.25, Rotation::IDENTITY), part(-0.25, turn)];
    let low = turn * (Vector::Y * -0.25) - Vector::Y * 0.25;
    let half = Vector::Y * 0.5;
    [
        (SharedShape::capsule_y(0.5, RADIUS), -half, half),
        (SharedShape::ball(RADIUS), Vector::ZERO, Vector::ZERO),
        (SharedShape::compound(compound), low, half),
    ]
}

/// The cast of `hero` from `at` by `way` against `ground`, as a move asks it: the skin as target,
/// and a motion that leaves is free. `None`: not answered.
fn cast(
    ground: &SharedShape,
    hero: &SharedShape,
    at: Pose,
    way: Vector,
) -> Option<Option<ShapeCastHit>> {
    let options = ShapeCastOptions {
        max_time_of_impact: 1.0,
        target_distance: SKIN,
        stop_at_penetration: false,
        compute_impact_geometry_on_penetration: true,
    };
    let (ground, hero) = (ground.as_ref(), hero.as_ref());
    RoundCasts.cast_shapes(&at, way, ground, hero, options).ok()
}

#[track_caller]
fn hit(ground: &SharedShape, hero: &SharedShape, at: Pose, way: Vector) -> ShapeCastHit {
    let found = cast(ground, hero, at, way);
    match found.flatten() {
        Some(hit) => hit,
        None => {
            holds(false, (at, way, found));
            unreached()
        }
    }
}

/// [`holds`] has failed the test before this.
fn unreached() -> ShapeCastHit {
    ShapeCastHit {
        time_of_impact: f32::NAN,
        witness1: Vector::ZERO,
        witness2: Vector::ZERO,
        normal1: Vector::ZERO,
        normal2: Vector::ZERO,
        status: ShapeCastStatus::Failed,
        subshape1: 0,
        subshape2: 0,
    }
}

fn close(seen: Vector, wanted: Vector) -> bool {
    (seen - wanted).length() <= NEAR
}

/// The status of a cast that starts `gap` over the skin. At the skin it is a matter of rounding.
fn status_of(gap: f32, status: ShapeCastStatus) -> bool {
    let within = status == ShapeCastStatus::PenetratingOrWithinTargetDist;
    gap == 0.0 || within == (gap < 0.0)
}

/// Three poses, to the bit, from where one move stops the engine with parry's cast.
#[test]
fn the_three_poses_of_a_large_mesh_do_not_stop_the_engine() -> Checked {
    let poses: [(Hero, f32, [u32; 3]); 3] = [
        (
            Hero::Compound,
            5.0,
            [1_131_991_925, 1_102_363_061, 1_009_337_151],
        ),
        (
            Hero::Ball,
            20.0,
            [1_131_974_148, 1_119_198_521, 1_031_464_226],
        ),
        (
            Hero::Capsule,
            40.0,
            [1_132_178_113, 1_129_584_485, 1_058_915_822],
        ),
    ];
    let mut stopped = Vec::new();
    for (hero, tilt, bits) in poses {
        let from = Vector::from_array(bits.map(f32::from_bits));
        let mut world = new_world();
        let indices = vec![[0, 1, 2], [1, 3, 2]];
        let mesh = ColliderBuilder::trimesh(corners(500.0, tilt), indices);
        solid(&mut world, mesh.map_err(unbuilt)?);
        hero_with(
            &mut world,
            (from.x, from.y),
            (0.35, 0.2),
            vec![hero.shape()],
        )?;
        let handle = world.entity_handles[&0];
        world.rigid_body_set[handle].set_position(Pose::from_translation(from), true);
        let moved = catch_unwind(AssertUnwindSafe(|| -> Checked {
            world.character_controller_move(0, 0.7, -3.0, 0.31, DT)?;
            world.step(DT)
        }));
        match moved {
            Ok(done) => {
                done?;
                let way = pos(&world, 0) - from;
                holds(way.length() > 0.001, (hero, tilt, way));
            }
            Err(_) => stopped.push((hero, tilt)),
        }
    }
    holds(stopped.is_empty(), stopped);
    Ok(())
}

#[test]
fn a_round_hero_stands_on_a_mesh_of_any_size() -> Checked {
    let mut jobs = Vec::new();
    for half in HALVES {
        let row = Row {
            name: format!("mesh floor half {half}"),
            scene: Scene::Floor(half, true),
            limit: 0.35,
        };
        for hero in [Hero::Capsule, Hero::Ball, Hero::Compound] {
            for speed in [1.0, 4.0] {
                for hz in [30.0, 60.0, 144.0, 480.0] {
                    for start in [0, 13, 26, 39] {
                        let crossing = cross(hero, speed, hz, -3.0, (1.0, start));
                        jobs.push((row.clone(), crossing));
                    }
                }
            }
        }
    }
    let seen = on_threads(&jobs, |(row, crossing)| run(row, *crossing))?;
    let sunk = jobs.iter().zip(&seen).filter(|(_, seen)| seen.depth > 0.01);
    let sunk: Vec<_> = sunk
        .map(|((row, crossing), seen)| (&row.name, *crossing, seen.depth))
        .collect();
    holds(sunk.is_empty(), sunk);
    Ok(())
}

#[test]
fn a_capsule_at_its_skin_cast_down_hits_a_triangle_of_any_size() -> Checked {
    for half in HALVES {
        let ground = flat(half)?;
        for (hero, low, _) in rounds() {
            for gap in [0.1, 0.0, -0.005] {
                let y = RADIUS + SKIN + gap - low.y;
                let at = Vector::new(-0.25 * half, y, -0.3 * half);
                let found = hit(&ground, &hero, Pose::from_translation(at), Vector::Y * -2.0);
                let met = Vector::new(at.x + low.x, 0.0, at.z);
                let right = (found.time_of_impact - gap.max(0.0) / 2.0).abs() <= NEAR
                    && close(found.witness1, met)
                    && close(found.witness2, low - Vector::Y * RADIUS)
                    && close(found.normal1, Vector::Y)
                    && close(found.normal2, -Vector::Y)
                    && status_of(gap, found.status);
                holds(right, (half, gap, low, found));
            }
        }
    }
    Ok(())
}

#[test]
fn a_triangle_with_no_area_gives_no_hit() -> Checked {
    let (a, b) = (Vector::new(-5.0, 0.0, 0.0), Vector::new(5.0, 0.0, 0.0));
    // Three points of a line that the steps of an f32 take off it.
    let (p, q) = (Vector::new(0.1, 0.0, 0.7), Vector::new(1000.3, 0.0, 333.1));
    let flats = [
        [a, a, a],
        [a, a, b],
        [a, b, a],
        [b, a, a],
        [a, Vector::ZERO, b],
        [p, p.lerp(q, 0.3), q],
    ];
    let down = Vector::Y * -2.0;
    for points in flats {
        let ground = SharedShape::triangle(points[0], points[1], points[2]);
        let middle = (points[0] + points[1] + points[2]) / 3.0;
        for (hero, ..) in rounds() {
            for y in [1.0, 0.0] {
                let at = Pose::from_translation(middle + Vector::Y * y);
                let found = cast(&ground, &hero, at, down);
                holds(matches!(found, Some(None)), (points, y, found));
            }
        }
    }
    // Beside a good one in a mesh, which is still met.
    let mut points = corners(5.0, 0.0);
    points.extend([a, a, a]);
    let mesh = SharedShape::trimesh(points, vec![[4, 5, 6], [0, 1, 2]]).map_err(unbuilt)?;
    for (hero, low, _) in rounds() {
        let at = Vector::new(-1.0, 1.0 - low.y, -1.0);
        let found = hit(&mesh, &hero, Pose::from_translation(at), down);
        let time = (1.0 - RADIUS - SKIN) / 2.0;
        holds((found.time_of_impact - time).abs() <= NEAR, found);
        holds(close(found.normal1, Vector::Y), found);
    }
    Ok(())
}

#[test]
fn a_triangle_stops_from_both_sides() -> Checked {
    let ground = flat(50.0)?;
    let (up, down) = (Vector::Y * 2.0, Vector::Y * -2.0);
    for (hero, low, high) in rounds() {
        for gap in [0.1, -0.005] {
            let rise = RADIUS + SKIN + gap;
            let under = Pose::from_translation(Vector::new(-12.0, -rise - high.y, -15.0));
            let found = hit(&ground, &hero, under, up);
            let right = (found.time_of_impact - gap.max(0.0) / 2.0).abs() <= NEAR
                && close(found.normal1, -Vector::Y)
                && close(found.normal2, Vector::Y)
                && found.witness1.y.abs() <= NEAR
                && status_of(gap, found.status);
            holds(right, (gap, high, found));
            let over = Pose::from_translation(Vector::new(-12.0, rise - low.y, -15.0));
            for (at, way) in [(under, down), (over, up)] {
                let left = cast(&ground, &hero, at, way);
                holds(matches!(left, Some(None)), (gap, at, way, left));
            }
        }
    }
    Ok(())
}

#[test]
fn through_or_along_a_triangle() -> Checked {
    let ground = flat(50.0)?;
    let down = Vector::Y * -2.0;

    // The segment goes through: the way out is along the normal, as deep as its lower end.
    let upright = SharedShape::capsule_y(0.5, RADIUS);
    let at = Vector::new(-12.0, 0.1, -15.0);
    let found = hit(&ground, &upright, Pose::from_translation(at), down);
    let right = found.time_of_impact == 0.0
        && found.status == ShapeCastStatus::PenetratingOrWithinTargetDist
        && close(found.normal1, Vector::Y)
        && close(found.normal2, -Vector::Y)
        && close(found.witness1, Vector::new(at.x, 0.0, at.z))
        && close(found.witness2, Vector::Y * -0.8);
    holds(right, found);

    // Both ends of a lying one are as near: its middle is the point, move after move.
    let lying = SharedShape::capsule_x(0.5, RADIUS);
    for (along, tilt) in [(0.0, 1.0e-6), (0.5, -1.0e-6), (1.0, 0.0)] {
        let at = Vector::new(-12.0 + along, RADIUS + SKIN + 0.1, -15.0);
        let at = Pose::from_parts(at, Rotation::from_rotation_z(tilt));
        let found = hit(&ground, &lying, at, down);
        let off = (found.witness2 - Vector::Y * -RADIUS).length();
        holds(off <= 0.001, (tilt, off, found));
        holds((found.time_of_impact - 0.05).abs() <= NEAR, found);
    }
    Ok(())
}

#[test]
fn a_heightfield_is_hit_at_the_skin() -> Checked {
    for half in [5.0, 50.0, 500.0] {
        let scale = Vector::new(2.0 * half, 1.0, 2.0 * half);
        let ground = SharedShape::heightfield(heights(), scale);
        for (hero, low, _) in rounds() {
            for gap in [0.1, 0.0] {
                let y = RADIUS + SKIN + gap - low.y;
                let at = Vector::new(-0.25 * half, y, -0.3 * half);
                let found = hit(&ground, &hero, Pose::from_translation(at), Vector::Y * -2.0);
                let met = Vector::new(at.x + low.x, 0.0, at.z);
                let right = (found.time_of_impact - gap / 2.0).abs() <= NEAR
                    && close(found.witness1, met)
                    && close(found.normal1, Vector::Y)
                    && close(found.normal2, -Vector::Y);
                holds(right, (half, gap, low, found));
            }
        }
    }
    Ok(())
}

#[test]
fn a_round_hero_stands_on_a_flat_heightfield() -> Checked {
    for half in [5.0, 50.0, 500.0] {
        for hero in [Hero::Capsule, Hero::Ball, Hero::Compound] {
            let mut world = new_world();
            let scale = Vector::new(2.0 * half, 1.0, 2.0 * half);
            solid(&mut world, ColliderBuilder::heightfield(heights(), scale));
            hero_with(
                &mut world,
                (-1.9, hero.rest()),
                (0.35, 0.2),
                vec![hero.shape()],
            )?;
            let mut deepest = 0.0_f32;
            for _ in 0..90 {
                world.character_controller_move(0, 0.7, -3.0, 0.31, DT)?;
                world.step(DT)?;
                deepest = deepest.max(hero.rest() - pos(&world, 0).y);
            }
            // 1.5 s at 0.7 m/s.
            let way = pos(&world, 0).x + 1.9;
            holds(deepest < 0.01 && way > 1.0, (half, hero, deepest, way));
        }
    }
    Ok(())
}
