//! What a 3D character of each shape does on big boxes, on a real world with real steps.

use super::character_cast::NearCasts;
use super::*;
use rapier3d::parry::query::{
    DefaultQueryDispatcher, NonlinearRigidMotion, QueryDispatcher, ShapeCastHit, Unsupported,
};

type Checked<T = ()> = Result<T, Physics3DError>;

const DT: f32 = 1.0 / 60.0;
/// Centre height of a resting box of half height 1: its skin is 0.02.
const BOX_REST: f32 = 1.02;
/// Centre height of a resting capsule of radius 0.3 and half height 0.5.
const CAPSULE_REST: f32 = 0.82;
/// Step height and snap distance: each alone, both, and neither.
const NEITHER: (f32, f32) = (0.0, 0.0);
const NO_SNAP: (f32, f32) = (0.35, 0.0);
const NO_STEP: (f32, f32) = (0.0, 0.2);
const BOTH: (f32, f32) = (0.35, 0.2);

fn box_hero() -> ColliderBuilder {
    ColliderBuilder::cuboid(0.4, 1.0, 0.4)
}

/// The same box hero as two boxes of one shape.
fn stacked_hero() -> ColliderBuilder {
    let part = |y: f32| {
        let at = Pose::from_translation(Vector::Y * y);
        (at, SharedShape::cuboid(0.4, 0.5, 0.4))
    };
    ColliderBuilder::compound(vec![part(-0.5), part(0.5)])
}

/// A box of the size of the capsule: it rests at `CAPSULE_REST`.
fn slim_hero() -> ColliderBuilder {
    ColliderBuilder::cuboid(0.3, 0.8, 0.3)
}

/// A static floor of half size `half`, its top at `y = 0`.
fn floor(half: f32) -> ColliderBuilder {
    ColliderBuilder::cuboid(half, 0.5, half).translation(Vector::Y * -0.5)
}

/// A world with the collider `ground` and a hero of entity 0 at `(0, y)`, after one step.
fn scene(
    ground: ColliderBuilder,
    y: f32,
    (step, snap): (f32, f32),
    shape: ColliderBuilder,
) -> Checked<PhysicsWorld3D> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.collider_set.insert(ground);
    kinematic(&mut world, 0, Vector::Y * y, shape);
    world.add_character_controller(0, step, 46.0, 0.02, snap, true, true)?;
    world.step(DT)?;
    Ok(world)
}

/// A kinematic body of `entity` at `at`, with the collider `shape`.
fn kinematic(world: &mut PhysicsWorld3D, entity: u32, at: Vector, shape: ColliderBuilder) {
    // Kind 2: a kinematic body.
    let added = world.add_body(entity, at.x, at.y, at.z, 2, 1.0, 0.0, 0.0);
    assert_eq!(u8::from(added), 1);
    attach(world, entity, shape);
}

fn attach(world: &mut PhysicsWorld3D, entity: u32, shape: ColliderBuilder) {
    let handle = world.entity_handles[&entity];
    world
        .collider_set
        .insert_with_parent(shape, handle, &mut world.rigid_body_set);
}

fn pos(world: &PhysicsWorld3D, entity: u32) -> Vector {
    world.rigid_body_set[world.entity_handles[&entity]].translation()
}

/// The entity of the ground under the hero, when the last move found one.
fn ground_of_hero(world: &PhysicsWorld3D) -> Option<u32> {
    (world.cc_state[0] == 1.0).then(|| world.cc_state[4].to_bits())
}

/// Moves the hero at `(vx, vy, 0)` and steps the world 180 times, then says where it is.
fn travel(world: &mut PhysicsWorld3D, vx: f32, vy: f32) -> Checked<Vector> {
    for _ in 0..180 {
        world.character_controller_move(0, vx, vy, 0.0, DT)?;
        world.step(DT)?;
    }
    Ok(pos(world, 0))
}

/// The hero falls on `ground` from `y = 3` and rests at `rest`, within `tolerance`.
#[track_caller]
fn rests(
    ground: ColliderBuilder,
    options: (f32, f32),
    shape: ColliderBuilder,
    rest: f32,
    tolerance: f32,
) -> Checked {
    falls(ground, options, shape, (3.0, -3.0), rest, tolerance)
}

/// The hero falls on `ground` from `y` at `vy` and rests at `rest`, within `tolerance`.
#[track_caller]
fn falls(
    ground: ColliderBuilder,
    options: (f32, f32),
    shape: ColliderBuilder,
    (y, vy): (f32, f32),
    rest: f32,
    tolerance: f32,
) -> Checked {
    let half = ground.shape.as_cuboid().map(|floor| floor.half_extents.x);
    let mut world = scene(ground, y, options, shape)?;
    let at = travel(&mut world, 0.0, vy)?;
    let off = (at.y - rest).abs();
    let held = u8::from(off <= tolerance);
    assert_eq!(
        held, 1,
        "floor {half:?}, rest {rest}, options {options:?}, from {y} at {vy}: {at}"
    );
    Ok(())
}

/// Half sizes of floor, in metres.
const SIZES: [f32; 19] = [
    1.0, 2.0, 3.5, 3.75, 3.85, 3.99, 4.0, 4.1, 4.99, 5.0, 8.0, 9.0, 9.9, 10.0, 10.1, 20.0, 50.0,
    200.0, 500.0,
];

/// `shape` rests at `rest` on a floor of each of `SIZES`, at each step and snap setting. Each of
/// `drops`, a floor half size, a height and a `vy`, is a fall that sank into a box parry cast
/// whole.
#[track_caller]
fn rests_on_every_floor(shape: ColliderBuilder, rest: f32, drops: &[(f32, f32, f32)]) -> Checked {
    for options in [NEITHER, NO_SNAP, NO_STEP, BOTH] {
        for &(half, y, vy) in drops {
            falls(floor(half), options, shape.clone(), (y, vy), rest, 0.02)?;
        }
        for half in SIZES {
            rests(floor(half), options, shape.clone(), rest, 0.02)?;
        }
    }
    Ok(())
}

#[test]
fn a_box_rests_on_a_box_floor_of_any_size() -> Checked {
    let drops = [(4.99, 1.32, -9.81), (5.0, 1.72, -9.81)];
    rests_on_every_floor(box_hero(), BOX_REST, &drops)?;
    let tall = ColliderBuilder::cuboid(0.3, 0.9, 0.3);
    rests_on_every_floor(tall, 0.92, &[(4.0, 1.668, -9.81)])?;
    for [x, y, z] in [[0.4, 0.5, 0.4], [0.3, 0.5, 0.3], [0.5, 1.0, 0.5]] {
        rests_on_every_floor(ColliderBuilder::cuboid(x, y, z), y + 0.02, &[])?;
    }
    Ok(())
}

#[test]
fn a_compound_box_hero_rests_on_a_box_floor_of_any_size() -> Checked {
    let drops = [
        (8.0, 1.32, -9.81),
        (9.0, 1.72, -9.81),
        (9.9, 1.07, -3.0),
        (10.0, 1.22, -9.81),
    ];
    rests_on_every_floor(stacked_hero(), BOX_REST, &drops)
}

/// Where a walk starts and how it goes: how far back, the rate, the speed and `vy`.
type Walk = (f32, f32, f32, f32);

/// Two seconds toward `dir` at a step 0.3 m high and of half size `step`, its face 1 m ahead, on
/// a lift of half size `lift`. The hero ends on the step.
#[track_caller]
fn climbs(
    shape: ColliderBuilder,
    lift: f32,
    step: f32,
    dir: f32,
    (from, hz, walk, vy): Walk,
) -> Checked {
    let dt = 1.0 / hz;
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let base = ColliderBuilder::cuboid(lift, 0.25, lift);
    kinematic(&mut world, 5, Vector::ZERO, base);
    let ahead = Vector::new((step + 1.0) * dir, 0.4, 0.0);
    let step_shape = ColliderBuilder::cuboid(step, 0.15, 2.0).translation(ahead);
    attach(&mut world, 5, step_shape);
    let start = Vector::new(-dir * from, 0.25 + CAPSULE_REST, 0.0);
    kinematic(&mut world, 0, start, shape);
    world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true)?;
    for _ in 0..(2.0 * hz) as usize {
        world.step(dt)?;
        world.character_controller_move(0, walk * dir, vy, 0.0, dt)?;
    }
    let at = pos(&world, 0);
    let up = at.x * dir > 1.5 && (at.y - 0.55 - CAPSULE_REST).abs() < 0.03;
    let held = u8::from(up && ground_of_hero(&world) == Some(5));
    assert_eq!(
        held, 1,
        "lift {lift}, step {step}, {dir}, from {from}, {hz} Hz, walk {walk}, vy {vy}: {at}"
    );
    Ok(())
}

#[test]
fn a_box_hero_climbs_a_step_on_a_small_lift() -> Checked {
    for dir in [1.0, -1.0] {
        for from in [0.0, 0.013, 0.03, 0.05, 0.07, 0.09] {
            for (hz, walk, vy) in [(30.0, 2.0, 0.0), (60.0, 3.0, -3.0)] {
                climbs(slim_hero(), 2.0, 4.0, dir, (from, hz, walk, vy))?;
            }
        }
    }
    Ok(())
}

/// Each step on each lift, both ways, then each of `missed`: a walk that stopped at the step, as
/// a lift, a step, a way and a `Walk`.
#[track_caller]
fn climbs_every_step(shape: ColliderBuilder, missed: &[(f32, f32, f32, Walk)]) -> Checked {
    for &(lift, step, dir, walk) in missed {
        climbs(shape.clone(), lift, step, dir, walk)?;
    }
    for step in [3.0, 4.0, 4.1, 5.0, 6.0, 8.0, 9.9, 20.0] {
        for lift in [2.0, 3.0, 5.0, 8.0, 50.0] {
            for dir in [1.0, -1.0] {
                climbs(shape.clone(), lift, step, dir, (0.0, 60.0, 3.0, -3.0))?;
            }
        }
    }
    Ok(())
}

#[test]
fn a_box_hero_climbs_every_step_on_every_lift() -> Checked {
    let missed = [
        (2.0, 20.0, -1.0, (0.0, 60.0, 3.0, -3.0)),
        (50.0, 4.0, 1.0, (0.194, 60.0, 3.0, -3.0)),
    ];
    climbs_every_step(slim_hero(), &missed)
}

#[test]
fn a_compound_hero_climbs_every_step_on_every_lift() -> Checked {
    let part = || SharedShape::cuboid(0.3, 0.4, 0.3);
    let at = |y: f32| Pose::from_translation(Vector::Y * y);
    let two = ColliderBuilder::compound(vec![(at(0.4), part()), (at(-0.4), part())]);
    let missed = [
        (3.0, 3.0, 1.0, (0.0485, 60.0, 2.0, 0.0)),
        (50.0, 9.9, 1.0, (0.1261, 60.0, 3.0, -3.0)),
        // Missed when the compound is cast whole.
        (2.0, 4.0, -1.0, (0.1164, 60.0, 2.0, 0.0)),
    ];
    climbs_every_step(two, &missed)
}

#[test]
fn a_box_hero_rides_a_moving_floor() -> Checked {
    for half in [4.1, 50.0] {
        for velocity in [Vector::X * 2.0, Vector::Y * 2.0, Vector::Y * -2.0] {
            for vy in [0.0, -3.0] {
                let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
                let ride = ColliderBuilder::cuboid(half, 0.5, half);
                kinematic(&mut world, 5, Vector::Y * -0.5, ride);
                kinematic(&mut world, 0, Vector::Y * CAPSULE_REST, slim_hero());
                world.add_character_controller(0, 0.35, 46.0, 0.02, 0.2, true, true)?;
                world.step(DT)?;
                // Three frames to get going, then one second.
                let mut from = pos(&world, 0);
                let mut grounded = 0;
                for frame in 0..63 {
                    if frame == 3 {
                        (from, grounded) = (pos(&world, 0), 0);
                    }
                    let handle = world.entity_handles[&5];
                    let next = pos(&world, 5) + velocity * DT;
                    world.rigid_body_set[handle].set_next_kinematic_translation(next);
                    world.character_controller_move(0, 0.0, vy, 0.0, DT)?;
                    grounded += usize::from(ground_of_hero(&world) == Some(5));
                    world.step(DT)?;
                }
                let moved = pos(&world, 0) - from;
                let carried = (moved - velocity).abs().max_element() < 0.01;
                // The top of the floor is 0.5 over its body.
                let gap = pos(&world, 0).y - pos(&world, 5).y - 0.5 - CAPSULE_REST;
                let held = u8::from(carried && grounded == 60 && gap.abs() < 0.02);
                assert_eq!(
                    held, 1,
                    "{half}, {velocity}, {vy}: {moved}, {grounded}, {gap}"
                );
            }
        }
    }
    Ok(())
}

#[test]
fn a_box_rests_on_a_floor_with_no_step_and_no_snap() -> Checked {
    rests(floor(50.0), NEITHER, box_hero(), BOX_REST, 0.02)
}

#[test]
fn a_box_rests_on_a_floor_with_no_snap() -> Checked {
    rests(floor(50.0), NO_SNAP, box_hero(), BOX_REST, 0.02)
}

#[test]
fn a_box_rests_on_a_floor_with_no_step() -> Checked {
    rests(floor(50.0), NO_STEP, box_hero(), BOX_REST, 0.02)
}

#[test]
fn a_box_rests_on_a_floor_with_step_and_snap() -> Checked {
    rests(floor(50.0), BOTH, box_hero(), BOX_REST, 0.02)
}

#[test]
fn a_capsule_rests_on_a_big_floor() -> Checked {
    for options in [NEITHER, NO_SNAP, NO_STEP, BOTH] {
        let capsule = ColliderBuilder::capsule_y(0.5, 0.3);
        rests(floor(500.0), options, capsule, CAPSULE_REST, 0.02)?;
    }
    Ok(())
}

#[test]
fn a_box_rests_on_both_sides_of_the_cut() -> Checked {
    for half in [1.0, 1.01, 9.9, 10.0, 10.1, 50.0] {
        rests(floor(half), NEITHER, box_hero(), BOX_REST, 0.02)?;
    }
    Ok(())
}

#[test]
fn a_box_rests_on_a_turned_floor() -> Checked {
    let turned = floor(50.0).rotation(Vector::Y * 0.3);
    rests(turned, NEITHER, box_hero(), BOX_REST, 0.02)
}

#[test]
fn a_box_stops_at_the_skin_of_a_big_wall() -> Checked {
    let wall = ColliderBuilder::cuboid(50.0, 50.0, 50.0).translation(Vector::X * 55.0);
    let mut world = scene(wall, 0.0, NEITHER, box_hero())?;
    let at = travel(&mut world, 2.0, 0.0)?;
    // The face of the wall is at 5: less the half width of the box and its skin.
    let held = u8::from((at.x - 4.58).abs() <= 0.002);
    assert_eq!(held, 1, "{at}");
    Ok(())
}

#[test]
fn a_hero_of_boxes_in_one_shape_rests_on_a_big_floor() -> Checked {
    rests(floor(100.0), NEITHER, stacked_hero(), BOX_REST, 0.002)
}

/// `NearCasts` asked for the cast of `g2`, at `(x, y, z)` from the centre of `g1`, 100 m down.
fn cast(
    g1: &dyn Shape,
    g2: &dyn Shape,
    [x, y, z]: [f32; 3],
    max: f32,
) -> Result<Option<ShapeCastHit>, Unsupported> {
    let at = Pose::from_translation(Vector::new(x, y, z));
    let options = ShapeCastOptions {
        target_distance: 0.02,
        stop_at_penetration: false,
        max_time_of_impact: max,
        compute_impact_geometry_on_penetration: true,
    };
    NearCasts.cast_shapes(&at, -Vector::Y, g1, g2, options)
}

#[test]
fn only_a_big_box_of_the_world_is_cut() {
    let slab = |half: f32| SharedShape::cuboid(half, 0.5, half);
    let hero = SharedShape::cuboid(0.4, 1.0, 0.4);
    let ball = SharedShape::ball(0.4);
    let capsule = SharedShape::capsule_y(0.5, 0.3);
    let compound = |part: &SharedShape| SharedShape::compound(vec![(Pose::IDENTITY, part.clone())]);
    let above = [0.0, 2.0, 0.0];
    // What `NearCasts` says of a pair: a hit, a miss, or nothing.
    let says = |g1: &SharedShape, g2: &SharedShape, at: [f32; 3]| {
        cast(g1.as_ref(), g2.as_ref(), at, 100.0).map(|hit| u8::from(hit.is_some()))
    };
    let (hit, miss, left) = (Ok(1), Ok(0), Err(Unsupported));

    assert_eq!(says(&slab(10.1), &hero, above), hit);
    assert_eq!(says(&slab(10.0), &hero, above), hit);
    assert_eq!(says(&slab(50.0), &compound(&hero), above), hit);
    assert_eq!(says(&slab(50.0), &compound(&ball), above), left);
    assert_eq!(says(&slab(50.0), &ball, above), left);
    assert_eq!(says(&slab(50.0), &capsule, above), left);
    assert_eq!(
        says(&ball, &hero, above),
        left,
        "the box of the world is `g1`"
    );
    assert_eq!(says(&compound(&slab(50.0)), &hero, above), left);
    // Past the edge, the cast cannot reach the box: a miss, not the whole box for parry.
    assert_eq!(says(&slab(50.0), &hero, [200.0, 2.0, 0.0]), miss);

    let (big, hero, at) = (slab(50.0), hero.as_ref(), Pose::IDENTITY);
    let big = big.as_ref();
    let still = NonlinearRigidMotion::constant_position(at);
    let others = [
        NearCasts.intersection_test(&at, big, hero).is_err(),
        NearCasts.distance(&at, big, hero).is_err(),
        NearCasts.contact(&at, big, hero, 0.1).is_err(),
        NearCasts.closest_points(&at, big, hero, 0.1).is_err(),
        NearCasts
            .cast_shapes_nonlinear(&still, big, &still, hero, 0.0, 1.0, false)
            .is_err(),
    ];
    assert_eq!(others, [true; 5], "only `cast_shapes` answers");
}

/// The cast a character makes: `NearCasts`, then parry.
fn chained(
    g1: &dyn Shape,
    g2: &dyn Shape,
    at: Vector,
    velocity: Vector,
    max: f32,
) -> Result<Option<ShapeCastHit>, Unsupported> {
    let options = ShapeCastOptions {
        target_distance: 0.02,
        stop_at_penetration: false,
        max_time_of_impact: max,
        compute_impact_geometry_on_penetration: true,
    };
    let at = Pose::from_translation(at);
    let casts = NearCasts.chain(DefaultQueryDispatcher);
    casts.cast_shapes(&at, velocity, g1, g2, options)
}

#[test]
fn every_box_over_one_metre_is_cut() -> Result<(), Unsupported> {
    let hero = Cuboid::new(Vector::new(0.4, 1.0, 0.4));
    // How many of 50 falls onto a floor of half size `half` end at other bits than parry's on
    // the whole box.
    let differs = |half: f32| -> Result<usize, Unsupported> {
        let slab = Cuboid::new(Vector::new(half, 0.5, half));
        let mut count = 0;
        for i in 0..50 {
            let at = Vector::new(0.0013 * i as f32, 1.7 + 0.0071 * i as f32, 0.0);
            let near = chained(&slab, &hero, at, -Vector::Y, 1.0)?;
            let options = ShapeCastOptions {
                target_distance: 0.02,
                stop_at_penetration: false,
                max_time_of_impact: 1.0,
                compute_impact_geometry_on_penetration: true,
            };
            let at = Pose::from_translation(at);
            let whole =
                DefaultQueryDispatcher.cast_shapes(&at, -Vector::Y, &slab, &hero, options)?;
            let bits = |hit: Option<ShapeCastHit>| hit.map(|hit| hit.time_of_impact.to_bits());
            count += usize::from(bits(near) != bits(whole));
        }
        Ok(count)
    };
    assert_eq!(differs(1.0)?, 0, "1 m is not over 1 m");
    let over = differs(1.01)?;
    assert_eq!(u8::from(over > 0), 1, "no other bits at 1.01 m");

    let slab = Cuboid::new(Vector::new(1.01, 0.5, 1.01));
    let ball = SharedShape::ball(0.4);
    let capsule = SharedShape::capsule_y(0.5, 0.3);
    let compound = |part: &SharedShape| SharedShape::compound(vec![(Pose::IDENTITY, part.clone())]);
    for other in [&ball, &capsule, &compound(&ball), &compound(&capsule)] {
        let found = cast(&slab, other.as_ref(), [0.0, 2.0, 0.0], 100.0);
        assert_eq!(found.map(|_| ()), Err(Unsupported));
    }
    Ok(())
}

#[test]
fn a_normal_along_an_axis_is_exact() -> Result<(), Unsupported> {
    let slab = Cuboid::new(Vector::new(2.0, 0.25, 2.0));
    let hero = Cuboid::new(Vector::new(0.3, 0.8, 0.3));
    let normal = |at: Vector| -> Result<Option<Vector>, Unsupported> {
        let found = chained(&slab, &hero, at, -Vector::Y, 0.2)?;
        Ok(found.map(|hit| hit.normal1))
    };
    // Parry's own answer here is (7e-6, 0.99999994, -2e-6).
    let on_top = normal(Vector::new(-0.050000004, 1.07, 0.0))?;
    assert_eq!(on_top, Some(Vector::Y));

    // The edge of a small floor, against a face of a hero that leans: the normal is that face's.
    let small = Cuboid::new(Vector::new(0.5, 0.25, 0.5));
    let leaning = |lean: f32, side: f32| -> Result<Option<Vector>, Unsupported> {
        let options = ShapeCastOptions {
            target_distance: 0.02,
            stop_at_penetration: false,
            max_time_of_impact: 0.2,
            compute_impact_geometry_on_penetration: true,
        };
        let turn = Rotation::from_rotation_z(-side * lean);
        let at = Pose::from_parts(Vector::new(0.5, 1.15 * side, 0.0), turn);
        let casts = NearCasts.chain(DefaultQueryDispatcher);
        let found = casts.cast_shapes(&at, -Vector::Y * side, &small, &hero, options)?;
        Ok(found.map(|hit| hit.normal1))
    };
    // Within 0.001 of the axis, on it, up or down.
    assert_eq!(leaning(0.0005, 1.0)?, Some(Vector::Y));
    assert_eq!(leaning(0.0005, -1.0)?, Some(-Vector::Y));
    // Further than that, left as it is.
    let kept = leaning(0.002, 1.0)?.is_some_and(|normal| (normal.x - 0.002).abs() < 0.0001);
    assert_eq!(u8::from(kept), 1, "{:?}", leaning(0.002, 1.0)?);
    Ok(())
}

#[test]
fn a_false_hit_along_a_face_is_dropped() -> Result<(), Unsupported> {
    // A step, and a hero beside its face at +x, moving up as Rapier does to climb.
    let step = Cuboid::new(Vector::new(20.0, 0.15, 2.0));
    let hero = Cuboid::new(Vector::new(0.3, 0.8, 0.3));
    let found = |gap: f32, velocity: Vector, max: f32| -> Result<bool, Unsupported> {
        let at = Vector::new(20.3 + gap, 0.67009985, 0.0);
        Ok(chained(&step, &hero, at, velocity, max)?.is_some())
    };
    let hits = |gap: f32, velocity: Vector| found(gap, velocity, 0.37);
    // The skin of the cast is 0.02.
    assert_eq!(u8::from(hits(0.02, Vector::Y)?), 0, "along the face");
    assert_eq!(
        u8::from(hits(0.0199, Vector::Y)?),
        0,
        "0.1 mm into the skin"
    );
    assert_eq!(
        u8::from(hits(0.0196, Vector::Y)?),
        1,
        "0.4 mm into the skin"
    );
    assert_eq!(
        u8::from(hits(0.02, Vector::new(-0.04, 1.0, 0.0))?),
        1,
        "a little toward"
    );
    assert_eq!(u8::from(hits(0.02, -Vector::X)?), 1, "toward");
    // A move too short to reach the face: only one nearly along it is asked about.
    let short = |toward: f32| found(0.02, Vector::new(-toward, 1.0, 0.0), 0.002);
    assert_eq!(u8::from(short(0.04)?), 0, "4 cm toward per metre");
    assert_eq!(u8::from(short(0.06)?), 1, "6 cm toward per metre");
    Ok(())
}

#[test]
fn a_hit_on_a_part_is_given_in_the_frame_of_the_compound() -> Result<(), Unsupported> {
    let slab = Cuboid::new(Vector::new(50.0, 0.5, 50.0));
    let part = SharedShape::cuboid(0.5, 0.2, 0.2);
    // The second part is the lower one. It stands on end: its own +x is the up of the compound.
    let turned = Rotation::from_rotation_z(std::f32::consts::FRAC_PI_2);
    let low = Pose::from_parts(Vector::new(1.0, -1.0, 0.0), turned);
    let high = Pose::from_translation(Vector::Y);
    let hero = SharedShape::compound(vec![(high, part.clone()), (low, part)]);
    let at = Vector::new(0.0, 3.0, 0.0);
    let found = chained(&slab, hero.as_ref(), at, -Vector::Y, 5.0)?;
    let seen = found.map(|hit| (hit.time_of_impact, hit.witness2, hit.normal2));
    // The low part ends 1.5 under the compound, the floor tops at 0.5.
    let right = seen.is_some_and(|(toi, touch, normal)| {
        let under = (touch.y + 1.5).abs() < 0.001 && (touch.x - 1.0).abs() < 0.21;
        (toi - 0.98).abs() < 0.001 && under && normal.y < -0.99
    });
    assert_eq!(u8::from(right), 1, "{seen:?}");
    Ok(())
}

#[test]
fn a_hit_is_given_in_the_frame_of_the_whole_box() -> Result<(), Unsupported> {
    let slab = Cuboid::new(Vector::new(50.0, 0.5, 50.0));
    let hero = Cuboid::new(Vector::new(0.4, 1.0, 0.4));
    // A cast with no end.
    let found = cast(&slab, &hero, [30.0, 3.0, -20.0], f32::MAX)?;
    let seen = found.map(|hit| (hit.time_of_impact, hit.witness1));
    // The top of the slab is 0.5 over its centre, the bottom of the hero 2 over it.
    let right = seen.is_some_and(|(toi, touch)| {
        let under = (touch.x - 30.0).abs() < 0.41 && (touch.z + 20.0).abs() < 0.41;
        (toi - 1.48).abs() < 0.001 && under && (touch.y - 0.5).abs() < 0.001
    });
    assert_eq!(u8::from(right), 1, "{seen:?}");
    Ok(())
}

#[test]
fn a_box_that_starts_deep_in_a_thick_floor_does_not_fall() -> Checked {
    // Spawned or teleported under the top of a floor 100 m thick, then walked and pushed down.
    for half in [10.1, 50.0] {
        for ([x, h], y) in [([0.25, 0.9], -0.3), ([0.4, 1.0], -1.0)] {
            let thick = ColliderBuilder::cuboid(half, 50.0, half).translation(Vector::Y * -50.0);
            let shape = ColliderBuilder::cuboid(x, h, x);
            let mut world = scene(thick, y, BOTH, shape)?;
            let at = travel(&mut world, 2.0, -3.0)?;
            assert_eq!(u8::from(at.y > y - 0.1), 1, "floor {half}, from {y}: {at}");
        }
    }
    Ok(())
}

#[test]
fn a_start_deep_in_a_big_box_goes_to_parry_whole() {
    let cube = Cuboid::new(Vector::splat(50.0));
    let hero = Cuboid::new(Vector::new(0.4, 1.0, 0.4));
    let cut = |at| cast(&cube, &hero, at, 100.0).map(|_| ());
    // Under the top face by 0.49 m, then by 0.51 m: the margin of the cut is 0.5 m.
    assert_eq!(cut([0.0, 50.51, 0.0]), Ok(()));
    assert_eq!(cut([0.0, 50.49, 0.0]), Err(Unsupported));
    // The same behind the face at -x.
    assert_eq!(cut([-49.91, 0.0, 0.0]), Ok(()));
    assert_eq!(cut([-49.89, 0.0, 0.0]), Err(Unsupported));
}

// ─── A collider that sits where the game put it ─────────────────────────────
// `add_capsule_collider` and `add_box_collider` put it there, as a game does.

/// The origin of the body at the feet of the capsule.
const FEET: Vector = Vector::new(0.0, 0.8, 0.0);
/// Far from the body: what is met at the body is not what the collider touches.
const ASIDE: Vector = Vector::new(3.0, -0.8, 2.0);
/// Half size of floor: from 4.5 m, a capsule can sink into a box floor.
const SMALL: f32 = 4.0;

/// A body of `entity` and of `kind` at `at`, with no collider.
fn bare(world: &mut PhysicsWorld3D, entity: u32, kind: u8, at: Vector) {
    let added = world.add_body(entity, at.x, at.y, at.z, kind, 1.0, 0.0, 0.0);
    assert_eq!(u8::from(added), 1);
}

/// A capsule of radius 0.3 and half height 0.5, `at` from the body of `entity`.
fn capsule_at(world: &mut PhysicsWorld3D, entity: u32, id: u32, at: Vector) -> Checked {
    world.add_capsule_collider(
        entity, 0.3, 0.5, at.x, at.y, at.z, false, 0.5, 0.0, 1, 1, id, None,
    )
}

/// A box of half sizes `half`, `at` from the body of `entity`.
fn box_at(
    world: &mut PhysicsWorld3D,
    entity: u32,
    id: u32,
    (half, at): (Vector, Vector),
    sensor: bool,
) -> Checked {
    let Vector { x, y, z } = half;
    world.add_box_collider(
        entity, x, y, z, at.x, at.y, at.z, sensor, 0.5, 0.0, 1, 1, id,
    )
}

/// Gives entity 0 a controller, then one step.
fn controlled(world: &mut PhysicsWorld3D) -> Checked {
    world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true)?;
    world.step(DT)
}

/// A world with a floor and a hero whose capsule sits `offset` from its body, the middle of the
/// capsule at `middle`.
fn posed(middle: Vector, offset: Vector) -> Checked<PhysicsWorld3D> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.collider_set.insert(floor(SMALL));
    bare(&mut world, 0, 2, middle - offset);
    capsule_at(&mut world, 0, 0, offset)?;
    controlled(&mut world)?;
    Ok(world)
}

/// Moves the hero at `velocity` and steps the world, `frames` times.
fn go(world: &mut PhysicsWorld3D, velocity: Vector, frames: usize) -> Checked {
    let Vector { x, y, z } = velocity;
    for _ in 0..frames {
        world.character_controller_move(0, x, y, z, DT)?;
        world.step(DT)?;
    }
    Ok(())
}

#[track_caller]
fn near(seen: Vector, wanted: Vector, tolerance: f32) {
    let held = u8::from((seen - wanted).abs().max_element() <= tolerance);
    assert_eq!(held, 1, "seen {seen}, wanted {wanted}");
}

/// The slot and the own collider id of each body the last move listed.
fn met(world: &PhysicsWorld3D) -> Vec<(u32, u32)> {
    // SAFETY: the list of a live world is a count and 16 entries of 7 words.
    let words = unsafe { std::slice::from_raw_parts(world.character_meets_ptr(), 1 + 16 * 7) };
    let entries = words[1..].as_chunks::<7>().0.iter();
    let listed = entries.take(words[0] as usize);
    listed.map(|entry| (entry[0], entry[2])).collect()
}

#[test]
fn swept_where_it_sits() -> Checked {
    // The origin at the feet: the body rests one skin over the floor.
    let mut world = posed(Vector::Y * 1.5, FEET)?;
    go(&mut world, Vector::Y * -3.0, 60)?;
    near(pos(&world, 0), Vector::Y * 0.02, 0.002);
    // A collider to one side stops where it touches a wall whose face is 3 m away.
    for dir in [1.0, -1.0] {
        for side in [1.0, -1.0] {
            let mut world = posed(Vector::Y * CAPSULE_REST, Vector::new(side, 0.8, 0.0))?;
            let wall = ColliderBuilder::cuboid(0.5, 2.0, 5.0);
            let at = Vector::new(3.5 * dir, 2.0, 0.0);
            world.collider_set.insert(wall.translation(at));
            world.step(DT)?;
            go(&mut world, Vector::new(3.0 * dir, -3.0, 0.0), 90)?;
            // Less the radius and the skin for the middle of the capsule.
            let body = Vector::new(2.68 * dir - side, 0.02, 0.0);
            near(pos(&world, 0), body, 0.005);
        }
    }
    Ok(())
}

#[test]
fn an_off_collider_is_skipped() -> Checked {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.collider_set.insert(floor(SMALL));
    bare(&mut world, 0, 2, Vector::Y * 1.5);
    // The first one: a box round the origin, that the game then turns off.
    let round = (Vector::splat(0.4), Vector::ZERO);
    box_at(&mut world, 0, 1, round, false)?;
    capsule_at(&mut world, 0, 2, FEET)?;
    controlled(&mut world)?;
    go(&mut world, Vector::Y * -3.0, 60)?;
    near(pos(&world, 0), Vector::Y * 0.42, 0.002);
    world.set_collider_enabled(0, 1, false)?;
    go(&mut world, Vector::Y * -3.0, 60)?;
    near(pos(&world, 0), Vector::Y * 0.02, 0.002);
    Ok(())
}

#[test]
fn woken_still_counts() -> Checked {
    let mut world = posed(Vector::Y * CAPSULE_REST, FEET)?;
    go(&mut world, Vector::Y * -3.0, 30)?;
    near(pos(&world, 0), Vector::Y * 0.02, 0.002);
    world.set_body_dormant(0, true);
    world.step(DT)?;
    world.set_body_dormant(0, false);
    // Moved before the step that turns its collider on again.
    let from = pos(&world, 0);
    world.character_controller_move(0, 3.0, -3.0, 0.0, DT)?;
    let grounded = world.cc_state[0];
    world.step(DT)?;
    assert_eq!(grounded, 1.0);
    near(pos(&world, 0) - from, Vector::X * 0.05, 0.002);
    Ok(())
}

#[test]
fn none_solid_no_move() -> Checked {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.collider_set.insert(floor(SMALL));
    bare(&mut world, 0, 2, Vector::Y * 0.02);
    capsule_at(&mut world, 0, 1, FEET)?;
    box_at(&mut world, 0, 2, (Vector::splat(0.4), FEET), true)?;
    world.set_collider_enabled(0, 1, false)?;
    controlled(&mut world)?;
    go(&mut world, Vector::new(3.0, -3.0, 0.0), 10)?;
    near(pos(&world, 0), Vector::Y * 0.02, 1.0e-6);
    assert_eq!(world.cc_state[0], 0.0, "grounded");
    Ok(())
}

#[test]
fn offset_climbs() -> Checked {
    // Feet at the origin, then a collider far to one side.
    for offset in [FEET, Vector::new(3.0, 0.8, 3.0)] {
        for dir in [Vector::X, -Vector::X, Vector::Z, -Vector::Z] {
            let mut world = posed(Vector::Y * CAPSULE_REST, offset)?;
            // A step 0.3 m high, its face 1 m ahead.
            let step = ColliderBuilder::cuboid(2.0, 0.15, 2.0);
            let at = dir * 3.0 + Vector::Y * 0.15;
            world.collider_set.insert(step.translation(at));
            world.step(DT)?;
            go(&mut world, dir * 3.0 + Vector::Y * -3.0, 60)?;
            let middle = pos(&world, 0) + offset;
            let on = (middle.y - 0.3 - CAPSULE_REST).abs() < 0.03;
            let up = u8::from(on && middle.dot(dir) > 2.5);
            assert_eq!(up, 1, "{offset}, {dir}: {middle}");
        }
    }
    Ok(())
}

#[test]
fn offset_climbs_on_a_sinking_lift() -> Checked {
    // A step 0.4 m high on the lift. Between two bursts of the climb, the hero is held at its
    // edge: the snap must leave it there.
    for dir in [1.0, -1.0] {
        for from in [0.0, 0.03, 0.07, 0.09] {
            let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
            let lift = ColliderBuilder::cuboid(2.0, 0.25, 2.0);
            kinematic(&mut world, 9, Vector::ZERO, lift);
            let face = ColliderBuilder::cuboid(4.0, 0.2, 2.0);
            let at = Vector::new(5.0 * dir, 0.45, 0.0);
            attach(&mut world, 9, face.translation(at));
            let rest = Vector::Y * (0.25 + CAPSULE_REST);
            bare(&mut world, 0, 2, rest - Vector::X * (dir * from) - ASIDE);
            capsule_at(&mut world, 0, 0, ASIDE)?;
            world.add_character_controller(0, 0.5, 45.0, 0.02, 0.2, true, true)?;
            world.step(DT)?;
            let mut vy = 0.0;
            for _ in 0..120 {
                let grounded = world.cc_state[0] == 1.0;
                vy = if grounded { 0.0 } else { vy - 20.0 * DT };
                let walk = Vector::new(3.0 * dir, vy, 0.0);
                frame(&mut world, Vector::Y * -3.0, walk)?;
            }
            let over = pos(&world, 0) + ASIDE - pos(&world, 9);
            let on = (over.y - 0.65 - CAPSULE_REST).abs() < 0.03;
            let up = u8::from(on && over.x * dir > 1.5);
            assert_eq!(up, 1, "{dir}, from {from}: {over}");
        }
    }
    Ok(())
}

/// A capsule along x, turned to stand.
fn stood() -> ColliderBuilder {
    ColliderBuilder::capsule_x(0.5, 0.3).rotation(Vector::Z * std::f32::consts::FRAC_PI_2)
}

#[test]
fn turned_swept() -> Checked {
    let wall = ColliderBuilder::cuboid(0.5, 2.0, 5.0).translation(Vector::new(3.5, 2.0, 0.0));
    let mut world = scene(floor(SMALL), 1.5, BOTH, stood())?;
    world.collider_set.insert(wall.clone());
    go(&mut world, Vector::Y * -3.0, 60)?;
    near(pos(&world, 0), Vector::Y * CAPSULE_REST, 0.002);
    go(&mut world, Vector::new(3.0, -3.0, 0.0), 90)?;
    near(pos(&world, 0), Vector::new(2.68, CAPSULE_REST, 0.0), 0.005);

    // A body turned a quarter: its collider 1 m along its own z sits 1 m along x.
    let mut world = posed(Vector::Y * CAPSULE_REST, Vector::Z)?;
    let (sin, cos) = std::f32::consts::FRAC_PI_4.sin_cos();
    let turned = world.set_kinematic_position(0, 0.0, CAPSULE_REST, 0.0, 0.0, sin, 0.0, cos);
    assert_eq!(u8::from(turned), 1);
    world.collider_set.insert(wall);
    world.step(DT)?;
    go(&mut world, Vector::new(3.0, -3.0, 0.0), 90)?;
    near(pos(&world, 0), Vector::new(1.68, CAPSULE_REST, 0.0), 0.005);
    // The body keeps its own turn.
    let kept = world.rigid_body_set[world.entity_handles[&0]].rotation().y;
    assert_eq!(u8::from((kept - sin).abs() < 1.0e-5), 1, "{kept}");
    Ok(())
}

#[test]
fn turned_kerb() -> Checked {
    // Its feet at the origin.
    let hero = stood().translation(FEET);
    for depth in [0.1, 0.2, 0.3] {
        for dir in [Vector::X, -Vector::X, Vector::Z, -Vector::Z] {
            let mut world = scene(floor(SMALL), 0.02, BOTH, hero.clone())?;
            // A kerb 0.25 m high, its face 1.5 m ahead.
            let size = dir.abs() * (depth / 2.0) + (Vector::ONE - dir.abs()) * 2.0;
            let kerb = ColliderBuilder::cuboid(size.x, 0.125, size.z);
            let at = dir * (1.5 + depth / 2.0) + Vector::Y * 0.125;
            world.collider_set.insert(kerb.translation(at));
            world.step(DT)?;
            go(&mut world, dir * 3.0 + Vector::Y * -3.0, 60)?;
            let at = pos(&world, 0);
            let past = u8::from(at.dot(dir) > 2.5 && (at.y - 0.02).abs() < 0.005);
            assert_eq!(past, 1, "depth {depth}, {dir}: {at}");
        }
    }
    Ok(())
}

#[test]
fn first_on_is_self() -> Checked {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // A floor with an entity, so that it is met.
    bare(&mut world, 5, 0, Vector::Y * -0.5);
    let ground = (Vector::new(50.0, 0.5, 50.0), Vector::ZERO);
    box_at(&mut world, 5, 0, ground, false)?;
    bare(&mut world, 0, 2, Vector::Y * 0.02);
    box_at(&mut world, 0, 1, (Vector::splat(0.4), FEET), false)?;
    box_at(&mut world, 0, 2, (Vector::splat(0.4), FEET), true)?;
    capsule_at(&mut world, 0, 7, FEET)?;
    world.set_collider_enabled(0, 1, false)?;
    controlled(&mut world)?;
    world.character_listen(0, true)?;
    world.character_controller_move(0, 0.0, -3.0, 0.0, DT)?;
    assert_eq!(met(&world), [(5, 7)]);
    Ok(())
}

#[test]
fn offset_meets() -> Checked {
    let mut world = posed(Vector::Y * CAPSULE_REST, ASIDE)?;
    // Entity 5 against the collider, entity 6 against the body.
    let (middle, body) = (Vector::Y * CAPSULE_REST, pos(&world, 0));
    for (entity, beside) in [(5, middle), (6, body)] {
        bare(&mut world, entity, 0, beside + Vector::X * 0.52);
        let small = (Vector::splat(0.2), Vector::ZERO);
        box_at(&mut world, entity, 0, small, false)?;
    }
    world.step(DT)?;
    world.character_listen(0, true)?;
    world.character_controller_move(0, 0.0, 0.0, 0.0, DT)?;
    assert_eq!(met(&world), [(5, 0)]);
    Ok(())
}

/// The hero of `ASIDE` after half a second of fall from rest, the middle of its capsule still at
/// `(0, CAPSULE_REST, 0)`.
#[track_caller]
fn aside() -> Checked<PhysicsWorld3D> {
    let mut world = posed(Vector::Y * CAPSULE_REST, ASIDE)?;
    go(&mut world, Vector::Y * -3.0, 30)?;
    near(pos(&world, 0) + ASIDE, Vector::Y * CAPSULE_REST, 0.002);
    Ok(world)
}

/// One frame of a game: the step, the next place of the body of entity 9 at `speed`, then the
/// hero at `velocity`.
fn frame(world: &mut PhysicsWorld3D, speed: Vector, velocity: Vector) -> Checked {
    world.step(DT)?;
    let handle = world.entity_handles[&9];
    let next = world.rigid_body_set[handle].translation() + speed * DT;
    world.rigid_body_set[handle].set_next_kinematic_translation(next);
    let Vector { x, y, z } = velocity;
    world.character_controller_move(0, x, y, z, DT)
}

/// A door of entity 9, its face at `x = 0.9`.
fn door(world: &mut PhysicsWorld3D) {
    let shape = ColliderBuilder::cuboid(0.1, 1.0, 10.0);
    kinematic(world, 9, Vector::new(1.0, 1.0, 0.0), shape);
}

#[test]
fn a_door_pushes() -> Checked {
    let mut world = aside()?;
    door(&mut world);
    // The door comes at 1 m/s while the hero walks along it.
    for i in 0..72 {
        frame(&mut world, -Vector::X, Vector::Z * 2.0)?;
        let face = pos(&world, 9).x - 0.1;
        let inside = pos(&world, 0).x + ASIDE.x + 0.3 - face;
        let held = u8::from(inside <= 2.0 * DT + 1.0e-4);
        assert_eq!(held, 1, "frame {i}: {inside} m inside");
    }
    Ok(())
}

#[test]
fn no_drag() -> Checked {
    let mut world = aside()?;
    door(&mut world);
    for _ in 0..60 {
        frame(&mut world, Vector::ZERO, Vector::X * 3.0)?;
    }
    // Its skin from the face.
    let middle = pos(&world, 0) + ASIDE;
    near(middle, Vector::new(0.58, CAPSULE_REST, 0.0), 0.005);
    // The door slides along its face while the hero falls on the floor.
    let from = pos(&world, 0);
    for _ in 0..60 {
        frame(&mut world, Vector::Z, Vector::Y * -3.0)?;
    }
    near(pos(&world, 0), from, 0.02);
    Ok(())
}

#[test]
fn crushed_no_step() -> Checked {
    let mut world = aside()?;
    // A wall against the back of the collider, a small box inside its front that leaves it, and
    // a step 0.2 m high on its way.
    let wall = ColliderBuilder::cuboid(0.05, 1.0, 30.0);
    let at = Vector::new(-0.37, 1.0, 0.0);
    world.collider_set.insert(wall.translation(at));
    let step = ColliderBuilder::cuboid(10.0, 0.1, 2.0);
    let at = Vector::new(0.0, 0.1, 2.5);
    world.collider_set.insert(step.translation(at));
    let small = ColliderBuilder::cuboid(0.2, 0.2, 0.2);
    kinematic(&mut world, 9, Vector::new(0.4, CAPSULE_REST, 0.0), small);
    for _ in 0..60 {
        let walk = Vector::new(0.0, -3.0, 2.0);
        frame(&mut world, Vector::X * 0.1, walk)?;
    }
    let middle = pos(&world, 0) + ASIDE;
    let low = u8::from(middle.y < CAPSULE_REST + 0.15);
    assert_eq!(low, 1, "climbed: {middle}");
    Ok(())
}

#[test]
fn a_lift_carries() -> Checked {
    // A lift under the collider, not under the body. Its top is at 0.25.
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let lift = ColliderBuilder::cuboid(1.5, 0.25, 1.5);
    kinematic(&mut world, 9, Vector::ZERO, lift);
    let rest = Vector::Y * (0.25 + CAPSULE_REST);
    bare(&mut world, 0, 2, rest - ASIDE);
    capsule_at(&mut world, 0, 0, ASIDE)?;
    controlled(&mut world)?;
    for _ in 0..30 {
        frame(&mut world, Vector::ZERO, Vector::Y * -3.0)?;
    }
    near(pos(&world, 0) + ASIDE, rest, 0.005);
    assert_eq!(ground_of_hero(&world), Some(9));

    // Along x, then into a wall whose face is at 2: the lift goes on, the hero stops.
    for _ in 0..60 {
        frame(&mut world, Vector::X, Vector::ZERO)?;
    }
    near(pos(&world, 0) + ASIDE, rest + Vector::X, 0.05);
    let wall = ColliderBuilder::cuboid(0.1, 1.0, 5.0);
    let at = Vector::new(2.1, 1.5, 0.0);
    world.collider_set.insert(wall.translation(at));
    for _ in 0..60 {
        frame(&mut world, Vector::X, Vector::ZERO)?;
    }
    near(pos(&world, 0) + ASIDE, rest + Vector::X * 1.68, 0.005);
    assert_eq!(ground_of_hero(&world), Some(9));

    // Up while it falls on the lift, then down: it stays one skin over the top of the lift.
    for (speed, fall) in [(3.0, -3.0), (-5.0, 0.0)] {
        for i in 0..30 {
            frame(&mut world, Vector::Y * speed, Vector::Y * fall)?;
            // Where the next step takes both.
            let next = |entity: u32| {
                let body = &world.rigid_body_set[world.entity_handles[&entity]];
                body.next_position().translation.y
            };
            let gap = next(0) + ASIDE.y - 0.8 - (next(9) + 0.25);
            if i > 1 {
                assert_eq!(ground_of_hero(&world), Some(9), "{speed}, frame {i}");
                let held = u8::from((gap - 0.02).abs() < 0.005);
                assert_eq!(held, 1, "{speed}, frame {i}: gap {gap}");
            }
        }
    }
    Ok(())
}
