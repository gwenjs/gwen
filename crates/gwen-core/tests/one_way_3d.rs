//! 3D one-way platforms hold a body on their upper side and let it through from the other.
//! The upper side is the platform collider's local +Y, or -Y when `gravity.y > 0`.
//!
//! Native only. Run with `--features physics3d`. Each case owns one world, built through the
//! body buffer and dropped with the case.
#![cfg(feature = "physics3d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::ecs::entity::EntityManager;
use gwen_core::link::Physics3DLink;
use gwen_core::physics3d::body_record::*;
use gwen_core::transform3d::TransformSystem3D;
use std::f32::consts::FRAC_1_SQRT_2 as HALF;

type Outcome = Result<(), Box<dyn std::error::Error>>;

const UP: [f32; 3] = [0.0, 9.81, 0.0];
const DOWN: [f32; 3] = [0.0, -9.81, 0.0];
const LEVEL: [f32; 4] = [0.0, 0.0, 0.0, 1.0];
const QUARTER_X: [f32; 4] = [HALF, 0.0, 0.0, HALF];
const QUARTER_Z: [f32; 4] = [0.0, 0.0, HALF, HALF];
const HALF_X: [f32; 4] = [1.0, 0.0, 0.0, 0.0];
const HALF_Z: [f32; 4] = [0.0, 0.0, 1.0, 0.0];
/// Whether the platform is created before the ball.
const ORDERS: [bool; 2] = [true, false];
/// Where a ball of radius 0.2 rests on a platform of half thickness 0.2.
const REST: f32 = 0.4;

#[derive(Clone, Copy)]
struct Ball {
    at: [f32; 3],
    velocity: [f32; 3],
    turn: [f32; 4],
    gravity_scale: f32,
}

/// A ball at rest, not turned.
const STILL: Ball = Ball {
    at: [0.0; 3],
    velocity: [0.0; 3],
    turn: LEVEL,
    gravity_scale: 1.0,
};

fn order(platform_first: bool) -> &'static str {
    if platform_first {
        "platform created before the ball"
    } else {
        "ball created before the platform"
    }
}

fn set<const N: usize>(words: &mut [u32], indexes: [usize; N], values: [f32; N]) {
    for (index, value) in indexes.into_iter().zip(values) {
        words[index] = value.to_bits();
    }
}

/// The record of a body of `kind` with one collider of `shape`, sized `sizes`.
fn record(slot: u32, kind: u32, ball: Ball, shape: u32, sizes: [f32; 3], flags: u32) -> Vec<u32> {
    let mut words = vec![0; BODY_WORDS];
    words[BODY_SLOT] = slot;
    words[BODY_KIND] = kind;
    words[BODY_FLAGS] = BODY_FLAG_POSE;
    words[BODY_COLLIDERS] = 1;
    set(&mut words, [BODY_X, BODY_Y, BODY_Z], ball.at);
    set(&mut words, [BODY_VX, BODY_VY, BODY_VZ], ball.velocity);
    let rotation = [
        BODY_ROTATION_X,
        BODY_ROTATION_Y,
        BODY_ROTATION_Z,
        BODY_ROTATION_W,
    ];
    set(&mut words, rotation, ball.turn);
    set(&mut words, [BODY_GRAVITY_SCALE], [ball.gravity_scale]);
    let mut part = vec![0; COLLIDER_WORDS];
    part[COLLIDER_KIND] = shape;
    part[COLLIDER_FLAGS] = flags;
    (part[COLLIDER_MEMBERSHIP], part[COLLIDER_FILTER]) = (u32::MAX, u32::MAX);
    set(&mut part, [COLLIDER_A, COLLIDER_B, COLLIDER_C], sizes);
    set(&mut part, [COLLIDER_DENSITY, COLLIDER_FRICTION], [1.0, 0.5]);
    words.extend(part);
    words
}

/// A fixed one-way box at the origin, thin along its local Y and turned by `turn`, and `ball`,
/// created in the given order. Gives the position then the velocity of the ball after 60 steps.
fn run(
    gravity: [f32; 3],
    turn: [f32; 4],
    ball: Ball,
    platform_first: bool,
) -> Result<([f32; 3], [f32; 3]), Box<dyn std::error::Error>> {
    let mut link = Physics3DLink::new();
    link.init(gravity[0], gravity[1], gravity[2]);
    let (mut nodes, mut entities) = (TransformSystem3D::new(), EntityManager::new(2));
    let platform_slot = entities.create_entity()?.index();
    let ball_slot = entities.create_entity()?.index();
    let fixed = Ball { turn, ..STILL };
    // Wide, so that sideways gravity does not take the ball past an edge.
    let platform = record(
        platform_slot,
        0,
        fixed,
        0,
        [10.0, 0.2, 10.0],
        COLLIDER_FLAG_ONE_WAY,
    );
    let thrown = record(ball_slot, 1, ball, 1, [0.2; 3], 0);
    let records = if platform_first {
        [platform, thrown]
    } else {
        [thrown, platform]
    };
    let words = records.concat();
    link.reserve_body_buffer(words.len() as u32);
    link.body_buffer_mut().copy_from_slice(&words);
    link.build_bodies(words.len() as u32, &mut nodes, &entities)?;
    for _ in 0..60 {
        link.step(1.0 / 60.0, &mut nodes, &entities)?;
    }
    let state = link.world_mut()?.get_body_state(ball_slot);
    Ok((
        [state[0], state[1], state[2]],
        [state[7], state[8], state[9]],
    ))
}

#[test]
fn a_body_lands_on_a_one_way_platform_under_positive_gravity() -> Outcome {
    for platform_first in ORDERS {
        let ball = Ball {
            at: [0.0, -1.0, 0.0],
            ..STILL
        };
        let ([_, y, _], [_, vy, _]) = run(UP, LEVEL, ball, platform_first)?;
        let rests = (y + REST).abs() < 0.01 && vy.abs() < 0.05;
        assert_eq!(
            rests,
            true,
            "{}: the ball falling on the platform's -Y face ends at y {y}, vy {vy}",
            order(platform_first)
        );
    }
    Ok(())
}

#[test]
fn a_body_thrown_from_the_ground_side_passes_under_positive_gravity() -> Outcome {
    for platform_first in ORDERS {
        let ball = Ball {
            at: [0.0, 1.0, 0.0],
            velocity: [0.0, -8.0, 0.0],
            ..STILL
        };
        let ([_, y, _], _) = run(UP, LEVEL, ball, platform_first)?;
        assert_eq!(
            y < -1.0,
            true,
            "{}: the ball thrown from the platform's +Y ends at y {y}",
            order(platform_first)
        );
    }
    Ok(())
}

#[test]
fn a_turned_platform_holds_on_its_own_upper_side() -> Outcome {
    // Where the platform's local -Y points after each turn.
    let platforms = [
        ("turned a quarter turn about X", QUARTER_X, [0.0, 0.0, -1.0]),
        ("turned a quarter turn about Z", QUARTER_Z, [1.0, 0.0, 0.0]),
    ];
    for (platform, turn, held) in platforms {
        for platform_first in ORDERS {
            // 1 starts on the held side, -1 on the other; both are thrown at the platform.
            for from in [1.0, -1.0] {
                let ball = Ball {
                    at: held.map(|axis| axis * from),
                    velocity: held.map(|axis| axis * from * -5.0),
                    gravity_scale: 0.0,
                    ..STILL
                };
                let (end, _) = run(UP, turn, ball, platform_first)?;
                let along: f32 = end.iter().zip(held).map(|(at, axis)| at * axis).sum();
                let expected = if from > 0.0 {
                    (along - REST).abs() < 0.01
                } else {
                    along > 1.0
                };
                assert_eq!(
                    expected,
                    true,
                    "platform {platform}, {}: the ball thrown from side {from} ends at {along} \
                     along the platform's -Y",
                    order(platform_first)
                );
            }
        }
    }
    Ok(())
}

#[test]
fn a_turned_body_rests_on_a_one_way_platform_under_positive_gravity() -> Outcome {
    let bodies = [
        ("a quarter turn about X", QUARTER_X),
        ("a quarter turn about Z", QUARTER_Z),
        ("a half turn about X", HALF_X),
        ("a half turn about Z", HALF_Z),
    ];
    for (body, turn) in bodies {
        for platform_first in ORDERS {
            let ball = Ball {
                at: [0.0, -1.0, 0.0],
                turn,
                ..STILL
            };
            let ([_, y, _], [_, vy, _]) = run(UP, LEVEL, ball, platform_first)?;
            let rests = (y + REST).abs() < 0.01 && vy.abs() < 0.05;
            assert_eq!(
                rests,
                true,
                "level platform, ball turned {body}, {}: ends at y {y}, vy {vy}",
                order(platform_first)
            );
        }
    }
    Ok(())
}

#[test]
fn the_held_side_faces_against_the_sign_of_gravity_y() -> Outcome {
    // Gravity, gravity scale of the ball, then the y of the face that holds.
    let cases: [([f32; 3], f32, f32); 11] = [
        ([9.81, 0.0, 0.0], 1.0, 1.0),
        ([0.0, 0.0, 9.81], 1.0, 1.0),
        ([0.0, 0.0, 0.0], 1.0, 1.0),
        ([9.81, -9.81, 9.81], 1.0, 1.0),
        ([-9.81, 9.81, 0.0], 1.0, -1.0),
        ([0.0, 9.81, -9.81], 1.0, -1.0),
        ([0.0, 0.01, 0.0], 1.0, -1.0),
        (DOWN, 0.0, 1.0),
        (DOWN, -1.0, 1.0),
        (UP, 0.0, -1.0),
        (UP, -1.0, -1.0),
    ];
    for (gravity, gravity_scale, held) in cases {
        for platform_first in ORDERS {
            for from in [held, -held] {
                let ball = Ball {
                    at: [0.0, from, 0.0],
                    velocity: [0.0, from * -8.0, 0.0],
                    gravity_scale,
                    ..STILL
                };
                let ([_, y, _], _) = run(gravity, LEVEL, ball, platform_first)?;
                // Stopped or gone through, the ball ends on the held side.
                assert_eq!(
                    y * held > 0.3,
                    true,
                    "gravity {gravity:?}, gravity scale {gravity_scale}, {}: the ball thrown from \
                     y {from} at the platform ends at y {y}, held face at y {held}",
                    order(platform_first)
                );
            }
        }
    }
    Ok(())
}
