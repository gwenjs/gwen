//! The `Stopped` of a removed collider is recorded, and says which side is gone.
//!
//! Run with `--features physics2d`.

#![cfg(feature = "physics2d")]

use gwen_core::physics2d::{BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsWorld};

/// A dynamic body at `x` with one sensor ball per id: overlaps report, and nothing moves.
fn add(world: &mut PhysicsWorld, slot: u32, x: f32, ids: &[u32]) -> Result<(), Physics2DError> {
    let handle = world.add_rigid_body(slot, x, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    for &collider_id in ids {
        let opts = ColliderOptions {
            is_sensor: true,
            collider_id,
            ..ColliderOptions::default()
        };
        world.add_ball_collider(handle, 1.0, opts)?;
    }
    Ok(())
}

/// One step's events as `[low, high, started, low removed, high removed]`, sorted.
fn step(world: &mut PhysicsWorld) -> Result<Vec<[u32; 5]>, Physics2DError> {
    world.step(1.0 / 60.0)?;
    let len = world.collision_event_count() as usize;
    // SAFETY: the pointer is this world's event buffer and its first `len` events are written.
    let events = unsafe { std::slice::from_raw_parts(world.collision_events_ptr(), len) };
    let mut rows: Vec<[u32; 5]> = events
        .iter()
        .map(|e| {
            let started = u32::from(e.flags & 1);
            let a = u32::from(e.flags & 2 != 0);
            let b = u32::from(e.flags & 4 != 0);
            if e.entity_a < e.entity_b {
                [e.entity_a, e.entity_b, started, a, b]
            } else {
                [e.entity_b, e.entity_a, started, b, a]
            }
        })
        .collect();
    rows.sort_unstable();
    Ok(rows)
}

#[test]
fn removed_sides_are_flagged() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    // One side removed, both sides removed, two colliders, a lone collider: one pair each.
    for (slot, x) in [
        (1, 0.0),
        (2, 0.0),
        (3, 10.0),
        (4, 10.0),
        (5, 20.0),
        (7, 30.0),
    ] {
        add(&mut world, slot, x, &[1])?;
    }
    add(&mut world, 6, 20.0, &[1, 2])?;
    add(&mut world, 8, 30.0, &[9])?;
    assert_eq!(step(&mut world)?.len(), 5);

    for slot in [2, 3, 4, 6] {
        world.remove_rigid_body(slot);
    }
    world.remove_collider(8, 9)?;
    assert_eq!(
        step(&mut world)?,
        [
            [1, 2, 0, 0, 1],
            [3, 4, 0, 1, 1],
            [5, 6, 0, 0, 1],
            [5, 6, 0, 0, 1],
            [7, 8, 0, 0, 1],
        ]
    );

    // The slot is taken again before the step: the old pair ends, the new one starts.
    add(&mut world, 2, 0.0, &[1])?;
    assert_eq!(step(&mut world)?, [[1, 2, 1, 0, 0]]);
    world.remove_rigid_body(2);
    add(&mut world, 2, 0.0, &[1])?;
    assert_eq!(step(&mut world)?, [[1, 2, 0, 0, 1], [1, 2, 1, 0, 0]]);
    Ok(())
}
