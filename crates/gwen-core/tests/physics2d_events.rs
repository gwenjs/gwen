//! The collision event buffer fills to its cap, clears after the bodies are removed, and counts
//! the events it refuses until the metrics are read.
//!
//! Native only by design: 46 bodies make the step too slow under Miri, so `rust-miri-step` does
//! not run this file. Run with `--features physics2d`.

#![cfg(feature = "physics2d")]

#[test]
fn event_buffer_fills_then_clears_2d() -> Result<(), gwen_core::physics2d::Physics2DError> {
    use gwen_core::physics2d::{
        BodyOptions, BodyType, ColliderOptions, PhysicsWorld, MAX_COLLISION_EVENTS,
    };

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
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_event_count(), 0);
    Ok(())
}

/// The fixed sensor of pair `index` sits in slot `2 * index`, its dynamic box in the next one.
fn engine_with_pairs(
    pairs: u32,
) -> Result<gwen_core::bindings::Engine, gwen_core::physics2d::Physics2DError> {
    const ALL: u32 = 0xFFFF_FFFF;
    let mut engine =
        gwen_core::bindings::Engine::new(16).map_err(gwen_core::physics2d::Physics2DError::Core)?;
    engine.physics_init(0.0, 0.0, 16, None)?;
    for slot in 0..pairs * 2 {
        let sensor = u32::from(slot % 2 == 0);
        // Fixed is 0 and dynamic is 1.
        let body_type = u8::from(slot % 2 == 1);
        let x = (slot / 2) as f32 * 10.0;
        let handle = engine.physics_add_rigid_body(
            slot,
            Some(x),
            Some(0.0),
            body_type,
            1.0,
            1.0,
            0.0,
            0.0,
            0.0,
            0.0,
            None,
            None,
        )?;
        engine.physics_add_box_collider(
            handle, 0.5, 0.5, 0.0, 0.0, sensor, 1.0, ALL, ALL, None, None, None, None,
        )?;
    }
    Ok(engine)
}

#[test]
fn push_refusals_are_counted_and_reset_by_the_read_2d(
) -> Result<(), gwen_core::physics2d::Physics2DError> {
    let mut no_world =
        gwen_core::bindings::Engine::new(16).map_err(gwen_core::physics2d::Physics2DError::Core)?;
    assert_eq!(no_world.physics_consume_event_metrics(), [0, 0, 0, 0]);
    for (pairs, stored, refused) in [(0, 0, 0), (1024, 1024, 0), (1025, 1024, 1)] {
        let mut engine = engine_with_pairs(pairs)?;
        engine.physics_step(1.0 / 60.0)?;
        assert_eq!(engine.physics_get_collision_event_count(), stored);
        assert_eq!(engine.physics_consume_event_metrics(), [0, 0, refused, 0]);
        assert_eq!(engine.physics_consume_event_metrics(), [0, 0, 0, 0]);
    }
    Ok(())
}

#[test]
fn dropped_events_add_up_across_steps_until_read_2d(
) -> Result<(), gwen_core::physics2d::Physics2DError> {
    let mut engine = engine_with_pairs(1025)?;
    engine.physics_step(1.0 / 60.0)?;
    // Every box leaves its sensor: 1025 `stopped` events in the second step.
    for pair in 0..1025 {
        engine.physics_teleport_body(pair * 2 + 1, pair as f32 * 10.0, 50.0)?;
    }
    engine.physics_step(1.0 / 60.0)?;
    assert_eq!(engine.physics_get_collision_event_count(), 1024);
    assert_eq!(engine.physics_consume_event_metrics(), [0, 0, 2, 0]);
    Ok(())
}
