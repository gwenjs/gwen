//! One-way platforms hold a body on their upper side and let it through from the other.
//! The upper side is the platform collider's local +Y, or -Y when `gravity.y > 0`.
//!
//! Native only. Run with `--features physics2d`. Each test owns one
//! `PhysicsWorld` and drops it when the function returns.

#![cfg(feature = "physics2d")]

use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsMaterial, PhysicsWorld,
};

use std::f32::consts::{FRAC_PI_2, FRAC_PI_4, PI};

const DT: f32 = 1.0 / 60.0;
const PLATFORM_SLOT: u32 = 0;
const BODY_SLOT: u32 = 1;
/// Wide enough that the body cannot leave the platform sideways.
const PLATFORM_HW: f32 = 2.0;
const PLATFORM_HH: f32 = 0.5;
const BODY_HW: f32 = 0.4;
const BODY_HH: f32 = 0.5;
/// Centre below the platform, with a 1 m gap between the body top and the underside.
const LAUNCH_Y: f32 = -2.0;
/// Metres per second. One step moves `UP_VY * DT` = 0.1 m, less than the 1 m thickness.
const UP_VY: f32 = 6.0;
/// Steps of free motion. `y = LAUNCH_Y + n * UP_VY * DT` clears the top (0.5) after 25
/// steps and sits 1 m above the resting centre after 40 steps.
const UP_STEPS: u32 = 40;
const GRAVITY_Y: f32 = -9.81;
/// Centre above the platform. Drop to the resting centre is 3 m.
const DROP_Y: f32 = 4.0;
/// One second of contact settling after the free-fall time. Rapier's default
/// `normalized_allowed_linear_error` is 0.005 (`rapier2d-0.36.1`
/// `dynamics/integration_parameters.rs:417`) and `length_unit` is 1 (`:430`), so
/// `allowed_linear_error` (`:364-365`) is 0.005 m.
const SETTLE_STEPS: u32 = 60;
/// Twice that allowed error.
const REST_TOL: f32 = 0.01;
/// Centre after `UP_STEPS` of free motion: `LAUNCH_Y + UP_STEPS * UP_VY * DT`.
fn free_flight_y() -> f32 {
    LAUNCH_Y + (UP_STEPS as f32) * UP_VY * DT
}

/// `UP_STEPS` rounded additions. Each errs by at most one ulp of
/// `|LAUNCH_Y| + |travel|`. `f32::EPSILON` is one ulp of 1.
fn free_flight_tol() -> f32 {
    let travel = (UP_STEPS as f32) * UP_VY * DT;
    (UP_STEPS as f32) * f32::EPSILON * (LAUNCH_Y.abs() + travel.abs())
}

/// Rapier sleeps a body slower than this (`rigid_body_components.rs:1026`).
const REST_SPEED: f32 = 0.4;

fn collider(one_way: bool) -> ColliderOptions {
    ColliderOptions {
        // Frictionless, no bounce: the landing velocity stays vertical.
        material: PhysicsMaterial {
            restitution: 0.0,
            friction: 0.0,
        },
        is_one_way: one_way,
        ..ColliderOptions::default()
    }
}

fn platform_top() -> f32 {
    PLATFORM_HH
}

fn platform_bottom() -> f32 {
    -PLATFORM_HH
}

fn rest_y() -> f32 {
    platform_top() + BODY_HH
}

/// Shape of the dynamic body.
#[derive(Clone, Copy)]
enum Shape {
    Box,
    Ball,
}

/// A fixed platform at the origin and one dynamic body.
#[derive(Clone, Copy)]
struct Setup {
    one_way: bool,
    body_first: bool,
    gravity: (f32, f32),
    platform_hw: f32,
    platform_turn: f32,
    shape: Shape,
    turn: f32,
    from: (f32, f32),
    velocity: (f32, f32),
    gravity_scale: f32,
    friction: f32,
    locked: bool,
}

/// A locked, level box at rest over a level platform, without gravity.
const LEVEL: Setup = Setup {
    one_way: true,
    body_first: false,
    gravity: (0.0, 0.0),
    platform_hw: PLATFORM_HW,
    platform_turn: 0.0,
    shape: Shape::Box,
    turn: 0.0,
    from: (0.0, 0.0),
    velocity: (0.0, 0.0),
    gravity_scale: 1.0,
    friction: 0.0,
    locked: true,
};

fn with_friction(one_way: bool, friction: f32) -> ColliderOptions {
    let mut options = collider(one_way);
    options.material.friction = friction;
    options
}

fn add_platform(world: &mut PhysicsWorld, setup: Setup) -> Result<(), Physics2DError> {
    let platform = world.add_rigid_body(
        PLATFORM_SLOT,
        0.0,
        0.0,
        BodyType::Fixed,
        BodyOptions::default(),
    )?;
    world.add_box_collider(
        platform,
        setup.platform_hw,
        PLATFORM_HH,
        with_friction(setup.one_way, setup.friction),
    )?;
    if !world.set_body_pose(PLATFORM_SLOT, 0.0, 0.0, setup.platform_turn) {
        return Err(Physics2DError::BodyNotFound {
            slot: PLATFORM_SLOT,
        });
    }
    Ok(())
}

fn add_body(world: &mut PhysicsWorld, setup: Setup) -> Result<(), Physics2DError> {
    let (x, y) = setup.from;
    let options = BodyOptions {
        gravity_scale: setup.gravity_scale,
        ..BodyOptions::default()
    };
    let body = world.add_rigid_body(BODY_SLOT, x, y, BodyType::Dynamic, options)?;
    let material = with_friction(false, setup.friction);
    match setup.shape {
        Shape::Box => world.add_box_collider(body, BODY_HW, BODY_HH, material)?,
        Shape::Ball => world.add_ball_collider(body, BODY_HW, material)?,
    }
    // `set_body_pose` and `set_linear_velocity` return false when the slot has no body.
    let (vx, vy) = setup.velocity;
    if !world.set_body_pose(BODY_SLOT, x, y, setup.turn)
        || !world.set_linear_velocity(BODY_SLOT, vx, vy)
    {
        return Err(Physics2DError::BodyNotFound { slot: BODY_SLOT });
    }
    world.lock_body_rotation(BODY_SLOT, setup.locked)
}

/// The world is returned to the caller.
fn build(setup: Setup) -> Result<PhysicsWorld, Physics2DError> {
    let mut world = PhysicsWorld::new(setup.gravity.0, setup.gravity.1);
    if setup.body_first {
        add_body(&mut world, setup)?;
        add_platform(&mut world, setup)?;
    } else {
        add_platform(&mut world, setup)?;
        add_body(&mut world, setup)?;
    }
    Ok(world)
}

/// Fixed platform at the origin and a dynamic box.
///
/// `body_first` creates the dynamic body and its collider before the platform.
/// The order decides which collider Rapier calls the first, and `OneWayHooks` reads the
/// held side in that collider's frame. Slots stay `PLATFORM_SLOT` and `BODY_SLOT`.
fn scene(
    one_way: bool,
    body_first: bool,
    y: f32,
    vy: f32,
    gravity_y: f32,
) -> Result<PhysicsWorld, Physics2DError> {
    build(Setup {
        one_way,
        body_first,
        from: (0.0, y),
        velocity: (0.0, vy),
        gravity: (0.0, gravity_y),
        ..LEVEL
    })
}

fn steps(world: &mut PhysicsWorld, count: u32) -> Result<(), Physics2DError> {
    for _ in 0..count {
        world.step(DT)?;
    }
    Ok(())
}

fn centre_y(world: &PhysicsWorld) -> Result<f32, Physics2DError> {
    let (_x, y, _angle) = world
        .get_position(BODY_SLOT)
        .ok_or(Physics2DError::BodyNotFound { slot: BODY_SLOT })?;
    Ok(y)
}

fn velocity_y(world: &PhysicsWorld) -> Result<f32, Physics2DError> {
    let (_vx, vy) = world
        .get_linear_velocity(BODY_SLOT)
        .ok_or(Physics2DError::BodyNotFound { slot: BODY_SLOT })?;
    Ok(vy)
}

#[test]
fn a_body_passes_up_through_a_one_way_platform() -> Result<(), Physics2DError> {
    passes_up(false)
}

#[test]
fn a_body_passes_up_through_a_one_way_platform_when_the_body_was_created_first(
) -> Result<(), Physics2DError> {
    passes_up(true)
}

fn passes_up(body_first: bool) -> Result<(), Physics2DError> {
    let mut world = scene(true, body_first, LAUNCH_Y, UP_VY, 0.0)?;
    steps(&mut world, UP_STEPS)?;
    let y = centre_y(&world)?;
    let vy = velocity_y(&world)?;
    let expected = free_flight_y();
    let delta = (y - expected).abs();
    assert_eq!(
        delta.clamp(0.0, free_flight_tol()),
        delta,
        "centre y {y} expected {expected}"
    );
    assert_eq!(
        vy.total_cmp(&0.0),
        std::cmp::Ordering::Greater,
        "upward speed {vy}"
    );
    Ok(())
}

#[test]
fn a_body_lands_on_a_one_way_platform() -> Result<(), Physics2DError> {
    lands(false)
}

#[test]
fn a_body_lands_on_a_one_way_platform_when_the_body_was_created_first() -> Result<(), Physics2DError>
{
    lands(true)
}

fn lands(body_first: bool) -> Result<(), Physics2DError> {
    let mut world = scene(true, body_first, DROP_Y, 0.0, GRAVITY_Y)?;
    // t = sqrt(2 * drop / |g|), drop = DROP_Y - rest_y = 3.
    let drop = DROP_Y - rest_y();
    let fall_time = (2.0 * drop / GRAVITY_Y.abs()).sqrt();
    let fall_steps = (fall_time / DT).ceil() as u32;
    steps(&mut world, fall_steps + SETTLE_STEPS)?;
    let y = centre_y(&world)?;
    let vy = velocity_y(&world)?;
    let expected = rest_y();
    let delta = (y - expected).abs();
    assert_eq!(
        delta.clamp(0.0, REST_TOL),
        delta,
        "centre y {y} expected {expected}"
    );
    let speed = vy.abs();
    assert_eq!(speed.clamp(0.0, REST_SPEED), speed, "vertical speed {vy}");
    Ok(())
}

#[test]
fn a_solid_platform_blocks_a_body_moving_up() -> Result<(), Physics2DError> {
    let mut world = scene(false, false, LAUNCH_Y, UP_VY, 0.0)?;
    steps(&mut world, UP_STEPS)?;
    let y = centre_y(&world)?;
    // Contact centre is platform_bottom - BODY_HH = -1, still below the underside.
    assert_eq!(
        y.total_cmp(&platform_bottom()),
        std::cmp::Ordering::Less,
        "centre y {y}"
    );
    Ok(())
}

/// Records `case` when `actual` is not within `REST_TOL` of `expected`. A NaN is recorded.
fn check(wrong: &mut Vec<String>, case: &str, actual: f32, expected: f32) {
    if (actual - expected).abs().total_cmp(&REST_TOL) == std::cmp::Ordering::Greater {
        wrong.push(format!("{case}: {actual} expected {expected}"));
    }
}

fn centre(world: &PhysicsWorld) -> Result<(f32, f32), Physics2DError> {
    let (x, y, _angle) = world
        .get_position(BODY_SLOT)
        .ok_or(Physics2DError::BodyNotFound { slot: BODY_SLOT })?;
    Ok((x, y))
}

/// Body turns of A1 and A2, with the height at which the turned box rests.
/// At 45 degrees that is `PLATFORM_HH + (BODY_HW + BODY_HH) * cos(45)`.
const TURNS: [(&str, f32, f32); 3] = [
    ("body turned 90", FRAC_PI_2, 0.9),
    ("body turned 180", PI, 1.0),
    ("body turned 45", FRAC_PI_4, 1.136),
];

#[test]
fn a_turned_body_rests_on_a_one_way_platform() -> Result<(), Physics2DError> {
    let mut wrong = Vec::new();
    for (name, turn, rest) in TURNS {
        for body_first in [false, true] {
            let mut world = build(Setup {
                body_first,
                turn,
                from: (0.0, DROP_Y),
                gravity: (0.0, GRAVITY_Y),
                ..LEVEL
            })?;
            steps(&mut world, 120)?;
            let case = format!("{name}, body first {body_first}");
            check(&mut wrong, &case, centre_y(&world)?, rest);
        }
    }
    assert_eq!(wrong, Vec::<String>::new());
    Ok(())
}

#[test]
fn a_turned_body_passes_from_below() -> Result<(), Physics2DError> {
    let mut wrong = Vec::new();
    for (name, turn, _rest) in TURNS {
        for body_first in [false, true] {
            let mut world = build(Setup {
                body_first,
                turn,
                from: (0.0, LAUNCH_Y),
                velocity: (0.0, UP_VY),
                ..LEVEL
            })?;
            steps(&mut world, UP_STEPS)?;
            let case = format!("{name}, body first {body_first}");
            check(&mut wrong, &case, centre_y(&world)?, free_flight_y());
        }
    }
    assert_eq!(wrong, Vec::<String>::new());
    Ok(())
}

/// One throw or drop against a turned platform: where it starts and where it ends.
struct Throw {
    name: &'static str,
    setup: Setup,
    steps: u32,
    /// Centre on the axis of the motion: x when `along_x`, else y.
    along_x: bool,
    end: f32,
}

fn run(throws: &[Throw]) -> Result<Vec<String>, Physics2DError> {
    let mut wrong = Vec::new();
    for throw in throws {
        for body_first in [false, true] {
            let mut world = build(Setup {
                body_first,
                ..throw.setup
            })?;
            steps(&mut world, throw.steps)?;
            let (x, y) = centre(&world)?;
            let case = format!("{}, body first {body_first}", throw.name);
            let actual = if throw.along_x { x } else { y };
            check(&mut wrong, &case, actual, throw.end);
        }
    }
    Ok(wrong)
}

/// A platform turned 90 holds on its -X side, one turned 180 on its -Y side.
fn turned_platform_throws(turn: f32, side_rest: f32, under_rest: f32) -> [Throw; 4] {
    let quarter = Setup {
        turn,
        platform_turn: FRAC_PI_2,
        ..LEVEL
    };
    let half = Setup {
        turn,
        platform_turn: PI,
        ..LEVEL
    };
    [
        Throw {
            name: "platform 90, falls onto its held side",
            setup: Setup {
                gravity: (-GRAVITY_Y, 0.0),
                from: (-DROP_Y, 0.0),
                ..quarter
            },
            steps: 120,
            along_x: true,
            end: side_rest,
        },
        Throw {
            name: "platform 90, passes from its other side",
            setup: Setup {
                from: (2.0, 0.0),
                velocity: (-UP_VY, 0.0),
                ..quarter
            },
            steps: UP_STEPS,
            along_x: true,
            end: -2.0,
        },
        Throw {
            name: "platform 180, stops on its held side",
            setup: Setup {
                from: (0.0, -DROP_Y),
                velocity: (0.0, UP_VY),
                ..half
            },
            steps: 120,
            along_x: false,
            end: under_rest,
        },
        Throw {
            name: "platform 180, passes from its other side",
            setup: Setup {
                from: (0.0, 2.0),
                velocity: (0.0, -UP_VY),
                ..half
            },
            steps: UP_STEPS,
            along_x: false,
            end: -2.0,
        },
    ]
}

#[test]
fn a_turned_platform_holds_on_its_own_upper_side() -> Result<(), Physics2DError> {
    let mut wrong = Vec::new();
    for (name, turn, side_rest, under_rest) in [
        ("body level", 0.0, -0.9, -1.0),
        ("body turned 90", FRAC_PI_2, -1.0, -0.9),
    ] {
        let failed = run(&turned_platform_throws(turn, side_rest, under_rest))?;
        wrong.extend(failed.iter().map(|case| format!("{name}, {case}")));
    }
    assert_eq!(wrong, Vec::<String>::new());
    Ok(())
}

#[test]
fn a_body_that_turns_while_it_rests_is_still_held() -> Result<(), Physics2DError> {
    let mut wrong = Vec::new();
    for (name, impulse) in [("impulse", 1.0), ("no impulse", 0.0)] {
        for body_first in [false, true] {
            let mut world = build(Setup {
                body_first,
                shape: Shape::Ball,
                platform_hw: 3.0,
                from: (-1.5, 0.9),
                gravity: (0.0, GRAVITY_Y),
                friction: 1.0,
                locked: false,
                ..LEVEL
            })?;
            let case = format!("{name}, body first {body_first}");
            steps(&mut world, 30)?;
            if !world.set_linear_velocity(BODY_SLOT, 1.0, 0.0) {
                return Err(Physics2DError::BodyNotFound { slot: BODY_SLOT });
            }
            steps(&mut world, 60)?;
            let (_x, _y, angle) = world
                .get_position(BODY_SLOT)
                .ok_or(Physics2DError::BodyNotFound { slot: BODY_SLOT })?;
            if angle.abs() <= FRAC_PI_4 {
                wrong.push(format!("{case}: turned only {angle} rad"));
            }
            if !world.apply_impulse(BODY_SLOT, 0.0, impulse) {
                return Err(Physics2DError::BodyNotFound { slot: BODY_SLOT });
            }
            steps(&mut world, 60)?;
            check(&mut wrong, &case, centre_y(&world)?, 0.9);
        }
    }
    assert_eq!(wrong, Vec::<String>::new());
    Ok(())
}

#[test]
fn the_held_side_faces_against_the_sign_of_gravity_y() -> Result<(), Physics2DError> {
    let down = Setup {
        gravity: (0.0, -GRAVITY_Y),
        ..LEVEL
    };
    let throws = [
        Throw {
            name: "gravity +Y, falls onto the platform",
            setup: Setup {
                from: (0.0, -DROP_Y),
                ..down
            },
            steps: 180,
            along_x: false,
            end: -1.0,
        },
        Throw {
            name: "gravity +Y, thrown from the ground side",
            setup: Setup {
                from: (0.0, 2.0),
                velocity: (0.0, -12.0),
                ..down
            },
            steps: 400,
            along_x: false,
            end: -1.0,
        },
        Throw {
            name: "gravity +Y, platform turned 180",
            setup: Setup {
                from: (0.0, 2.0),
                velocity: (0.0, -UP_VY),
                platform_turn: PI,
                gravity_scale: 0.0,
                ..down
            },
            steps: SETTLE_STEPS,
            along_x: false,
            end: 1.0,
        },
        Throw {
            name: "gravity 0, stops on the +Y side",
            setup: Setup {
                from: (0.0, DROP_Y),
                velocity: (0.0, -UP_VY),
                ..LEVEL
            },
            steps: 120,
            along_x: false,
            end: 1.0,
        },
        Throw {
            name: "gravity 0, passes from the -Y side",
            setup: Setup {
                from: (0.0, LAUNCH_Y),
                velocity: (0.0, UP_VY),
                ..LEVEL
            },
            steps: UP_STEPS,
            along_x: false,
            end: 2.0,
        },
        Throw {
            name: "gravity -Y, gravity scale -1 still passes from below",
            setup: Setup {
                from: (0.0, LAUNCH_Y),
                gravity: (0.0, GRAVITY_Y),
                gravity_scale: -1.0,
                ..LEVEL
            },
            steps: SETTLE_STEPS,
            along_x: false,
            end: 2.925,
        },
    ];
    assert_eq!(run(&throws)?, Vec::<String>::new());
    Ok(())
}
