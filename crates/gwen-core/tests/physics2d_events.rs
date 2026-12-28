//! The collision events of a 2D world: the cap of the buffer, and which pairs a sensor reports.
//!
//! Run with `--features physics2d`. `rust-miri-physics` runs this file under Miri: keep the
//! worlds small. `rust-miri-step` does not run it.

#![cfg(feature = "physics2d")]

use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, CollisionGroups, Physics2DError, PhysicsWorld,
    MAX_COLLISION_EVENTS,
};

const KINDS: [BodyType; 3] = [BodyType::Dynamic, BodyType::Kinematic, BodyType::Fixed];

/// Adds a body of `kind` at `(x, 0)` with one box of half size 0.5.
fn add_box(
    world: &mut PhysicsWorld,
    entity: u32,
    x: f32,
    kind: BodyType,
    opts: ColliderOptions,
) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(entity, x, 0.0, kind, BodyOptions::default())?;
    world.add_box_collider(handle, 0.5, 0.5, opts)
}

/// One step's events as `[low entity, high entity, started]`, sorted.
fn step(world: &mut PhysicsWorld) -> Result<Vec<[u32; 3]>, Physics2DError> {
    world.step(1.0 / 60.0)?;
    let len = world.collision_event_count() as usize;
    // SAFETY: the pointer is this world's event buffer and its first `len` events are written.
    let events = unsafe { std::slice::from_raw_parts(world.collision_events_ptr(), len) };
    let mut rows: Vec<[u32; 3]> = events
        .iter()
        .map(|e| {
            let low = e.entity_a.min(e.entity_b);
            let high = e.entity_a.max(e.entity_b);
            [low, high, u32::from(e.flags & 1)]
        })
        .collect();
    rows.sort_unstable();
    Ok(rows)
}

#[test]
fn event_buffer_fills_then_clears_2d() -> Result<(), gwen_core::physics2d::Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    for entity in 0..46 {
        let handle =
            world.add_rigid_body(entity, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
        world.add_box_collider(handle, 0.5, 0.5, ColliderOptions::default())?;
    }
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_event_count(), MAX_COLLISION_EVENTS as u32);
    for entity in 0..46 {
        world.remove_rigid_body(entity);
    }
    // The first step ends the removed pairs, the next one has nothing left to report.
    world.step(1.0 / 60.0)?;
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_event_count(), 0);
    Ok(())
}

#[test]
fn a_sensor_reports_every_body_kind_2d() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    // One pair per case, far from the others: (name, sensor entity, other entity, x).
    let mut cases = Vec::new();
    let mut x = 0.0;
    let mut entity = 1;
    for sensor_kind in KINDS {
        for other_kind in KINDS {
            for sensor_first in [true, false] {
                let (sensor, other) = (entity, entity + 1);
                let order = if sensor_first {
                    [true, false]
                } else {
                    [false, true]
                };
                for is_sensor in order {
                    let (id, kind) = if is_sensor {
                        (sensor, sensor_kind)
                    } else {
                        (other, other_kind)
                    };
                    let handle = world.add_rigid_body(id, x, 0.0, kind, BodyOptions::default())?;
                    let opts = ColliderOptions {
                        is_sensor,
                        ..ColliderOptions::default()
                    };
                    // The sensor is a ball in one order and a box in the other: both builders.
                    if is_sensor == sensor_first {
                        world.add_ball_collider(handle, 0.5, opts)?;
                    } else {
                        world.add_box_collider(handle, 0.5, 0.5, opts)?;
                    }
                }
                let name = format!(
                    "{sensor_kind:?} sensor, {other_kind:?} other, sensor first: {sensor_first}"
                );
                cases.push((name, sensor, other, x));
                x += 10.0;
                entity += 2;
            }
        }
    }

    let mut entered = step(&mut world)?;
    entered.extend(step(&mut world)?);
    for &(_, _, other, x) in &cases {
        world.teleport_body(other, x, 100.0)?;
    }
    let mut left = step(&mut world)?;
    left.extend(step(&mut world)?);

    let of = |rows: &[[u32; 3]], low: u32, high: u32| -> Vec<u32> {
        let pair = rows.iter().filter(|row| row[0] == low && row[1] == high);
        pair.map(|row| row[2]).collect()
    };
    let got: Vec<_> = cases
        .iter()
        .map(|(name, a, b, _)| (name.as_str(), of(&entered, *a, *b), of(&left, *a, *b)))
        .collect();
    let expected: Vec<_> = cases
        .iter()
        .map(|(name, ..)| (name.as_str(), vec![1], vec![0]))
        .collect();
    assert_eq!(got, expected);
    assert_eq!((entered.len(), left.len()), (cases.len(), cases.len()));
    Ok(())
}

#[test]
fn only_the_sensor_reports_among_still_bodies_2d() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let solid = ColliderOptions::default();
    let sensor = ColliderOptions {
        is_sensor: true,
        ..solid
    };
    add_box(&mut world, 1, 0.0, BodyType::Kinematic, solid)?;
    add_box(&mut world, 2, 0.0, BodyType::Kinematic, solid)?;
    add_box(&mut world, 3, 10.0, BodyType::Kinematic, solid)?;
    add_box(&mut world, 4, 10.0, BodyType::Fixed, solid)?;
    add_box(&mut world, 5, 20.0, BodyType::Fixed, solid)?;
    add_box(&mut world, 6, 20.0, BodyType::Fixed, solid)?;
    add_box(&mut world, 7, 30.0, BodyType::Fixed, sensor)?;
    add_box(&mut world, 8, 30.0, BodyType::Kinematic, solid)?;
    let mut rows = step(&mut world)?;
    rows.extend(step(&mut world)?);
    assert_eq!(
        rows,
        [[7, 8, 1]],
        "solid pairs: 1-2 kinematic+kinematic, 3-4 kinematic+fixed, 5-6 fixed+fixed; \
         7-8 is the sensor"
    );
    Ok(())
}

#[test]
fn a_live_sensor_switch_starts_and_ends_one_pair_2d() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    // Box 1 collides with the layer of body 2 and not with the layer of body 3.
    let layers = |membership, filter| ColliderOptions {
        groups: CollisionGroups { membership, filter },
        collider_id: 0,
        ..ColliderOptions::default()
    };
    add_box(&mut world, 1, 0.0, BodyType::Fixed, layers(0b001, 0b010))?;
    add_box(
        &mut world,
        2,
        0.0,
        BodyType::Kinematic,
        layers(0b010, 0b001),
    )?;
    add_box(
        &mut world,
        3,
        0.0,
        BodyType::Kinematic,
        layers(0b100, 0b001),
    )?;

    let mut log = vec![step(&mut world)?];
    world.set_collider_sensor(1, 0, true)?;
    log.push(step(&mut world)?);
    world.set_collider_sensor(1, 0, true)?;
    log.push(step(&mut world)?);
    world.set_collider_sensor(1, 0, false)?;
    log.push(step(&mut world)?);
    log.push(step(&mut world)?);
    world.set_collider_sensor(1, 0, true)?;
    log.push(step(&mut world)?);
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

/// One step's events as `[low entity, flags]`, sorted.
fn flags_of_step(world: &mut PhysicsWorld) -> Result<Vec<[u32; 2]>, Physics2DError> {
    world.step(1.0 / 60.0)?;
    let len = world.collision_event_count() as usize;
    // SAFETY: the pointer is this world's event buffer and its first `len` events are written.
    let events = unsafe { std::slice::from_raw_parts(world.collision_events_ptr(), len) };
    let mut rows: Vec<[u32; 2]> = events
        .iter()
        .map(|e| [e.entity_a.min(e.entity_b), u32::from(e.flags)])
        .collect();
    rows.sort_unstable();
    Ok(rows)
}

#[test]
fn a_sensor_pair_carries_bit_3_2d() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let solid = ColliderOptions::default();
    let sensor = ColliderOptions {
        is_sensor: true,
        ..solid
    };
    // Pair 1-2 has a sensor, pair 3-4 is solid.
    add_box(&mut world, 1, 0.0, BodyType::Fixed, sensor)?;
    add_box(&mut world, 2, 0.0, BodyType::Dynamic, solid)?;
    add_box(&mut world, 3, 10.0, BodyType::Fixed, solid)?;
    add_box(&mut world, 4, 10.0, BodyType::Dynamic, solid)?;
    // Bit 0 is the start, bit 3 the sensor pair.
    assert_eq!(flags_of_step(&mut world)?, [[1, 9], [3, 1]]);
    world.teleport_body(2, 0.0, 100.0)?;
    world.teleport_body(4, 10.0, 100.0)?;
    assert_eq!(flags_of_step(&mut world)?, [[1, 8], [3, 0]]);
    Ok(())
}

#[test]
fn one_side_is_enough() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let grouped = |membership, filter| ColliderOptions {
        groups: CollisionGroups { membership, filter },
        collider_id: 0,
        ..ColliderOptions::default()
    };
    // In every linked pair, only the first collider lists the other one.
    add_box(&mut world, 1, 0.0, BodyType::Dynamic, grouped(0b001, 0b010))?;
    add_box(&mut world, 2, 0.0, BodyType::Dynamic, grouped(0b010, 0))?;
    for (entity, opts) in [(3, grouped(0b001, 0b010)), (4, grouped(0b010, 0))] {
        let kind = BodyType::Dynamic;
        let handle = world.add_rigid_body(entity, 10.0, 0.0, kind, BodyOptions::default())?;
        world.add_ball_collider(handle, 0.5, opts)?;
    }
    add_box(&mut world, 5, 20.0, BodyType::Dynamic, grouped(0b001, 0))?;
    add_box(&mut world, 6, 20.0, BodyType::Dynamic, grouped(0b010, 0))?;
    world.set_collider_groups(5, 0, 0b001, 0b010)?;
    // No side lists the other.
    add_box(&mut world, 7, 30.0, BodyType::Dynamic, grouped(0b001, 0))?;
    add_box(
        &mut world,
        8,
        30.0,
        BodyType::Dynamic,
        grouped(0b010, 0b100),
    )?;
    assert_eq!(step(&mut world)?, [[1, 2, 1], [3, 4, 1], [5, 6, 1]]);

    // A query is in no group: its `filter` alone says what it sees, not what a collider lists.
    let seen = world.query_radius(20.0, 0.0, 1.0, u32::MAX, 0b010);
    assert_eq!(seen, [6]);
    Ok(())
}
