//! What a 3D character of each shape does on big boxes, on a real world with real steps.

use super::*;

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
    // Kind 2: a kinematic body.
    let added = world.add_body(0, 0.0, y, 0.0, 2, 1.0, 0.0, 0.0);
    assert_eq!(u8::from(added), 1);
    let handle = world.entity_handles[&0];
    world
        .collider_set
        .insert_with_parent(shape, handle, &mut world.rigid_body_set);
    world.add_character_controller(0, step, 46.0, 0.02, snap, true, true)?;
    world.step(DT)?;
    Ok(world)
}

/// Moves the hero at `(vx, vy, 0)` and steps the world 180 times, then says where it is.
fn travel(world: &mut PhysicsWorld3D, vx: f32, vy: f32) -> Checked<Vector> {
    for _ in 0..180 {
        world.character_controller_move(0, vx, vy, 0.0, DT)?;
        world.step(DT)?;
    }
    Ok(world.rigid_body_set[world.entity_handles[&0]].translation())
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
    let mut world = scene(ground, 3.0, options, shape)?;
    let at = travel(&mut world, 0.0, -3.0)?;
    let off = (at.y - rest).abs();
    assert!(off <= tolerance, "rest {rest}, options {options:?}: {at}");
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
    for half in [9.9, 10.0, 10.1, 50.0] {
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
    assert!((at.x - 4.58).abs() <= 0.002, "{at}");
    Ok(())
}

#[test]
fn a_hero_of_boxes_in_one_shape_rests_on_a_big_floor() -> Checked {
    let part = |y: f32| {
        let at = Pose::from_translation(Vector::Y * y);
        (at, SharedShape::cuboid(0.4, 0.5, 0.4))
    };
    let stacked = ColliderBuilder::compound(vec![part(-0.5), part(0.5)]);
    rests(floor(100.0), NEITHER, stacked, BOX_REST, 0.002)
}
