//! The collision events of a 3D world: the cap of the buffer, and which pairs a sensor reports.
//!
//! Run with `--features physics3d`. `rust-miri-physics` runs this file under Miri: keep the
//! worlds small. `rust-miri-step` does not run it.

#![cfg(feature = "physics3d")]

use gwen_core::physics3d::{Physics3DError, PhysicsCollisionEvent3D, PhysicsWorld3D};

const FIXED: u8 = 0;
const KINEMATIC: u8 = 2;
/// `(layer bits, mask bits)`: the collider meets every other one.
const ALL: (u32, u32) = (u32::MAX, u32::MAX);

/// Adds a body of `kind` at `(x, 0, 0)` with one box of half size 0.5 and collider id 0.
fn add_box(
    world: &mut PhysicsWorld3D,
    slot: u32,
    x: f32,
    kind: u8,
    is_sensor: bool,
    (layers, mask): (u32, u32),
) -> Result<(), Physics3DError> {
    assert_eq!(
        u8::from(world.add_body(slot, x, 0.0, 0.0, kind, 0.0, 0.0, 0.0)),
        1
    );
    world.add_box_collider(
        slot, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, is_sensor, 0.5, 0.0, layers, mask, 0,
    )
}

/// Aims the kinematic body of `slot` at `(x, 0, 0)`, not turned.
fn move_to(world: &mut PhysicsWorld3D, slot: u32, x: f32) {
    assert_eq!(
        u8::from(world.set_kinematic_position(slot, x, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0)),
        1
    );
}

/// The events of `frames` steps as `[low slot, high slot, started]`, sorted within each step.
fn steps(world: &mut PhysicsWorld3D, frames: u32) -> Result<Vec<[u32; 3]>, Physics3DError> {
    let mut seen = Vec::new();
    for _ in 0..frames {
        world.step(1.0 / 60.0)?;
        let len = world.get_collision_event_count() as usize;
        let ptr = world.get_collision_events_ptr() as *const PhysicsCollisionEvent3D;
        // SAFETY: the pointer is this world's event buffer and its first `len` events are written.
        let events = unsafe { std::slice::from_raw_parts(ptr, len) };
        let mut rows: Vec<[u32; 3]> = events
            .iter()
            .map(|e| {
                let low = e.entity_a.min(e.entity_b);
                let high = e.entity_a.max(e.entity_b);
                [low, high, e.flags & 1]
            })
            .collect();
        rows.sort_unstable();
        seen.append(&mut rows);
    }
    Ok(seen)
}

fn add_dynamic_box(world: &mut gwen_core::physics3d::PhysicsWorld3D, entity: u32, x: f32) {
    assert_eq!(
        u8::from(world.add_body(entity, x, 0.0, 0.0, 1, 1.0, 0.0, 0.0)),
        1
    );
    assert_eq!(
        world.add_box_collider(
            entity,
            0.5,
            0.5,
            0.5,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            0xFFFF_FFFF,
            0xFFFF_FFFF,
            entity,
        ),
        Ok(())
    );
}

#[test]
fn event_buffer_fills_then_clears_3d() -> Result<(), gwen_core::physics3d::Physics3DError> {
    use gwen_core::physics3d::events::MAX_COLLISION_EVENTS_3D;

    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    for entity in 0..46 {
        add_dynamic_box(&mut world, entity, 0.0);
    }
    world.step(1.0 / 60.0)?;
    if world.get_collision_event_count() == 0 {
        world.step(1.0 / 60.0)?;
    }
    assert_eq!(
        world.get_collision_event_count(),
        MAX_COLLISION_EVENTS_3D as u32
    );
    for entity in 0..46 {
        assert_eq!(u8::from(world.remove_body(entity)), 1);
    }
    // The first step ends the removed pairs, the next one has nothing left to report.
    world.step(1.0 / 60.0)?;
    world.step(1.0 / 60.0)?;
    assert_eq!(world.get_collision_event_count(), 0);

    Ok(())
}

#[test]
fn a_kinematic_hero_starts_and_ends_one_coin_contact_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // Coin 1 is a fixed sensor, hero 2 a solid kinematic box.
    add_box(&mut world, 1, 0.0, FIXED, true, ALL)?;
    add_box(&mut world, 2, 5.0, KINEMATIC, false, ALL)?;
    assert_eq!(steps(&mut world, 2)?, [[0_u32; 3]; 0], "apart");

    move_to(&mut world, 2, 0.0);
    assert_eq!(steps(&mut world, 2)?, [[1, 2, 1]], "moved into the coin");

    move_to(&mut world, 2, 5.0);
    assert_eq!(steps(&mut world, 2)?, [[1, 2, 0]], "moved away");
    Ok(())
}

#[test]
fn a_sensor_on_a_kinematic_hero_reports_still_bodies_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    add_box(&mut world, 1, 0.0, KINEMATIC, true, ALL)?;
    add_box(&mut world, 2, 0.0, FIXED, false, ALL)?;
    add_box(&mut world, 3, 0.0, KINEMATIC, false, ALL)?;
    assert_eq!(
        steps(&mut world, 2)?,
        [[1, 2, 1], [1, 3, 1]],
        "sensor hero 1, fixed wall 2, kinematic platform 3"
    );
    Ok(())
}

#[test]
fn only_the_sensor_reports_among_still_bodies_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    add_box(&mut world, 1, 0.0, KINEMATIC, false, ALL)?;
    add_box(&mut world, 2, 0.0, KINEMATIC, false, ALL)?;
    add_box(&mut world, 3, 10.0, KINEMATIC, false, ALL)?;
    add_box(&mut world, 4, 10.0, FIXED, false, ALL)?;
    add_box(&mut world, 5, 20.0, FIXED, false, ALL)?;
    add_box(&mut world, 6, 20.0, FIXED, false, ALL)?;
    add_box(&mut world, 7, 30.0, FIXED, true, ALL)?;
    add_box(&mut world, 8, 30.0, KINEMATIC, false, ALL)?;
    assert_eq!(
        steps(&mut world, 2)?,
        [[7, 8, 1]],
        "solid pairs: 1-2 kinematic+kinematic, 3-4 kinematic+fixed, 5-6 fixed+fixed; \
         7-8 is the sensor"
    );
    Ok(())
}

#[test]
fn a_live_sensor_switch_starts_and_ends_one_pair_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // Box 1 collides with the layer of body 2. Neither it nor body 3 lists the other.
    add_box(&mut world, 1, 0.0, FIXED, false, (0b001, 0b010))?;
    add_box(&mut world, 2, 0.0, KINEMATIC, false, (0b010, 0b001))?;
    add_box(&mut world, 3, 0.0, KINEMATIC, false, (0b100, 0b000))?;

    let mut log = vec![steps(&mut world, 1)?];
    world.set_collider_sensor(1, 0, true)?;
    log.push(steps(&mut world, 1)?);
    world.set_collider_sensor(1, 0, true)?;
    log.push(steps(&mut world, 1)?);
    world.set_collider_sensor(1, 0, false)?;
    log.push(steps(&mut world, 1)?);
    log.push(steps(&mut world, 1)?);
    world.set_collider_sensor(1, 0, true)?;
    log.push(steps(&mut world, 1)?);
    let expected: [&[[u32; 3]]; 6] = [
        &[],          // solid: nothing
        &[[1, 2, 1]], // made a sensor, nothing moved
        &[],          // made a sensor again
        &[[1, 2, 0]], // made solid
        &[],          // still solid
        &[[1, 2, 1]], // a sensor once more
    ];
    assert_eq!(log, expected);
    Ok(())
}

/// The `flags` of the events of `frames` steps, in order.
fn flags_of_steps(world: &mut PhysicsWorld3D, frames: u32) -> Result<Vec<u32>, Physics3DError> {
    let mut flags = Vec::new();
    for _ in 0..frames {
        world.step(1.0 / 60.0)?;
        let len = world.get_collision_event_count() as usize;
        let ptr = world.get_collision_events_ptr() as *const PhysicsCollisionEvent3D;
        // SAFETY: the pointer is this world's event buffer and its first `len` events are written.
        let events = unsafe { std::slice::from_raw_parts(ptr, len) };
        flags.extend(events.iter().map(|e| e.flags));
    }
    Ok(flags)
}

#[test]
fn a_sensor_pair_keeps_bit_3_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    add_box(&mut world, 1, 0.0, FIXED, true, ALL)?;
    add_box(&mut world, 2, 0.0, KINEMATIC, false, ALL)?;
    // Bit 0 is the start, bit 3 the sensor pair. The state is `count | active << 32`.
    assert_eq!(flags_of_steps(&mut world, 2)?, [9]);
    assert_eq!(world.get_sensor_state(1, 0), 1 | (1 << 32));
    move_to(&mut world, 2, 5.0);
    assert_eq!(flags_of_steps(&mut world, 2)?, [8]);
    assert_eq!(world.get_sensor_state(1, 0), 0);
    Ok(())
}

#[test]
fn one_side_is_enough() -> Result<(), Physics3DError> {
    const DYNAMIC: u8 = 1;
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // In every linked pair, only the first collider lists the other one.
    add_box(&mut world, 1, 0.0, DYNAMIC, false, (0b001, 0b010))?;
    add_box(&mut world, 2, 0.0, DYNAMIC, false, (0b010, 0))?;
    for (slot, (layers, mask)) in [(3, (0b001, 0b010)), (4, (0b010, 0))] {
        assert_eq!(
            u8::from(world.add_body(slot, 10.0, 0.0, 0.0, DYNAMIC, 1.0, 0.0, 0.0)),
            1
        );
        world.add_sphere_collider(slot, 0.5, 0.0, 0.0, 0.0, false, 0.5, 0.0, layers, mask, 0)?;
    }
    add_box(&mut world, 5, 20.0, DYNAMIC, false, (0b001, 0))?;
    add_box(&mut world, 6, 20.0, DYNAMIC, false, (0b010, 0))?;
    world.set_collider_groups(5, 0, 0b001, 0b010)?;
    // No side lists the other.
    add_box(&mut world, 7, 30.0, DYNAMIC, false, (0b001, 0))?;
    add_box(&mut world, 8, 30.0, DYNAMIC, false, (0b010, 0b100))?;
    assert_eq!(steps(&mut world, 1)?, [[1, 2, 1], [3, 4, 1], [5, 6, 1]]);

    // A query is in no group: its `mask` alone says what it sees, not what a collider lists.
    let mut found = [0; 4];
    let count = world.overlap_shape(
        20.0,
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        1,
        1.0,
        0.0,
        0.0,
        u32::MAX,
        0b010,
        &mut found,
        u32::MAX,
    );
    assert_eq!(found[..count as usize], [6]);
    Ok(())
}

#[test]
fn the_refused_count_follows_the_last_record_of_60_bytes() -> Result<(), Physics3DError> {
    use gwen_core::physics3d::events::MAX_COLLISION_EVENTS_3D;
    assert_eq!(size_of::<PhysicsCollisionEvent3D>(), 60);
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // 46 boxes in one place: 1035 pairs, eleven more than the buffer holds.
    for entity in 0..46 {
        add_dynamic_box(&mut world, entity, 0.0);
    }
    world.step(1.0 / 60.0)?;
    if world.get_collision_event_count() == 0 {
        world.step(1.0 / 60.0)?;
    }
    let events = world.get_collision_events_ptr() as *const PhysicsCollisionEvent3D;
    // SAFETY: the buffer has one place after its last event, where the refused count is.
    let refused = unsafe { events.add(MAX_COLLISION_EVENTS_3D).cast::<u32>().read() };
    assert_eq!(refused, 11);
    Ok(())
}
