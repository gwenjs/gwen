#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    reason = "test-only code"
)]
use super::*;
use crate::physics2d::error::Physics2DError;
use crate::physics2d::events::MAX_COLLISION_EVENTS;
use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};

#[test]
fn test_physics_world_creation() {
    let world = PhysicsWorld::new(0.0, -9.81);
    assert_eq!(world.gravity.y, -9.81);
}

#[test]
fn test_add_remove_body() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, -9.81);
    let entity_index = 1;
    let body_handle = world.add_rigid_body(
        entity_index,
        0.0,
        0.0,
        BodyType::Dynamic,
        BodyOptions::default(),
    )?;

    assert!(world.entity_to_body.contains_key(&entity_index));
    assert!(world.handle_by_raw.contains_key(&body_handle));

    world.remove_rigid_body(entity_index);
    assert!(!world.entity_to_body.contains_key(&entity_index));
    assert!(!world.handle_by_raw.contains_key(&body_handle));
    Ok(())
}

#[test]
fn test_physics_step() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, -9.81);
    let entity_index = 1;
    world.add_rigid_body(
        entity_index,
        0.0,
        10.0,
        BodyType::Dynamic,
        BodyOptions::default(),
    )?;

    // Initial position
    let handle = world.entity_to_body[&entity_index];
    let body = world.rigid_body_set.get(handle).unwrap();
    assert_eq!(body.translation().y, 10.0);

    // Step
    world.step(0.1)?;

    // Should have moved down
    let body = world.rigid_body_set.get(handle).unwrap();
    assert!(body.translation().y < 10.0);
    Ok(())
}

#[test]
fn test_set_kinematic_position_returns_true() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, -9.81);
    let opts = BodyOptions::default();
    world.add_rigid_body(0, 0.0, 0.0, BodyType::Kinematic, opts)?;
    assert!(world.set_kinematic_position(0, 1.0, 2.0, 0.5));
    Ok(())
}

#[test]
fn test_set_kinematic_position_unknown_entity_returns_false() {
    let mut world = PhysicsWorld::new(0.0, -9.81);
    assert!(!world.set_kinematic_position(99, 0.0, 0.0, 0.0));
}

#[test]
fn test_bulk_step_kinematics_integrates_positions() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0); // no gravity
    let opts = BodyOptions::default();
    world.add_rigid_body(0, 0.0, 0.0, BodyType::Kinematic, opts)?;
    world.add_rigid_body(1, 0.0, 0.0, BodyType::Kinematic, opts)?;
    let slots = [0u32, 1u32];
    let vx = [1.0f32, 0.0f32];
    let vy = [0.0f32, 2.0f32];
    let updated = world.bulk_step_kinematics(&slots, &vx, &vy, 1.0)?;
    assert_eq!(updated, 2);
    world.step(1.0 / 60.0)?; // advance sim so next_kinematic is applied
    let pos0 = world.get_position(0).unwrap();
    let pos1 = world.get_position(1).unwrap();
    assert!((pos0.0 - 1.0).abs() < 0.01, "slot 0 x should be ~1.0");
    assert!((pos1.1 - 2.0).abs() < 0.01, "slot 1 y should be ~2.0");
    Ok(())
}

// ── tilemap chunk bodies ──────────────────────────────────────────────────

#[test]
fn test_load_tilemap_chunk_body_registers_pseudo_entity() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let pseudo_entity = 0x80000001u32;
    world.load_tilemap_chunk_body(0xABCD, pseudo_entity, 10.0, 20.0)?;
    assert!(world.entity_to_body.contains_key(&pseudo_entity));
    Ok(())
}

#[test]
fn test_load_tilemap_chunk_body_creates_static_body_at_position() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let pseudo_entity = 0x80000001u32;
    world.load_tilemap_chunk_body(0xABCD, pseudo_entity, 5.0, 8.0)?;
    let (x, y, _) = world
        .get_position(pseudo_entity)
        .expect("body should exist");
    assert!((x - 5.0).abs() < 1e-4, "x={x}");
    assert!((y - 8.0).abs() < 1e-4, "y={y}");
    Ok(())
}

#[test]
fn test_unload_tilemap_chunk_body_removes_body() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let pseudo_entity = 0x80000002u32;
    world.load_tilemap_chunk_body(0xBEEF, pseudo_entity, 0.0, 0.0)?;
    assert!(world.entity_to_body.contains_key(&pseudo_entity));
    world.unload_tilemap_chunk_body(0xBEEF)?;
    assert!(!world.entity_to_body.contains_key(&pseudo_entity));
    Ok(())
}

#[test]
fn test_unload_tilemap_chunk_body_unknown_chunk_returns_not_loaded() {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    assert_eq!(
        world.unload_tilemap_chunk_body(0x1234),
        Err(Physics2DError::TilemapChunkNotLoaded)
    );
    assert_eq!(world.entity_to_body.len(), 0);
}

// ── apply_impulse ─────────────────────────────────────────────────────────

#[test]
fn test_apply_impulse_returns_true_for_dynamic_body() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    assert!(world.apply_impulse(0, 10.0, 0.0));
    Ok(())
}

#[test]
fn test_apply_impulse_unknown_entity_returns_false() {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    assert!(!world.apply_impulse(42, 1.0, 0.0));
}

/// Impulse changes velocity immediately (no step needed).
/// The body needs a collider attached to have nonzero mass — mass comes from collider density.
#[test]
fn test_apply_impulse_changes_velocity() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let handle = world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    world.add_box_collider(handle, 0.5, 0.5, ColliderOptions::default())?;
    world.apply_impulse(0, 5.0, 0.0);
    let (vx, _vy) = world.get_linear_velocity(0).expect("velocity readable");
    assert!(vx > 0.0, "impulse should have increased vx, got {vx}");
    Ok(())
}

// ── set_linear_velocity ───────────────────────────────────────────────────

#[test]
fn test_set_linear_velocity_returns_true_for_dynamic_body() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    assert!(world.set_linear_velocity(0, 2.0, -3.0));
    Ok(())
}

#[test]
fn test_set_linear_velocity_unknown_entity_returns_false() {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    assert!(!world.set_linear_velocity(42, 1.0, 0.0));
}

/// Verify the velocity is immediately readable back via [`get_linear_velocity`]
/// without requiring a physics step.
#[test]
fn test_set_linear_velocity_readable_via_getter() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    world.set_linear_velocity(0, 3.5, -1.2);
    let (vx, vy) = world
        .get_linear_velocity(0)
        .expect("velocity should be readable");
    assert!((vx - 3.5).abs() < 1e-4, "vx={vx}");
    assert!((vy + 1.2).abs() < 1e-4, "vy={vy}");
    Ok(())
}

/// Verify the body actually moves in the expected direction after a physics step.
#[test]
fn test_set_linear_velocity_affects_position_after_step() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0); // no gravity
    world.add_rigid_body(0, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    world.set_linear_velocity(0, 10.0, 5.0);
    world.step(0.1)?;
    let (x, y, _) = world.get_position(0).expect("body should exist");
    // position = v * dt = (1.0, 0.5), allow some solver tolerance
    assert!(x > 0.5, "expected x > 0.5, got {x}");
    assert!(y > 0.2, "expected y > 0.2, got {y}");
    Ok(())
}

fn insert_ball(set: &mut ColliderSet, entity: u32, collider_id: u32) -> ColliderHandle {
    set.insert(
        ColliderBuilder::ball(0.5)
            .user_data(pack_collider_user_data(entity, collider_id))
            .build(),
    )
}

fn collider_pair(
    entity_a: u32,
    id_a: u32,
    entity_b: u32,
    id_b: u32,
) -> (ColliderSet, ColliderHandle, ColliderHandle) {
    let mut set = ColliderSet::new();
    let a = insert_ball(&mut set, entity_a, id_a);
    let b = insert_ball(&mut set, entity_b, id_b);
    (set, a, b)
}

fn started(h1: ColliderHandle, h2: ColliderHandle) -> CollisionEvent {
    CollisionEvent::Started(h1, h2, CollisionEventFlags::empty())
}

fn stopped(h1: ColliderHandle, h2: ColliderHandle) -> CollisionEvent {
    CollisionEvent::Stopped(h1, h2, CollisionEventFlags::empty())
}

fn feed(collector: &EventCollector, colliders: &ColliderSet, event: CollisionEvent, times: usize) {
    let bodies = RigidBodySet::new();
    for _ in 0..times {
        collector.handle_collision_event(&bodies, colliders, event, None);
    }
}

fn event_at(buf: &CollisionEventBuffer, index: usize) -> StaticCollisionEvent {
    assert_eq!(usize::from(index < buf.len()), 1);
    // SAFETY: `index` is below `len`, so the read stays inside this buffer's stored events.
    unsafe { buf.as_ptr().add(index).read() }
}

#[test]
fn collector_stops_at_the_event_cap() {
    let mut buf = CollisionEventBuffer::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    let event = started(h1, h2);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, event, 0);
    }
    assert_eq!(buf.len(), 0);

    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, event, MAX_COLLISION_EVENTS);
    }
    assert_eq!(buf.len(), MAX_COLLISION_EVENTS);

    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, event, 1);
    }
    assert_eq!(buf.len(), MAX_COLLISION_EVENTS);

    buf.clear();
    assert_eq!(buf.len(), 0);
}

#[test]
fn two_collectors_write_only_their_own_buffer() {
    let mut buf_a = CollisionEventBuffer::new();
    let mut buf_b = CollisionEventBuffer::new();
    let (set_a, a1, a2) = collider_pair(1, 7, 2, 8);
    let (set_b, b1, b2) = collider_pair(3, 9, 4, 10);
    {
        let collector_a = EventCollector {
            buf: Mutex::new(&mut buf_a),
        };
        let collector_b = EventCollector {
            buf: Mutex::new(&mut buf_b),
        };
        feed(&collector_a, &set_a, started(a1, a2), 3);
        feed(&collector_b, &set_b, started(b1, b2), 3);
    }
    assert_eq!(buf_a.len(), 3);
    assert_eq!(buf_b.len(), 3);
    for index in 0..3 {
        let ev_a = event_at(&buf_a, index);
        assert_eq!(ev_a.entity_a, 1);
        assert_eq!(ev_a.entity_b, 2);
        let ev_b = event_at(&buf_b, index);
        assert_eq!(ev_b.entity_a, 3);
        assert_eq!(ev_b.entity_b, 4);
    }
}

#[test]
fn collector_skips_an_event_with_an_unknown_collider() {
    let mut buf = CollisionEventBuffer::new();
    let mut set = ColliderSet::new();
    let kept = insert_ball(&mut set, 2, 8);
    let tomb = insert_ball(&mut set, u32::MAX, 9);
    let stale = insert_ball(&mut set, 1, 7);
    let removed = set.remove(
        stale,
        &mut IslandManager::new(),
        &mut RigidBodySet::new(),
        &mut SoftBodySet::new(),
        false,
    );
    assert_eq!(u8::from(removed.is_some()), 1);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(stale, kept), 1);
    }
    assert_eq!(buf.len(), 0);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(tomb, kept), 1);
    }
    assert_eq!(buf.len(), 0);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(kept, stale), 1);
    }
    assert_eq!(buf.len(), 0);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(kept, tomb), 1);
    }
    assert_eq!(buf.len(), 0);
}

#[test]
fn collector_writes_flag_0_for_a_stopped_event() {
    let mut buf = CollisionEventBuffer::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, stopped(h1, h2), 1);
    }
    assert_eq!(buf.len(), 1);
    let ev = event_at(&buf, 0);
    assert_eq!(ev.flags, 0);
    assert_eq!(ev.entity_a, 1);
    assert_eq!(ev.entity_b, 2);
    assert_eq!(ev.collider_a_id, 7);
    assert_eq!(ev.collider_b_id, 8);
}

#[test]
fn collector_writes_flag_1_for_a_started_event() {
    let mut buf = CollisionEventBuffer::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(h1, h2), 1);
    }
    assert_eq!(buf.len(), 1);
    let ev = event_at(&buf, 0);
    assert_eq!(ev.flags, 1);
    assert_eq!(ev.entity_a, 1);
    assert_eq!(ev.entity_b, 2);
    assert_eq!(ev.collider_a_id, 7);
    assert_eq!(ev.collider_b_id, 8);
}

#[test]
fn collector_stores_an_absent_collider_id_as_max() {
    let mut buf = CollisionEventBuffer::new();
    let (set, h1, h2) = collider_pair(1, COLLIDER_ID_ABSENT, 2, 8);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(h1, h2), 1);
    }
    assert_eq!(buf.len(), 1);
    let ev = event_at(&buf, 0);
    assert_eq!(ev.collider_a_id, u32::MAX);
    assert_eq!(ev.collider_b_id, 8);
    assert_eq!(ev.entity_a, 1);
    assert_eq!(ev.entity_b, 2);

    buf.clear();
    let (set, h1, h2) = collider_pair(3, 9, 4, COLLIDER_ID_ABSENT);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(h1, h2), 1);
    }
    assert_eq!(buf.len(), 1);
    let ev = event_at(&buf, 0);
    assert_eq!(ev.collider_a_id, 9);
    assert_eq!(ev.collider_b_id, u32::MAX);
    assert_eq!(ev.entity_a, 3);
    assert_eq!(ev.entity_b, 4);
}

#[test]
fn collector_keeps_collecting_after_a_poisoned_lock() {
    let mut buf = CollisionEventBuffer::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    {
        let collector = EventCollector {
            buf: Mutex::new(&mut buf),
        };
        let caught = catch_unwind(AssertUnwindSafe(|| {
            let _guard = collector.buf.lock().unwrap_or_else(PoisonError::into_inner);
            resume_unwind(Box::new("poison"));
        }));
        assert_eq!(u8::from(caught.is_err()), 1);
        feed(&collector, &set, started(h1, h2), 1);
    }
    assert_eq!(buf.len(), 1);
    let ev = event_at(&buf, 0);
    assert_eq!(ev.entity_a, 1);
    assert_eq!(ev.entity_b, 2);
    assert_eq!(ev.flags, 1);
}

/// Pushes `times` events into the world's own buffer. No body is created, so Miri stays fast.
fn push_events(world: &mut PhysicsWorld, times: usize) {
    for _ in 0..times {
        world.collision_events.push(StaticCollisionEvent::default());
    }
}

#[test]
fn push_refusals_are_counted_and_reset_by_the_read() {
    for (pushes, stored, refused) in [
        (0, 0, 0),
        (MAX_COLLISION_EVENTS, MAX_COLLISION_EVENTS, 0),
        (MAX_COLLISION_EVENTS + 1, MAX_COLLISION_EVENTS, 1),
    ] {
        let mut world = PhysicsWorld::new(0.0, 0.0);
        push_events(&mut world, pushes);
        assert_eq!(world.collision_event_count(), stored as u32);
        assert_eq!(world.take_dropped_events(), refused);
        assert_eq!(world.take_dropped_events(), 0);
    }
}

#[test]
fn removed_colliders_are_forgotten() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    for slot in [0, 1] {
        // Neither body touches anything: no event reads what is remembered.
        let x = if slot == 0 { 0.0 } else { 9.0 };
        let opts = BodyOptions::default();
        let handle = world.add_rigid_body(slot, x, 0.0, BodyType::Dynamic, opts)?;
        let opts = ColliderOptions {
            collider_id: 3,
            ..ColliderOptions::default()
        };
        world.add_ball_collider(handle, 1.0, opts)?;
    }
    world.remove_rigid_body(0);
    world.remove_collider(1, 3)?;
    assert_eq!(world.collision_events.removed.len(), 2);
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_events.removed.len(), 0);
    Ok(())
}

#[test]
fn refused_events_add_up_across_steps_until_read() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    push_events(&mut world, MAX_COLLISION_EVENTS + 1);
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_event_count(), 0);
    push_events(&mut world, MAX_COLLISION_EVENTS + 1);
    assert_eq!(world.take_dropped_events(), 2);
    Ok(())
}
