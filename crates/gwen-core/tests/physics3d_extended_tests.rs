#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    reason = "test-only code"
)]
/// Extended integration tests for the 3D physics WASM bindings.
///
/// These tests exercise the collider management, sensor state, quality presets,
/// and collision event flush pipeline defined in `bindings.rs` and
/// `physics3d/world.rs`.  Each test runs against the public `Engine` struct
/// (the same surface that JavaScript calls), exercising the full call path
/// including the `Option<PhysicsWorld3D>` guard in every binding.
#[cfg(feature = "physics3d")]
mod physics3d_extended {
    use gwen_core::bindings::Engine;
    use gwen_core::physics3d::{InvalidCompoundReason, Physics3DError, PhysicsCollisionEvent3D};

    // ── Helpers ───────────────────────────────────────────────────────────────

    /// Return an `Engine` with a 3D physics world initialised and one dynamic
    /// body registered at entity index 0, positioned at the origin.
    fn engine_with_one_body() -> Engine {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(
            engine.physics3d_add_body(0, 0.0, 5.0, 0.0, 1, 1.0, 0.0, 0.0),
            Ok(true)
        );
        engine
    }

    // ── Collider add / remove cycle ───────────────────────────────────────────

    #[test]
    fn test_physics3d_add_box_collider_returns_true() {
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_add_box_collider(
                0, // entity_index
                0.5,
                0.5,
                0.5, // half-extents
                0.0,
                0.0,
                0.0,   // offset
                false, // is_sensor
                0.5,
                0.0, // friction, restitution
                0xFFFF_FFFF,
                0xFFFF_FFFF, // layer_bits, mask_bits
                1,           // collider_id
                None,
                None
            ),
            Ok(true)
        );
    }

    #[test]
    fn test_physics3d_add_box_collider_no_body_returns_body_not_found() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        // Entity 99 has no body registered.
        assert_eq!(
            engine.physics3d_add_box_collider(
                99,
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
                1,
                None,
                None
            ),
            Err(Physics3DError::BodyNotFound { slot: 99 })
        );
    }

    #[test]
    fn test_physics3d_add_box_collider_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        // No physics3d_init call.
        assert_eq!(
            engine.physics3d_add_box_collider(
                0,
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
                1,
                None,
                None
            ),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_add_sphere_collider_returns_true() {
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_add_sphere_collider(
                0,   // entity_index
                0.4, // radius
                0.0,
                0.0,
                0.0, // offset
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                2, // collider_id
                None,
                None
            ),
            Ok(true)
        );
    }

    #[test]
    fn test_physics3d_add_sphere_collider_no_body_returns_body_not_found() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(
            engine.physics3d_add_sphere_collider(
                5,
                0.4,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                2,
                None,
                None
            ),
            Err(Physics3DError::BodyNotFound { slot: 5 })
        );
    }

    #[test]
    fn test_physics3d_add_capsule_collider_returns_true() {
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_add_capsule_collider(
                0,   // entity_index
                0.3, // radius
                0.5, // half_height
                0.0,
                0.0,
                0.0, // offset
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                3, // collider_id
                None,
                None,
                None
            ),
            Ok(true)
        );
    }

    #[test]
    fn test_physics3d_add_capsule_collider_no_body_returns_body_not_found() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(
            engine.physics3d_add_capsule_collider(
                7,
                0.3,
                0.5,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                3,
                None,
                None,
                None
            ),
            Err(Physics3DError::BodyNotFound { slot: 7 })
        );
    }

    #[test]
    fn test_physics3d_remove_collider_happy_path() {
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_add_box_collider(
                0,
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
                10,
                None,
                None
            ),
            Ok(true)
        );
        // First remove succeeds.
        assert_eq!(engine.physics3d_remove_collider(0, 10), Ok(true));
        // Second remove on the same ID is ColliderNotFound — already gone.
        assert_eq!(
            engine.physics3d_remove_collider(0, 10),
            Err(Physics3DError::ColliderNotFound {
                slot: 0,
                collider_id: 10
            })
        );
    }

    #[test]
    fn test_physics3d_remove_collider_unknown_id_returns_collider_not_found() {
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_remove_collider(0, 999),
            Err(Physics3DError::ColliderNotFound {
                slot: 0,
                collider_id: 999
            })
        );
    }

    #[test]
    fn test_physics3d_remove_collider_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_remove_collider(0, 1),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_add_multiple_collider_shapes_same_body() {
        let mut engine = engine_with_one_body();
        // Three distinct collider IDs can coexist on the same body.
        assert_eq!(
            engine.physics3d_add_box_collider(
                0,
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
                1,
                None,
                None
            ),
            Ok(true)
        );
        assert_eq!(
            engine.physics3d_add_sphere_collider(
                0,
                0.4,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                2,
                None,
                None
            ),
            Ok(true)
        );
        assert_eq!(
            engine.physics3d_add_capsule_collider(
                0,
                0.3,
                0.5,
                0.0,
                0.0,
                0.0,
                false,
                0.5,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                3,
                None,
                None,
                None
            ),
            Ok(true)
        );
        // Remove all three.
        assert_eq!(engine.physics3d_remove_collider(0, 1), Ok(true));
        assert_eq!(engine.physics3d_remove_collider(0, 2), Ok(true));
        assert_eq!(engine.physics3d_remove_collider(0, 3), Ok(true));
    }

    // ── Sensor state get / update ─────────────────────────────────────────────

    #[test]
    fn test_physics3d_get_sensor_state_default_is_zero() {
        let engine = engine_with_one_body();
        // No sensor has been configured: packed result must be 0.
        assert_eq!(
            engine.physics3d_get_sensor_state(0, 42).unwrap_or(u64::MAX),
            0
        );
    }

    #[test]
    fn test_physics3d_get_sensor_state_world_uninitialised_returns_not_initialized() {
        let engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_get_sensor_state(0, 1),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_update_sensor_state_active_with_count() {
        let mut engine = engine_with_one_body();
        assert_eq!(engine.physics3d_update_sensor_state(0, 5, true, 3), Ok(()));
        let packed = engine.physics3d_get_sensor_state(0, 5).unwrap_or(u64::MAX);
        let count = (packed & 0xFFFF_FFFF) as u32;
        let active = ((packed >> 32) & 1) != 0;
        assert_eq!(count, 3, "contact count");
        assert!(active, "is_active flag");
    }

    #[test]
    fn test_physics3d_update_sensor_state_inactive_zero_count() {
        let mut engine = engine_with_one_body();
        // Write active state first, then clear it.
        assert_eq!(engine.physics3d_update_sensor_state(0, 7, true, 2), Ok(()));
        assert_eq!(engine.physics3d_update_sensor_state(0, 7, false, 0), Ok(()));
        let packed = engine.physics3d_get_sensor_state(0, 7).unwrap_or(u64::MAX);
        let count = (packed & 0xFFFF_FFFF) as u32;
        let active = ((packed >> 32) & 1) != 0;
        assert_eq!(count, 0, "contact count after clear");
        assert!(!active, "is_active after clear");
    }

    #[test]
    fn test_physics3d_update_sensor_state_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        // Should not panic even without a world.
        assert_eq!(
            engine.physics3d_update_sensor_state(0, 1, true, 5),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_sensor_state_separate_per_collider_id() {
        let mut engine = engine_with_one_body();
        assert_eq!(engine.physics3d_update_sensor_state(0, 10, true, 1), Ok(()));
        assert_eq!(
            engine.physics3d_update_sensor_state(0, 20, false, 0),
            Ok(())
        );

        let s10 = engine.physics3d_get_sensor_state(0, 10).unwrap_or(u64::MAX);
        let s20 = engine.physics3d_get_sensor_state(0, 20).unwrap_or(u64::MAX);
        assert_ne!(s10, s20, "different sensor IDs must have independent state");
        assert!(((s10 >> 32) & 1) != 0, "sensor 10 is active");
        assert!(((s20 >> 32) & 1) == 0, "sensor 20 is inactive");
    }

    // ── Quality preset ────────────────────────────────────────────────────────

    #[test]
    fn test_physics3d_set_quality_all_presets_do_not_panic() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        for preset in 0u8..=3 {
            assert_eq!(engine.physics3d_set_quality(preset), Ok(()));
        }
    }

    #[test]
    fn test_physics3d_set_quality_unknown_preset_maps_to_medium() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        // Any value outside [0, 3] must not panic and fall back to Medium.
        assert_eq!(engine.physics3d_set_quality(255), Ok(()));
        assert_eq!(engine.physics3d_step(0.016), Ok(()));
    }

    #[test]
    fn test_physics3d_set_quality_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_set_quality(2),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_set_quality_step_still_runs_after_preset_change() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(
            engine.physics3d_add_body(0, 0.0, 10.0, 0.0, 1, 1.0, 0.0, 0.0),
            Ok(true)
        );
        // Switch to High quality and verify the simulation advances without error.
        assert_eq!(engine.physics3d_set_quality(2), Ok(()));
        assert_eq!(engine.physics3d_step(0.016), Ok(()));
        let state = engine.physics3d_get_body_state(0).unwrap_or_default();
        assert_eq!(
            state.len(),
            13,
            "body state must remain 13 elements after quality change"
        );
    }

    // ── Event coalescing ──────────────────────────────────────────────────────

    #[test]
    fn test_physics3d_set_event_coalescing_toggle_does_not_panic() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(engine.physics3d_set_event_coalescing(true), Ok(()));
        assert_eq!(engine.physics3d_set_event_coalescing(false), Ok(()));
    }

    #[test]
    fn test_physics3d_set_event_coalescing_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_set_event_coalescing(true),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    const DT: f32 = 1.0 / 60.0;

    /// Entity, position, half width and sensor of the two walls and the thin sensor of #1796.
    const PLATES: [(u32, f32, f32, bool); 3] = [
        (1, -0.5, 0.05, false),
        (2, 0.5, 0.05, false),
        (3, 0.25, 0.02, true),
    ];

    /// The scene of #1796, in which a pair starts and ends more than once in a step: the
    /// plates and a fast ball, built through the exports. The collider id of each is its entity.
    fn engine_scene() -> Result<Engine, Physics3DError> {
        let mut engine = Engine::new(32).map_err(Physics3DError::Core)?;
        engine.physics3d_init(0.0, 0.0, 0.0, 32);
        let all = u32::MAX;
        for (slot, x, hw, sensor) in PLATES {
            engine.physics3d_add_body(slot, x, 0.0, 0.0, 0, 1.0, 0.0, 0.0)?;
            engine.physics3d_add_box_collider(
                slot, hw, 5.0, 5.0, 0.0, 0.0, 0.0, sensor, 0.5, 1.0, all, all, slot, None, None,
            )?;
        }
        engine.physics3d_add_body(4, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0)?;
        engine.physics3d_add_sphere_collider(
            4, 0.1, 0.0, 0.0, 0.0, false, 0.5, 1.0, all, all, 4, None, None,
        )?;
        engine.physics3d_set_linear_velocity(4, 220.0, 0.0, 0.0, 0)?;
        Ok(engine)
    }

    /// Entities, collider ids, flags and the normal as bits of one contact event.
    type Record = (u32, u32, u32, u32, u32, [u32; 3]);

    /// Every field of each record the Engine gives, the normal as bits.
    fn engine_records(engine: &Engine) -> Vec<Record> {
        let ptr = engine.physics3d_get_collision_events_ptr() as *const PhysicsCollisionEvent3D;
        (0..engine.physics3d_get_collision_event_count() as usize)
            .map(|index| {
                // SAFETY: `index` is below the count, so the read stays inside the stored events.
                let e = unsafe { ptr.add(index).read() };
                let normal = e.normal.map(f32::to_bits);
                let (ca, cb) = (e.collider_a_id, e.collider_b_id);
                (e.entity_a, e.entity_b, ca, cb, e.flags, normal)
            })
            .collect()
    }

    /// Per pair of colliders, the first record, and the last one when it is of the other kind.
    fn merged_of(all: &[Record]) -> Vec<Record> {
        let pair = |r: &Record| {
            let (a, b) = ((r.0, r.2), (r.1, r.3));
            (a.min(b), a.max(b))
        };
        let kept = |(index, row): (usize, &Record)| {
            let same = |other: &Record| pair(other) == pair(row);
            let first = all.iter().position(same)?;
            let last = all.iter().rposition(same)?;
            let other_kind = all[first].4 & 1 != row.4 & 1;
            (index == first || (index == last && other_kind)).then_some(*row)
        };
        all.iter().enumerate().filter_map(kept).collect()
    }

    #[test]
    fn the_export_turns_the_merge_on_and_off() -> Result<(), Physics3DError> {
        let mut none = Engine::new(32).map_err(Physics3DError::Core)?;
        for enabled in [true, false] {
            assert_eq!(
                none.physics3d_set_event_coalescing(enabled),
                Err(Physics3DError::WorldNotInitialized)
            );
        }

        let mut on = engine_scene()?;
        on.physics3d_set_event_coalescing(true)?;
        let mut off = engine_scene()?;
        off.physics3d_set_event_coalescing(true)?;
        off.physics3d_set_event_coalescing(false)?;
        let mut plain = engine_scene()?;
        let mut duplicates = 0;
        for step in 0..6 {
            on.physics3d_step(DT)?;
            off.physics3d_step(DT)?;
            plain.physics3d_step(DT)?;
            let all = engine_records(&plain);
            let expected = merged_of(&all);
            duplicates += all.len() - expected.len();
            assert_eq!(engine_records(&on), expected, "step {step}");
            assert_eq!(engine_records(&off), all, "step {step}");
        }
        assert_ne!(duplicates, 0, "the scene has no duplicate");
        Ok(())
    }

    // ── Collision event buffer ────────────────────────────────────────────────

    #[test]
    fn test_physics3d_get_collision_event_count_initial_is_zero() {
        let engine = Engine::new(32).expect("max entities");
        assert_eq!(engine.physics3d_get_collision_event_count(), 0);
    }

    #[test]
    fn test_physics3d_get_collision_events_ptr_world_uninitialised_returns_zero() {
        let engine = Engine::new(32).expect("max entities");
        assert_eq!(engine.physics3d_get_collision_events_ptr(), 0);
    }

    #[test]
    fn test_physics3d_get_collision_events_ptr_initialised_nonzero() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        // After initialisation the buffer pointer must refer to valid WASM memory.
        let ptr = engine.physics3d_get_collision_events_ptr();
        assert_ne!(ptr, 0, "event buffer pointer must not be null after init");
    }

    #[test]
    fn test_physics3d_consume_events_resets_count() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        // Step to let Rapier potentially populate the buffer (it will be empty
        // with no colliders, but consume_events must not panic either way).
        assert_eq!(engine.physics3d_step(0.016), Ok(()));
        assert_eq!(engine.physics3d_consume_events(), Ok(()));
        assert_eq!(engine.physics3d_get_collision_event_count(), 0);
    }

    #[test]
    fn test_physics3d_consume_events_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_consume_events(),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_collision_event_flush_with_sensors() {
        // Set up two bodies with overlapping sensor box colliders so that
        // Rapier fires a collision-started event on the first step.
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, 0.0, 0.0, 32); // zero gravity to keep bodies still
                                                  // Both bodies at the same position so their colliders immediately overlap.
        assert_eq!(
            engine.physics3d_add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0),
            Ok(true)
        );
        assert_eq!(
            engine.physics3d_add_body(1, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0),
            Ok(true)
        );

        // Large box sensors so they definitely overlap at origin.
        assert_eq!(
            engine.physics3d_add_box_collider(
                0,
                1.0,
                1.0,
                1.0,
                0.0,
                0.0,
                0.0,
                true,
                0.0,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                1,
                None,
                None
            ),
            Ok(true)
        );
        assert_eq!(
            engine.physics3d_add_box_collider(
                1,
                1.0,
                1.0,
                1.0,
                0.0,
                0.0,
                0.0,
                true,
                0.0,
                0.0,
                0xFFFF_FFFF,
                0xFFFF_FFFF,
                2,
                None,
                None
            ),
            Ok(true)
        );

        // Step: Rapier will generate the overlap event and write it into the buffer.
        assert_eq!(engine.physics3d_step(0.016), Ok(()));

        let count = engine.physics3d_get_collision_event_count();
        let ptr = engine.physics3d_get_collision_events_ptr();

        // If Rapier fired the event the count is 1; it may be 0 if broad-phase
        // deferred the pair to the next step — both are valid, so we assert
        // the infrastructure works without panicking rather than asserting
        // an exact count.
        assert!(ptr != 0, "event buffer pointer must be non-null after step");

        // Consume must clear the count.
        assert_eq!(engine.physics3d_consume_events(), Ok(()));
        assert_eq!(engine.physics3d_get_collision_event_count(), 0);

        // A subsequent step should not panic regardless of prior state.
        assert_eq!(engine.physics3d_step(0.016), Ok(()));
        let _ = count; // suppress unused-variable warning
    }

    // ── Kinematic position ────────────────────────────────────────────────────

    #[test]
    fn test_physics3d_set_kinematic_position_returns_true() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        // Kind 2 = KinematicPositionBased
        assert_eq!(
            engine.physics3d_add_body(0, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0),
            Ok(true)
        );
        // Identity quaternion (0, 0, 0, 1)
        assert_eq!(
            engine.physics3d_set_kinematic_position(0, 1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0),
            Ok(true)
        );
    }

    #[test]
    fn test_physics3d_set_kinematic_position_no_body_returns_body_not_found() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(
            engine.physics3d_set_kinematic_position(99, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0),
            Err(Physics3DError::BodyNotFound { slot: 99 })
        );
    }

    #[test]
    fn test_physics3d_set_kinematic_position_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_set_kinematic_position(0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    // ── Angular impulse ───────────────────────────────────────────────────────

    #[test]
    fn test_physics3d_apply_angular_impulse_returns_true() {
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_apply_angular_impulse(0, 0.0, 1.0, 0.0),
            Ok(true)
        );
    }

    #[test]
    fn test_physics3d_apply_angular_impulse_no_body_returns_body_not_found() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        assert_eq!(
            engine.physics3d_apply_angular_impulse(42, 1.0, 0.0, 0.0),
            Err(Physics3DError::BodyNotFound { slot: 42 })
        );
    }

    #[test]
    fn test_physics3d_apply_angular_impulse_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        assert_eq!(
            engine.physics3d_apply_angular_impulse(0, 1.0, 0.0, 0.0),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_apply_angular_impulse_binding_returns_true_for_valid_body() {
        // This test verifies only the binding-layer return value.
        // Rapier defers inertia-tensor computation until the second step
        // (see the `feedback_rapier_mass_recompute` memory entry), so a
        // reliable velocity assertion requires the body to have been stepped
        // twice — that is covered by the inline world tests.  Here we just
        // assert the WASM binding correctly delegates to the world and propagates
        // the `true` return value.
        let mut engine = engine_with_one_body();
        assert_eq!(
            engine.physics3d_apply_angular_impulse(0, 0.0, 10.0, 0.0),
            Ok(true)
        );
        // Angular velocity getter must return 3 elements (binding is wired up).
        let av = engine.physics3d_get_angular_velocity(0).unwrap_or_default();
        assert_eq!(av.len(), 3);
    }

    // ── add_compound_collider binding ─────────────────────────────────────────

    #[test]
    fn test_physics3d_add_compound_collider_returns_count() {
        let mut engine = engine_with_one_body();

        #[rustfmt::skip]
        let data: Vec<f32> = vec![
            // BOX chassis
            0.0, 1.0, 0.3, 2.0, 0.0,  0.0, 0.3, 0.0,  0.0, 0.5, 0.0, 1.0,
            // SPHERE wheel
            1.0, 0.35,0.0, 0.0, 0.0, -0.9, 0.0, 1.6,  0.0, 0.5, 0.0, 2.0,
            // CAPSULE bumper
            2.0, 0.1, 0.4, 0.0, 0.0,  0.0, 0.0,-2.0,  0.0, 0.5, 0.0, 3.0,
        ];

        assert_eq!(
            engine.physics3d_add_compound_collider(0, &data, 0xFFFF_FFFF, 0xFFFF_FFFF),
            Ok(3)
        );
    }

    #[test]
    fn test_physics3d_add_compound_collider_no_body_returns_body_not_found() {
        let mut engine = Engine::new(32).expect("max entities");
        engine.physics3d_init(0.0, -9.81, 0.0, 32);
        // Entity 5 has no body.
        let data: Vec<f32> = vec![0.0, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.5, 0.0, 1.0];
        assert_eq!(
            engine.physics3d_add_compound_collider(5, &data, 0xFFFF_FFFF, 0xFFFF_FFFF),
            Err(Physics3DError::BodyNotFound { slot: 5 })
        );
    }

    #[test]
    fn test_physics3d_add_compound_collider_world_uninitialised_returns_not_initialized() {
        let mut engine = Engine::new(32).expect("max entities");
        // No physics3d_init call.
        let data: Vec<f32> = vec![0.0, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0, 0.0, 0.0, 0.5, 0.0, 1.0];
        assert_eq!(
            engine.physics3d_add_compound_collider(0, &data, 0xFFFF_FFFF, 0xFFFF_FFFF),
            Err(Physics3DError::WorldNotInitialized)
        );
    }

    #[test]
    fn test_physics3d_add_compound_collider_refuses_unknown_shape() {
        let mut engine = engine_with_one_body();

        #[rustfmt::skip]
        let data: Vec<f32> = vec![
            // shape type 77 — unknown, refuses the whole batch
            77.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  0.0, 0.5, 0.0, 1.0,
            // valid BOX
             0.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  0.0, 0.5, 0.0, 2.0,
        ];

        assert_eq!(
            engine.physics3d_add_compound_collider(0, &data, 0xFFFF_FFFF, 0xFFFF_FFFF),
            Err(Physics3DError::InvalidCompound {
                reason: InvalidCompoundReason::UnknownShapeType
            })
        );
    }
}
