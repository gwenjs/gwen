//! The `Stopped` of a removed collider is recorded, and says which side is gone.

#![cfg(feature = "physics3d")]

use gwen_core::physics3d::{Physics3DError, PhysicsCollisionEvent3D, PhysicsWorld3D};

/// A dynamic body at `x` with one sensor ball per id: overlaps report, and nothing moves.
fn add(world: &mut PhysicsWorld3D, slot: u32, x: f32, ids: &[u32]) -> Result<(), Physics3DError> {
    assert_eq!(
        u8::from(world.add_body(slot, x, 0.0, 0.0, 1, 1.0, 0.0, 0.0)),
        1
    );
    let all = u32::MAX;
    for &id in ids {
        world.add_sphere_collider(slot, 1.0, 0.0, 0.0, 0.0, true, 0.5, 0.0, all, all, id)?;
    }
    Ok(())
}

/// One step's events as `[low, high, started, low removed, high removed]`, sorted.
fn step(world: &mut PhysicsWorld3D) -> Result<Vec<[u32; 5]>, Physics3DError> {
    world.step(1.0 / 60.0)?;
    let len = world.get_collision_event_count() as usize;
    let ptr = world.get_collision_events_ptr() as *const PhysicsCollisionEvent3D;
    // SAFETY: the pointer is this world's event buffer and its first `len` events are written.
    let events = unsafe { std::slice::from_raw_parts(ptr, len) };
    let mut rows: Vec<[u32; 5]> = events
        .iter()
        .map(|e| {
            let started = e.flags & 1;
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
fn removed_sides_are_flagged_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // One side removed, both sides removed, a lone collider removed: one pair each.
    for (slot, x) in (1..).zip([0.0, 0.0, 10.0, 10.0, 20.0, 20.0]) {
        add(&mut world, slot, x, &[1])?;
    }
    assert_eq!(step(&mut world)?.len(), 3);
    for slot in [2, 3, 4] {
        world.remove_body(slot);
    }
    world.remove_collider(6, 1)?;
    assert_eq!(
        step(&mut world)?,
        [[1, 2, 0, 0, 1], [3, 4, 0, 1, 1], [5, 6, 0, 0, 1]]
    );

    // A heightfield on a fixed body, replaced while a ball touches it: one end, one start.
    assert_eq!(
        u8::from(world.add_body(9, 40.0, 0.0, 0.0, 0, 0.0, 0.0, 0.0)),
        1
    );
    let (flat, all) = ([0.0_f32; 4], u32::MAX);
    world.add_heightfield_collider(9, &flat, 2, 2, 4.0, 1.0, 4.0, 0.5, 0.0, all, all, 3)?;
    add(&mut world, 10, 40.0, &[1])?;
    assert_eq!(step(&mut world)?, [[9, 10, 1, 0, 0]]);
    world.update_heightfield_collider(9, 3, &flat, 2, 2, 4.0, 1.0, 4.0, 0.5, 0.0, all, all)?;
    assert_eq!(step(&mut world)?, [[9, 10, 0, 1, 0], [9, 10, 1, 0, 0]]);
    Ok(())
}
