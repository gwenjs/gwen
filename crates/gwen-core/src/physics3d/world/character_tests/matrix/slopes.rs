//! A round hero on a ground of two large triangles that leans.

use super::scenes::R;
use super::*;

/// The starts along the lean: at the middle of the mesh, and halfway to its side.
const STARTS: u16 = 10;

/// A ground of half size `half` that rises toward +x by `degrees`, and its normal.
fn leaning(half: f32, degrees: f32) -> Checked<(ColliderBuilder, Vector)> {
    let turn = Rotation::from_rotation_z(degrees.to_radians());
    let at = |x: f32, z: f32| turn * Vector::new(x * half, 0.0, z * half);
    let points = vec![at(-1.0, -1.0), at(-1.0, 1.0), at(1.0, -1.0), at(1.0, 1.0)];
    let mesh = ColliderBuilder::trimesh(points, vec![[0, 1, 2], [1, 3, 2]]);
    let mesh = mesh.map_err(|_| Physics3DError::InvalidCollider {
        reason: InvalidColliderReason::UnknownShapeKind,
    })?;
    Ok((mesh, turn * Vector::Y))
}

/// Two seconds at 60 Hz on a leaning ground, from `up` over it, at `(vx, vz)` and with the fall
/// speed that `fall` makes of the last one. Calls `each` with the frame, how far under their skin
/// the hero is, and how far they went along x.
fn leans(
    hero: Hero,
    (half, degrees): (f32, f32),
    limit: f32,
    (start, up): (u16, f32),
    (vx, vz): (f32, f32),
    fall: impl Fn(f32) -> f32,
    mut each: impl FnMut(usize, f32, f32),
) -> Checked {
    let (ground, normal) = leaning(half, degrees)?;
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    solid(&mut world, ground);
    let side = f32::from(start % 2) * half * 0.5;
    let x = side - 1.9 + 0.39 * f32::from(start);
    let over = hero.rest() / normal.y + 0.6 * normal.x.abs() + up;
    let y = over - x * normal.x / normal.y;
    hero_with(&mut world, (x, y), (0.35, 0.2), vec![hero.shape()])?;
    world.add_character_controller(0, 0.35, limit, 0.02, 0.2, true, true)?;
    let (from, mut vy) = (pos(&world, 0), 0.0);
    for frame in 0..120 {
        vy = fall(vy);
        world.character_controller_move(0, vx, vy, vz, 1.0 / 60.0)?;
        world.step(1.0 / 60.0)?;
        let at = pos(&world, 0);
        // The centre of the round bottom, 0.3 of radius.
        let bottom = at - Vector::Y * (hero.rest() - R);
        each(frame, R - bottom.dot(normal), at.x - from.x);
    }
    Ok(())
}

#[test]
fn a_ball_that_falls_on_a_leaning_mesh_does_not_go_through() -> Checked {
    let fall = |vy: f32| (vy - 9.81 * 2.0 / 60.0).max(-30.0);
    for ground in [50.0, 500.0].map(|half| [(half, 5.0), (half, 20.0), (half, 40.0)]) {
        for ground in ground {
            for start in 0..STARTS {
                let mut deepest = 0.0_f32;
                let seen = |_, under: f32, _| deepest = deepest.max(under);
                leans(
                    Hero::Ball,
                    ground,
                    46.0,
                    (start, 3.0),
                    (0.0, 0.0),
                    fall,
                    seen,
                )?;
                holds(deepest < 1.0, (ground, start, deepest));
            }
        }
    }
    Ok(())
}

#[test]
fn a_round_hero_walks_up_a_leaning_mesh() -> Checked {
    for hero in [Hero::Capsule, Hero::Ball, Hero::Compound] {
        for ground in [(50.0, 20.0), (50.0, 40.0)] {
            for start in 0..STARTS {
                let (mut deepest, mut way) = (0.0_f32, 0.0);
                // The first third of a second settles the hero.
                let seen = |frame, under: f32, along| {
                    if frame >= 20 {
                        (deepest, way) = (deepest.max(under), along);
                    }
                };
                leans(
                    hero,
                    ground,
                    46.0,
                    (start, 0.0),
                    (0.7, 0.31),
                    |_| -3.0,
                    seen,
                )?;
                // Half of the 1.4 m that 2 s at 0.7 m/s go.
                holds(
                    deepest < 0.01 && way > 0.66,
                    (hero, ground, start, deepest, way),
                );
            }
        }
    }
    Ok(())
}

/// Nothing refuses a `slopeLimit` of 90 degrees and over: every face is then one to walk on.
#[test]
fn a_slope_limit_of_90_degrees_and_over_lets_no_round_hero_into_a_mesh() -> Checked {
    for hero in [Hero::Capsule, Hero::Ball, Hero::Compound] {
        for ground in [(50.0, 0.0), (500.0, 0.0), (50.0, 40.0)] {
            for limit in [90.0, 120.0] {
                for start in 0..STARTS {
                    let mut deepest = 0.0_f32;
                    let seen = |_, under: f32, _| deepest = deepest.max(under);
                    leans(
                        hero,
                        ground,
                        limit,
                        (start, 0.0),
                        (0.7, 0.31),
                        |_| -3.0,
                        seen,
                    )?;
                    holds(deepest < 0.01, (hero, ground, limit, start, deepest));
                }
            }
        }
    }
    Ok(())
}
