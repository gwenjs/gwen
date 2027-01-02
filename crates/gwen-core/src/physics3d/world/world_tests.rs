#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable,
    clippy::todo,
    clippy::unimplemented,
    clippy::bool_assert_comparison,
    reason = "test-only code"
)]
use super::*;
use crate::physics3d::events::MAX_COLLISION_EVENTS_3D;
use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};

// ── Helpers ───────────────────────────────────────────────────────────────

/// Build a world with standard Earth gravity and one dynamic body at origin.
fn world_with_one_dynamic() -> PhysicsWorld3D {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(world.add_body(0, 0.0, 10.0, 0.0, 1, 1.0, 0.0, 0.0));
    world
}

// ── Smoke tests ───────────────────────────────────────────────────────────

#[test]
fn test_physics3d_world_creation() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_eq!(world.gravity.y, -9.81);
}

#[test]
fn test_physics3d_step_executes() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.step(0.016)?;

    Ok(())
}

// ── T1: add / remove / has ────────────────────────────────────────────────

#[test]
fn test_physics3d_add_remove_body_happy_path() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);

    // Adding a new entity succeeds
    assert!(world.add_body(42, 1.0, 2.0, 3.0, 1, 5.0, 0.1, 0.05));
    assert!(world.has_body(42));

    // Removing it succeeds
    assert!(world.remove_body(42));
    assert!(!world.has_body(42));
}

#[test]
fn test_physics3d_add_body_duplicate_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(world.add_body(1, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0));
    // Registering the same entity index again must be rejected
    assert!(!world.add_body(1, 5.0, 5.0, 5.0, 1, 2.0, 0.0, 0.0));
}

#[test]
fn test_physics3d_remove_body_nonexistent_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.remove_body(99));
}

#[test]
fn test_physics3d_add_body_all_kinds() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(world.add_body(0, 0.0, 0.0, 0.0, 0, 0.0, 0.0, 0.0)); // Fixed
    assert!(world.add_body(1, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0)); // Dynamic
    assert!(world.add_body(2, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0)); // Kinematic
}

// ── T1: get / set body state ──────────────────────────────────────────────

#[test]
fn test_physics3d_get_body_state_returns_13_elements() {
    let world = world_with_one_dynamic();
    let state = world.get_body_state(0);
    assert_eq!(state.len(), 13);
}

#[test]
fn test_physics3d_get_body_state_initial_position() {
    let world = world_with_one_dynamic();
    let state = world.get_body_state(0);
    // Position should be approximately (0, 10, 0)
    assert!((state[0] - 0.0).abs() < 1e-5, "px");
    assert!((state[1] - 10.0).abs() < 1e-5, "py");
    assert!((state[2] - 0.0).abs() < 1e-5, "pz");
}

#[test]
fn test_physics3d_get_body_state_identity_quaternion() {
    let world = world_with_one_dynamic();
    let state = world.get_body_state(0);
    // Default orientation is the identity quaternion (0, 0, 0, 1)
    assert!((state[3] - 0.0).abs() < 1e-5, "qx");
    assert!((state[4] - 0.0).abs() < 1e-5, "qy");
    assert!((state[5] - 0.0).abs() < 1e-5, "qz");
    assert!((state[6] - 1.0).abs() < 1e-5, "qw");
}

#[test]
fn test_physics3d_get_body_state_unknown_entity_returns_empty() {
    let world = world_with_one_dynamic();
    assert!(world.get_body_state(999).is_empty());
}

#[test]
fn test_physics3d_set_body_state_updates_position() {
    let mut world = world_with_one_dynamic();
    // Teleport to (5, 20, -3) with identity rotation and zero velocities
    assert!(
        world.set_body_state(0, 5.0, 20.0, -3.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    );
    let state = world.get_body_state(0);
    assert!((state[0] - 5.0).abs() < 1e-4, "px after set");
    assert!((state[1] - 20.0).abs() < 1e-4, "py after set");
    assert!((state[2] - (-3.0)).abs() < 1e-4, "pz after set");
}

#[test]
fn test_physics3d_set_body_state_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(
        !world.set_body_state(7, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    );
}

// ── T1: linear/angular velocity ───────────────────────────────────────────

#[test]
fn test_physics3d_velocities_round_trip() {
    let mut world = world_with_one_dynamic();

    // Linear velocity
    assert!(world.set_linear_velocity(0, 1.0, 2.0, 3.0));
    let lv = world.get_linear_velocity(0);
    assert_eq!(lv.len(), 3);
    assert!((lv[0] - 1.0).abs() < 1e-5);
    assert!((lv[1] - 2.0).abs() < 1e-5);
    assert!((lv[2] - 3.0).abs() < 1e-5);

    // Angular velocity
    assert!(world.set_angular_velocity(0, 0.1, 0.2, 0.3));
    let av = world.get_angular_velocity(0);
    assert_eq!(av.len(), 3);
    assert!((av[0] - 0.1).abs() < 1e-5);
    assert!((av[1] - 0.2).abs() < 1e-5);
    assert!((av[2] - 0.3).abs() < 1e-5);
}

#[test]
fn test_physics3d_velocities_unknown_entity_returns_empty() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(world.get_linear_velocity(0).is_empty());
    assert!(world.get_angular_velocity(0).is_empty());
}

#[test]
fn test_physics3d_set_velocities_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.set_linear_velocity(5, 1.0, 0.0, 0.0));
    assert!(!world.set_angular_velocity(5, 0.0, 1.0, 0.0));
}

// ── T1: apply impulse ─────────────────────────────────────────────────────

#[test]
fn test_physics3d_apply_impulse_changes_velocity() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();

    // Rapier defers mass-property recomputation until the first step — the
    // `LOCAL_MASS_PROPERTIES` change flag set by `additional_mass` on the
    // builder is only processed by the pipeline's `user_changes` pass.
    // A single step here causes that pass to run, giving the body a
    // non-zero `effective_inv_mass` before we apply the impulse.
    world.step(1.0 / 60.0)?;

    // Zero linear velocity on X before the impulse (gravity only affects Y)
    let lv_before = world.get_linear_velocity(0);
    assert!((lv_before[0]).abs() < 1e-5, "initial vx should be zero");

    assert!(world.apply_impulse(0, 10.0, 0.0, 0.0));
    let lv_after = world.get_linear_velocity(0);
    // With mass=1 kg and impulse=10 N·s, vx must be positive.
    assert!(lv_after[0] > 0.0, "impulse should increase vx");

    Ok(())
}

#[test]
fn test_physics3d_apply_impulse_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.apply_impulse(99, 1.0, 0.0, 0.0));
}

// ── T1: body kind ─────────────────────────────────────────────────────────

#[test]
fn test_physics3d_body_kind_round_trip() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0); // Dynamic

    assert_eq!(world.get_body_kind(0), 1); // Dynamic

    assert!(world.set_body_kind(0, 0)); // → Fixed
    assert_eq!(world.get_body_kind(0), 0);

    assert!(world.set_body_kind(0, 2)); // → Kinematic
    assert_eq!(world.get_body_kind(0), 2);
}

#[test]
fn test_physics3d_body_kind_unknown_entity_returns_sentinel() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_eq!(world.get_body_kind(42), 255);
}

#[test]
fn test_physics3d_set_body_kind_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.set_body_kind(7, 1));
}

// ── T1: gravity interaction ───────────────────────────────────────────────

#[test]
fn test_physics3d_dynamic_body_falls_under_gravity() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();
    let initial_state = world.get_body_state(0);
    let initial_y = initial_state[1];

    // Step enough frames to see measurable fall
    for _ in 0..60 {
        world.step(1.0 / 60.0)?;
    }

    let final_state = world.get_body_state(0);
    assert!(final_state[1] < initial_y, "body should fall under gravity");

    Ok(())
}

// ── Collider add/remove cycle ─────────────────────────────────────────────

#[test]
fn test_physics3d_add_box_collider_returns_true_for_valid_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    let ok = world.add_box_collider(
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
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Ok(()));
}

#[test]
fn test_physics3d_add_box_collider_returns_body_not_found_for_unknown_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let ok = world.add_box_collider(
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
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Err(Physics3DError::BodyNotFound { slot: 99 }));
}

#[test]
fn test_physics3d_add_sphere_collider_happy_path() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    let ok = world.add_sphere_collider(
        0,
        0.5,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        2,
    );
    assert_eq!(ok, Ok(()));
}

#[test]
fn test_physics3d_add_capsule_collider_happy_path() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    let ok = world.add_capsule_collider(
        0,
        0.25,
        0.5,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        3,
        None,
    );
    assert_eq!(ok, Ok(()));
}

#[test]
fn test_physics3d_remove_collider_happy_path() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    assert_eq!(
        world.add_box_collider(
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
            u32::MAX,
            u32::MAX,
            7,
        ),
        Ok(())
    );

    assert_eq!(world.remove_collider(0, 7), Ok(()));
}

#[test]
fn test_physics3d_remove_collider_unknown_returns_collider_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    assert_eq!(
        world.remove_collider(0, 999),
        Err(Physics3DError::ColliderNotFound {
            slot: 0,
            collider_id: 999
        })
    );
}

#[test]
fn test_physics3d_remove_body_cleans_collider_map() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    assert_eq!(
        world.add_box_collider(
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
            u32::MAX,
            u32::MAX,
            1,
        ),
        Ok(())
    );

    world.remove_body(0);

    // The collider_handles map should no longer contain this entry.
    assert_eq!(world.collider_handles.len(), 0);
}

#[test]
fn test_physics3d_add_multiple_collider_types_same_body() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    assert_eq!(
        world.add_box_collider(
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
            u32::MAX,
            u32::MAX,
            1,
        ),
        Ok(())
    );
    assert_eq!(
        world.add_sphere_collider(
            0,
            0.3,
            0.0,
            1.0,
            0.0,
            false,
            0.5,
            0.0,
            u32::MAX,
            u32::MAX,
            2,
        ),
        Ok(())
    );
    assert_eq!(
        world.add_capsule_collider(
            0,
            0.2,
            0.4,
            0.0,
            -1.0,
            0.0,
            false,
            0.5,
            0.0,
            u32::MAX,
            u32::MAX,
            3,
            None,
        ),
        Ok(())
    );

    assert_eq!(world.collider_handles.len(), 3);
}

// ── Sensor state tracking ─────────────────────────────────────────────────

#[test]
fn test_physics3d_sensor_state_defaults_to_zero() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // No sensor registered → packed u64 should be 0.
    assert_eq!(world.get_sensor_state(0, 42), 0);
}

#[test]
fn test_physics3d_update_sensor_state_round_trip() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.update_sensor_state(5, 10, true, 3);

    let packed = world.get_sensor_state(5, 10);
    let contact_count = (packed & 0xffff_ffff) as u32;
    let is_active = (packed >> 32) != 0;

    assert_eq!(contact_count, 3);
    assert!(is_active);
}

#[test]
fn test_physics3d_update_sensor_state_inactive() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.update_sensor_state(0, 0, false, 0);

    let packed = world.get_sensor_state(0, 0);
    assert_eq!(packed, 0);
}

#[test]
fn test_physics3d_remove_body_clears_sensor_state() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(1, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    world.update_sensor_state(1, 5, true, 2);

    world.remove_body(1);

    // Sensor state should be gone after body removal.
    assert_eq!(world.get_sensor_state(1, 5), 0);
}

// ── Quality preset application ────────────────────────────────────────────

#[test]
fn test_physics3d_quality_preset_low_sets_min_iterations() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.set_quality(0); // Low
    assert_eq!(
        world.integration_params.num_solver_iterations, 2,
        "Low preset should set 2 solver iterations"
    );
    assert_eq!(
        world
            .integration_params
            .num_internal_stabilization_iterations,
        1
    );
    assert_eq!(world.integration_params.max_ccd_substeps, 1);
}

#[test]
fn test_physics3d_quality_preset_medium() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.set_quality(1); // Medium
    assert_eq!(world.integration_params.num_solver_iterations, 4);
    assert_eq!(
        world
            .integration_params
            .num_internal_stabilization_iterations,
        2
    );
}

#[test]
fn test_physics3d_quality_preset_high() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.set_quality(2); // High
    assert_eq!(world.integration_params.num_solver_iterations, 8);
    assert_eq!(
        world
            .integration_params
            .num_internal_stabilization_iterations,
        3
    );
    assert_eq!(world.integration_params.max_ccd_substeps, 2);
}

#[test]
fn test_physics3d_quality_preset_esport() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.set_quality(3); // Esport
    assert_eq!(world.integration_params.num_solver_iterations, 10);
    assert_eq!(
        world
            .integration_params
            .num_internal_stabilization_iterations,
        4
    );
    assert_eq!(world.integration_params.max_ccd_substeps, 4);
}

#[test]
fn test_physics3d_quality_unknown_preset_falls_back_to_medium() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.set_quality(200); // Unknown
    assert_eq!(world.integration_params.num_solver_iterations, 4);
}

// ── Event coalescing flag ─────────────────────────────────────────────────

#[test]
fn test_physics3d_event_coalescing_toggle() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_eq!(world.collision_events.merge.is_on(), false);
    world.set_event_coalescing(true);
    assert_eq!(world.collision_events.merge.is_on(), true);
    world.set_event_coalescing(false);
    assert_eq!(world.collision_events.merge.is_on(), false);
}

// ── Collision event buffer ────────────────────────────────────────────────

#[test]
fn test_physics3d_event_count_zero_after_step_no_bodies() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.step(1.0 / 60.0)?;
    // No bodies → no events.
    assert_eq!(world.get_collision_event_count(), 0);

    Ok(())
}

#[test]
fn test_physics3d_consume_events_clears_count() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.step(1.0 / 60.0)?;
    world.consume_events();
    assert_eq!(world.get_collision_event_count(), 0);

    Ok(())
}

#[test]
fn test_physics3d_events_ptr_is_non_null() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_ne!(world.get_collision_events_ptr(), 0);
}

// ── Kinematic position ────────────────────────────────────────────────────

#[test]
fn test_physics3d_set_kinematic_position_returns_true() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0); // Kinematic

    assert!(world.set_kinematic_position(0, 5.0, 3.0, 1.0, 0.0, 0.0, 0.0, 1.0,));
}

#[test]
fn test_physics3d_set_kinematic_position_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.set_kinematic_position(99, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0,));
}

// ── Angular impulse ───────────────────────────────────────────────────────

#[test]
fn test_physics3d_apply_angular_impulse_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.apply_angular_impulse(77, 0.0, 1.0, 0.0));
}

#[test]
fn test_physics3d_apply_angular_impulse_changes_angular_velocity() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();
    // A box collider is required so Rapier can derive a non-zero inertia
    // tensor; without a shape, additional_mass() only sets translational
    // mass and apply_torque_impulse() has no effect.
    assert_eq!(
        world.add_box_collider(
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
            u32::MAX,
            u32::MAX,
            99,
        ),
        Ok(())
    );
    // Step once to initialise mass properties (same requirement as linear impulse).
    world.step(1.0 / 60.0)?;

    let av_before = world.get_angular_velocity(0);
    assert!(
        (av_before[1]).abs() < 1e-5,
        "initial angular vy should be zero"
    );

    assert!(world.apply_angular_impulse(0, 0.0, 5.0, 0.0));
    let av_after = world.get_angular_velocity(0);
    assert!(
        av_after[1] > 0.0,
        "angular impulse should increase angular vy"
    );

    Ok(())
}

#[test]
fn test_physics3d_add_heightfield_collider_happy_path() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // body_kind 1 = Fixed
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    // 3×3 grid — flat terrain at y = 0
    let heights = [0.0f32; 9];
    let ok = world.add_heightfield_collider(
        0,
        &heights,
        3,
        3,
        10.0,
        1.0,
        10.0,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        42,
    );
    assert_eq!(ok, Ok(()));
    assert!(world.collider_handles.contains_key(&(0, 42)));
}

#[test]
fn test_physics3d_add_heightfield_collider_wrong_size_returns_sample_count_error() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    // 8 elements but rows=3 cols=3 requires 9 — must fail
    let heights = [0.0f32; 8];
    let ok = world.add_heightfield_collider(
        0,
        &heights,
        3,
        3,
        10.0,
        1.0,
        10.0,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::HeightfieldSampleCount
        })
    );
    assert_eq!(world.collider_handles.len(), 0);
}

#[test]
fn test_physics3d_update_heightfield_collider_replaces_old() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    let flat = [0.0f32; 9];
    assert_eq!(
        world.add_heightfield_collider(
            0,
            &flat,
            3,
            3,
            10.0,
            1.0,
            10.0,
            0.5,
            0.0,
            u32::MAX,
            u32::MAX,
            99,
        ),
        Ok(())
    );
    assert!(world.collider_handles.contains_key(&(0, 99)));

    // Raise the centre cell
    let mut updated = [0.0f32; 9];
    updated[4] = 5.0;
    let ok = world.update_heightfield_collider(
        0,
        99,
        &updated,
        3,
        3,
        10.0,
        1.0,
        10.0,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    assert_eq!(ok, Ok(()));
    // collider_id 99 must still be present after the rebuild
    assert!(world.collider_handles.contains_key(&(0, 99)));
}

#[test]
fn test_physics3d_add_heightfield_collider_no_body_returns_body_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // No body registered for entity 7
    let heights = [0.0f32; 4];
    let ok = world.add_heightfield_collider(
        7,
        &heights,
        2,
        2,
        4.0,
        1.0,
        4.0,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Err(Physics3DError::BodyNotFound { slot: 7 }));
}

// ─── add_mesh_collider ────────────────────────────────────────────────────

#[test]
fn test_physics3d_add_mesh_collider_returns_true_for_valid_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    // A single triangle
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let idxs: &[u32] = &[0, 1, 2];
    let ok = world.add_mesh_collider(
        0,
        verts,
        idxs,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Ok(()));
}

#[test]
fn test_physics3d_add_mesh_collider_returns_body_not_found_for_unknown_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let idxs: &[u32] = &[0, 1, 2];
    let ok = world.add_mesh_collider(
        99,
        verts,
        idxs,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Err(Physics3DError::BodyNotFound { slot: 99 }));
}

#[test]
fn test_physics3d_add_mesh_collider_returns_mesh_empty_for_empty_vertices() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    let ok = world.add_mesh_collider(
        0,
        &[],
        &[0, 1, 2],
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::MeshEmpty
        })
    );
}

#[test]
fn test_physics3d_add_mesh_collider_returns_mesh_empty_for_empty_indices() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let ok = world.add_mesh_collider(
        0,
        verts,
        &[],
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::MeshEmpty
        })
    );
}

#[test]
fn test_physics3d_add_mesh_collider_registers_in_collider_handles() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let idxs: &[u32] = &[0, 1, 2];
    assert_eq!(
        world.add_mesh_collider(
            0,
            verts,
            idxs,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            u32::MAX,
            u32::MAX,
            7,
        ),
        Ok(())
    );
    assert!(world.collider_handles.contains_key(&(0, 7)));
}

// ─── rebuild_mesh_collider ────────────────────────────────────────────────

#[test]
fn test_rebuild_mesh_collider_replaces_existing() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.0, 0.0);

    // Simple triangle mesh (one triangle).
    let verts_a: Vec<f32> = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let idxs_a: Vec<u32> = vec![0, 1, 2];
    assert_eq!(
        world.add_mesh_collider(
            0,
            &verts_a,
            &idxs_a,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            0xFFFF_FFFF,
            0xFFFF_FFFF,
            10
        ),
        Ok(())
    );
    assert_eq!(world.collider_handles.len(), 1);

    // Rebuild with a slightly different triangle.
    let verts_b: Vec<f32> = vec![0.0, 0.0, 0.0, 2.0, 0.0, 0.0, 0.0, 2.0, 0.0];
    let idxs_b: Vec<u32> = vec![0, 1, 2];
    assert_eq!(
        world.rebuild_mesh_collider(
            0,
            10,
            &verts_b,
            &idxs_b,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            0xFFFF_FFFF,
            0xFFFF_FFFF
        ),
        Ok(())
    );

    // Still exactly one collider handle — old one removed, new one inserted.
    assert_eq!(world.collider_handles.len(), 1);
}

#[test]
fn test_rebuild_mesh_collider_inserts_when_missing() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.0, 0.0);

    // No collider registered yet — rebuild should insert a fresh one.
    let verts: Vec<f32> = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let idxs: Vec<u32> = vec![0, 1, 2];
    assert_eq!(
        world.rebuild_mesh_collider(
            0,
            99,
            &verts,
            &idxs,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            0xFFFF_FFFF,
            0xFFFF_FFFF
        ),
        Ok(())
    );
    assert_eq!(world.collider_handles.len(), 1);
}

#[test]
fn test_rebuild_mesh_collider_returns_body_not_found_for_unknown_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // Entity 999 has no body registered.
    let verts: Vec<f32> = vec![0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let idxs: Vec<u32> = vec![0, 1, 2];
    assert_eq!(
        world.rebuild_mesh_collider(
            999,
            1,
            &verts,
            &idxs,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            0xFFFF_FFFF,
            0xFFFF_FFFF
        ),
        Err(Physics3DError::BodyNotFound { slot: 999 })
    );
}

// ─── add_convex_collider ──────────────────────────────────────────────────

#[test]
fn test_physics3d_add_convex_collider_returns_true_for_valid_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    // Tetrahedron
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    let ok = world.add_convex_collider(
        0,
        verts,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        1.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Ok(()));
}

#[test]
fn test_physics3d_add_convex_collider_returns_body_not_found_for_unknown_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    let ok = world.add_convex_collider(
        42,
        verts,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        1.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(ok, Err(Physics3DError::BodyNotFound { slot: 42 }));
}

#[test]
fn test_physics3d_add_convex_collider_returns_too_few_points_for_empty_vertices() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    let ok = world.add_convex_collider(
        0,
        &[],
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        1.0,
        u32::MAX,
        u32::MAX,
        1,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::ConvexTooFewPoints
        })
    );
}

#[test]
fn test_physics3d_add_convex_collider_registers_in_collider_handles() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    let verts: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    assert_eq!(
        world.add_convex_collider(
            0,
            verts,
            0.0,
            0.0,
            0.0,
            false,
            0.5,
            0.0,
            1.0,
            u32::MAX,
            u32::MAX,
            5,
        ),
        Ok(())
    );
    assert!(world.collider_handles.contains_key(&(0, 5)));
}

#[test]
fn test_physics3d_add_convex_collider_two_points_is_refused() {
    // Only 2 points: fewer than the 4 a hull needs.
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    let verts: &[f32] = &[0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
    let ok = world.add_convex_collider(
        0,
        verts,
        0.0,
        0.0,
        0.0,
        false,
        0.5,
        0.0,
        1.0,
        u32::MAX,
        u32::MAX,
        3,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::InvalidShape {
            reason: InvalidShapeReason::ConvexTooFewPoints
        })
    );
    assert_eq!(world.collider_handles.len(), 0);
}

// ─── bulk_add_static_boxes ────────────────────────────────────────────────

#[test]
fn test_physics3d_bulk_add_static_boxes_returns_n_on_success() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[10, 11, 12];
    let positions: &[f32] = &[0.0, 0.0, 0.0, 5.0, 0.0, 0.0, 10.0, 0.0, 0.0];
    let half_extents: &[f32] = &[0.5, 0.5, 0.5]; // uniform
    let n = world.bulk_add_static_boxes(
        indices,
        positions,
        half_extents,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    assert_eq!(n, Ok(3));
}

#[test]
fn test_physics3d_bulk_add_static_boxes_registers_entity_handles() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[20, 21];
    let positions: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let half_extents: &[f32] = &[0.5, 0.5, 0.5];
    assert_eq!(
        world.bulk_add_static_boxes(
            indices,
            positions,
            half_extents,
            0.5,
            0.0,
            u32::MAX,
            u32::MAX,
        ),
        Ok(2)
    );
    assert!(world.entity_handles.contains_key(&20));
    assert!(world.entity_handles.contains_key(&21));
}

#[test]
fn test_physics3d_bulk_add_static_boxes_registers_collider_handles() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[30, 31];
    let positions: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let half_extents: &[f32] = &[0.5, 0.5, 0.5];
    assert_eq!(
        world.bulk_add_static_boxes(
            indices,
            positions,
            half_extents,
            0.5,
            0.0,
            u32::MAX,
            u32::MAX,
        ),
        Ok(2)
    );
    // collider_id is always 0 for bulk-spawned boxes
    assert!(world.collider_handles.contains_key(&(30, 0)));
    assert!(world.collider_handles.contains_key(&(31, 0)));
}

#[test]
fn test_physics3d_bulk_add_static_boxes_per_entity_half_extents() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[40, 41];
    let positions: &[f32] = &[0.0, 0.0, 0.0, 5.0, 0.0, 0.0];
    // Per-entity half extents: entity 40 → 0.5,0.5,0.5; entity 41 → 1.0,2.0,3.0
    let half_extents: &[f32] = &[0.5, 0.5, 0.5, 1.0, 2.0, 3.0];
    let n = world.bulk_add_static_boxes(
        indices,
        positions,
        half_extents,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    assert_eq!(n, Ok(2));
    assert!(world.entity_handles.contains_key(&40));
    assert!(world.entity_handles.contains_key(&41));
}

#[test]
fn test_physics3d_bulk_add_static_boxes_empty_indices_returns_zero() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let n = world.bulk_add_static_boxes(&[], &[], &[0.5, 0.5, 0.5], 0.5, 0.0, u32::MAX, u32::MAX);
    assert_eq!(n, Ok(0));
}

#[test]
fn test_physics3d_bulk_add_static_boxes_wrong_positions_buffer_returns_mismatch() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[10, 11, 12];
    // Positions buffer too short: 6 floats instead of 9 (3 boxes × 3 coords)
    let positions: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let half_extents: &[f32] = &[0.5, 0.5, 0.5]; // uniform
    let n = world.bulk_add_static_boxes(
        indices,
        positions,
        half_extents,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    assert_eq!(
        n,
        Err(Physics3DError::BufferLengthMismatch {
            buffer: "positions",
            expected: 9,
            actual: 6
        })
    );
    assert_eq!(world.entity_handles.len(), 0);
}

#[test]
fn test_physics3d_bulk_add_static_boxes_wrong_extents_buffer_returns_mismatch() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[20, 21];
    let positions: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    // Per-entity extents but buffer too short: 4 floats instead of 6 (2 boxes × 3 coords)
    // Length != 3, so treated as per-entity mode, but too short
    let half_extents: &[f32] = &[0.5, 0.5, 0.5, 0.5];
    let n = world.bulk_add_static_boxes(
        indices,
        positions,
        half_extents,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    assert_eq!(
        n,
        Err(Physics3DError::BufferLengthMismatch {
            buffer: "half_extents",
            expected: 6,
            actual: 4
        })
    );
    assert_eq!(world.entity_handles.len(), 0);
}

#[test]
fn test_physics3d_bulk_add_static_boxes_correct_buffer_succeeds() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let indices: &[u32] = &[40, 41, 42];
    // Correct position buffer: 9 floats for 3 boxes
    let positions: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 2.0, 0.0, 0.0];
    let half_extents: &[f32] = &[0.5, 0.5, 0.5]; // uniform
    let n = world.bulk_add_static_boxes(
        indices,
        positions,
        half_extents,
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    // Should succeed and add 3 bodies
    assert_eq!(n, Ok(3));
}

#[test]
fn test_physics3d_bulk_add_static_boxes_registers_handle_to_entity() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let positions: &[f32] = &[0.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    assert_eq!(
        world.bulk_add_static_boxes(
            &[50, 51],
            positions,
            &[0.5, 0.5, 0.5],
            0.5,
            0.0,
            u32::MAX,
            u32::MAX
        ),
        Ok(2)
    );
    let reverse: Vec<Option<u32>> = [50u32, 51]
        .iter()
        .map(|slot| {
            world
                .entity_handles
                .get(slot)
                .and_then(|handle| world.handle_to_entity.get(handle))
                .copied()
        })
        .collect();
    assert_eq!(reverse, vec![Some(50), Some(51)]);
    assert_eq!(world.handle_to_entity.len(), 2);
}

#[test]
fn test_physics3d_bulk_add_static_boxes_on_registered_slot_changes_nothing() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(60, 1.0, 2.0, 3.0, 1, 1.0, 0.0, 0.0);
    let handle = world.entity_handles.get(&60).copied();
    let result = world.bulk_add_static_boxes(
        &[61, 60],
        &[0.0; 6],
        &[0.5, 0.5, 0.5],
        0.5,
        0.0,
        u32::MAX,
        u32::MAX,
    );
    assert_eq!(result, Err(Physics3DError::BodyAlreadyExists { slot: 60 }));
    assert_eq!(world.entity_handles.get(&60).copied(), handle);
    assert_eq!(world.entity_handles.len(), 1);
    assert_eq!(world.handle_to_entity.len(), 1);
    assert_eq!(world.collider_handles.len(), 0);
    assert_eq!(world.rigid_body_set.len(), 1);
}

// ── add_compound_collider ─────────────────────────────────────────────────

#[test]
fn test_add_compound_collider_three_boxes_returns_3() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    // Three BOX shapes encoded as 3 × 12 floats
    #[rustfmt::skip]
    let data: Vec<f32> = vec![
        // shape, p0,  p1,  p2,  p3,  ox,  oy,  oz,  sensor, friction, rest, id
        0.0, 1.0, 0.3, 2.0, 0.0,  0.0, 0.3, 0.0,  0.0, 0.5, 0.0, 1.0, // chassis box
        0.0, 0.35,0.35,0.35,0.0, -0.9, 0.0, 1.6,  0.0, 0.5, 0.0, 2.0, // wheel FL
        0.0, 0.35,0.35,0.35,0.0,  0.9, 0.0, 1.6,  0.0, 0.5, 0.0, 3.0, // wheel FR
    ];

    let count = world.add_compound_collider(0, &data, u32::MAX, u32::MAX);
    assert_eq!(count, Ok(3));
    assert_eq!(world.collider_handles.len(), 3);
}

#[test]
fn test_add_compound_collider_mixed_shapes_returns_3() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    #[rustfmt::skip]
    let data: Vec<f32> = vec![
        // BOX (type 0)
        0.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  0.0, 0.5, 0.0, 10.0,
        // SPHERE (type 1)
        1.0, 0.4, 0.0, 0.0, 0.0,  0.0, 1.0, 0.0,  0.0, 0.5, 0.0, 11.0,
        // CAPSULE (type 2)
        2.0, 0.25,0.5, 0.0, 0.0,  0.0,-1.0, 0.0,  0.0, 0.5, 0.0, 12.0,
    ];

    let count = world.add_compound_collider(0, &data, u32::MAX, u32::MAX);
    assert_eq!(count, Ok(3));
    assert_eq!(world.collider_handles.len(), 3);
}

#[test]
fn test_add_compound_collider_unknown_entity_returns_body_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // No body registered at entity 99.
    #[rustfmt::skip]
    let data: Vec<f32> = vec![
        0.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  0.0, 0.5, 0.0, 1.0,
    ];
    assert_eq!(
        world.add_compound_collider(99, &data, u32::MAX, u32::MAX),
        Err(Physics3DError::BodyNotFound { slot: 99 })
    );
}

#[test]
fn test_add_compound_collider_empty_buffer_returns_zero() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    assert_eq!(
        world.add_compound_collider(0, &[], u32::MAX, u32::MAX),
        Ok(0)
    );
}

#[test]
fn test_add_compound_collider_misaligned_buffer_returns_invalid_compound() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    // 11 floats — not a multiple of 12
    let data = vec![0.0f32; 11];
    assert_eq!(
        world.add_compound_collider(0, &data, u32::MAX, u32::MAX),
        Err(Physics3DError::InvalidCompound {
            reason: InvalidCompoundReason::LengthNotMultipleOfStride
        })
    );
    assert_eq!(world.collider_handles.len(), 0);
}

#[test]
fn test_add_compound_collider_unknown_shape_type_is_refused_and_inserts_nothing() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    #[rustfmt::skip]
    let data: Vec<f32> = vec![
        // shape type 99 — unknown, refuses the whole batch
        99.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  0.0, 0.5, 0.0, 1.0,
        // valid BOX
         0.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  0.0, 0.5, 0.0, 2.0,
    ];

    // The valid box is not inserted either.
    assert_eq!(
        world.add_compound_collider(0, &data, u32::MAX, u32::MAX),
        Err(Physics3DError::InvalidCompound {
            reason: InvalidCompoundReason::UnknownShapeType
        })
    );
    assert_eq!(world.collider_handles.len(), 0);
}

#[test]
fn test_add_compound_collider_sensor_shape_tracked() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);

    #[rustfmt::skip]
    let data: Vec<f32> = vec![
        // is_sensor = 1.0
        0.0, 0.5, 0.5, 0.5, 0.0,  0.0, 0.0, 0.0,  1.0, 0.5, 0.0, 5.0,
    ];
    assert_eq!(
        world.add_compound_collider(0, &data, u32::MAX, u32::MAX),
        Ok(1)
    );
}

// ─── load_bvh_collider ────────────────────────────────────────────────────

/// Helper: build a minimal valid GBVH buffer (2-triangle quad mesh).
fn make_simple_trimesh_bytes() -> Result<Vec<u8>, String> {
    use rapier3d::geometry::TriMesh;
    let verts = vec![
        Vector::new(0.0f32, 0.0, 0.0),
        Vector::new(1.0, 0.0, 0.0),
        Vector::new(0.0, 1.0, 0.0),
        Vector::new(1.0, 1.0, 0.0),
    ];
    let idxs = vec![[0u32, 1, 2], [1, 3, 2]];
    let trimesh =
        TriMesh::new(verts, idxs).map_err(|err| format!("TriMesh build failed: {err}"))?;
    let bvh = bincode::serde::encode_to_vec(&trimesh, bincode::config::standard()).unwrap();
    let (major, minor) = crate::physics3d::RAPIER_VERSION;
    let mut out = b"GBVH".to_vec();
    out.extend_from_slice(&major.to_le_bytes());
    out.extend_from_slice(&minor.to_le_bytes());
    out.extend_from_slice(&bvh);
    Ok(out)
}

#[test]
fn test_load_bvh_collider_success() -> Result<(), String> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.1, 0.1);
    let bytes = make_simple_trimesh_bytes()?;
    assert_eq!(
        world.load_bvh_collider(0, &bytes, 0.0, 0.0, 0.0, false, 0.5, 0.0, 0xFFFF, 0xFFFF, 1),
        Ok(())
    );
    assert!(world.collider_handles.contains_key(&(0, 1)));
    Ok(())
}

#[test]
fn test_load_bvh_collider_bad_magic_is_refused() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.1, 0.1);
    let ok = world.load_bvh_collider(
        0, &[0u8; 8], 0.0, 0.0, 0.0, false, 0.5, 0.0, 0xFFFF, 0xFFFF, 1,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::BvhLoadFailed {
            reason: BvhLoadReason::BadMagic
        })
    );
}

#[test]
fn test_load_bvh_collider_version_mismatch_is_refused() -> Result<(), String> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.1, 0.1);
    let mut bytes = make_simple_trimesh_bytes()?;
    let minor = crate::physics3d::RAPIER_VERSION.1.wrapping_add(1);
    bytes[6..8].copy_from_slice(&minor.to_le_bytes());
    let ok = world.load_bvh_collider(0, &bytes, 0.0, 0.0, 0.0, false, 0.5, 0.0, 0xFFFF, 0xFFFF, 1);
    assert_eq!(
        ok,
        Err(Physics3DError::BvhLoadFailed {
            reason: BvhLoadReason::VersionMismatch
        })
    );
    Ok(())
}

#[test]
fn test_load_bvh_collider_too_short_is_refused() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.1, 0.1);
    let ok = world.load_bvh_collider(
        0, &[0u8; 4], 0.0, 0.0, 0.0, false, 0.5, 0.0, 0xFFFF, 0xFFFF, 1,
    );
    assert_eq!(
        ok,
        Err(Physics3DError::BvhLoadFailed {
            reason: BvhLoadReason::TooShort
        })
    );
}

#[test]
fn test_load_bvh_collider_no_body_returns_body_not_found() -> Result<(), String> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let bytes = make_simple_trimesh_bytes()?;
    let ok = world.load_bvh_collider(
        99, &bytes, 0.0, 0.0, 0.0, false, 0.5, 0.0, 0xFFFF, 0xFFFF, 1,
    );
    assert_eq!(ok, Err(Physics3DError::BodyNotFound { slot: 99 }));
    Ok(())
}

// ── T2: bulk kinematic integration ──────────────────────────────────────────

#[test]
fn test_bulk_step_kinematics_3d_integrates_positions() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert!(world.add_body(0, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0));
    assert!(world.add_body(1, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0));
    let slots = [0u32, 1u32];
    let vx = [1.0f32, 0.0f32];
    let vy = [0.0f32, 2.0f32];
    let vz = [0.0f32, 0.0f32];
    let n = world.bulk_step_kinematics(&slots, &vx, &vy, &vz, 1.0);
    assert_eq!(n, Ok(2));

    // Verify positions changed after simulation step
    world.step(1.0 / 60.0)?;
    let state0 = world.get_body_state(0);
    let state1 = world.get_body_state(1);

    // Entity 0: vx=1.0, dt=1.0, expected x ≈ 1.0
    assert!(
        (state0[0] - 1.0).abs() < 1e-4,
        "entity 0 should move 1.0 on X"
    );

    // Entity 1: vy=2.0, dt=1.0, expected y ≈ 2.0
    assert!(
        (state1[1] - 2.0).abs() < 1e-4,
        "entity 1 should move 2.0 on Y"
    );

    Ok(())
}

#[test]
fn test_bulk_step_kinematic_rotations_3d_integrates_orientations() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert!(world.add_body(0, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0));

    let slots = [0u32];
    let wx = [0.0f32];
    let wy = [1.0f32]; // 1 rad/s around Y
    let wz = [0.0f32];

    let state_before = world.get_body_state(0);
    let qw_before = state_before[6]; // w component of quaternion at index 6

    let n = world.bulk_step_kinematic_rotations(&slots, &wx, &wy, &wz, 1.0);
    assert_eq!(n, Ok(1));

    // Verify quaternion changed after simulation step
    world.step(1.0 / 60.0)?;
    let state_after = world.get_body_state(0);
    let qw_after = state_after[6];

    // Quaternion w component should have changed due to rotation
    assert!(
        (qw_after - qw_before).abs() > 1e-5,
        "quaternion w component should change with rotation"
    );

    Ok(())
}

#[test]
fn test_bulk_step_kinematics_3d_unknown_entity_skipped() {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // entity 0 exists, entity 999 does not
    assert!(world.add_body(0, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0));
    let slots = [0u32, 999u32];
    let vx = [1.0f32, 1.0f32];
    let vy = [0.0f32, 0.0f32];
    let vz = [0.0f32, 0.0f32];
    let n = world.bulk_step_kinematics(&slots, &vx, &vy, &vz, 1.0);
    assert_eq!(n, Ok(1), "only 1 of 2 bodies exists");
}

#[test]
fn test_bulk_step_kinematics_3d_mismatched_arrays_are_refused() {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert!(world.add_body(0, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0));
    assert!(world.add_body(1, 0.0, 0.0, 0.0, 2, 0.0, 0.0, 0.0));
    // slots has 2, but vx/vy/vz only have 1 — refused before any body moves
    let slots = [0u32, 1u32];
    let vx = [1.0f32];
    let vy = [0.0f32];
    let vz = [0.0f32];
    let n = world.bulk_step_kinematics(&slots, &vx, &vy, &vz, 1.0);
    assert_eq!(
        n,
        Err(Physics3DError::BufferLengthMismatch {
            buffer: "vx",
            expected: 2,
            actual: 1
        })
    );
}

// ── RFC-09: forces, torques, gravity scale, axis locks, sleep ─────────────

#[test]
fn test_rfc09_add_force_changes_linear_velocity() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();
    // Step once so Rapier initialises mass properties from the builder flags.
    world.step(1.0 / 60.0)?;

    let vx_before = world.get_linear_velocity(0)[0];
    assert!(vx_before.abs() < 1e-5, "initial vx should be ~zero");

    assert!(world.add_force(0, 1000.0, 0.0, 0.0));
    world.step(1.0 / 60.0)?;

    let vx_after = world.get_linear_velocity(0)[0];
    assert!(vx_after > 0.0, "add_force should accelerate body along X");

    Ok(())
}

#[test]
fn test_rfc09_add_torque_changes_angular_velocity() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();
    // A collider is needed for Rapier to derive a non-zero inertia tensor.
    assert_eq!(
        world.add_box_collider(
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
            u32::MAX,
            u32::MAX,
            99,
        ),
        Ok(())
    );
    world.step(1.0 / 60.0)?;

    let ay_before = world.get_angular_velocity(0)[1];
    assert!(ay_before.abs() < 1e-5, "initial angular vy should be ~zero");

    assert!(world.add_torque(0, 0.0, 1000.0, 0.0));
    world.step(1.0 / 60.0)?;

    let ay_after = world.get_angular_velocity(0)[1];
    assert!(
        ay_after > 0.0,
        "add_torque should increase angular velocity about Y"
    );

    Ok(())
}

#[test]
fn test_rfc09_add_force_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.add_force(99, 1.0, 0.0, 0.0));
}

#[test]
fn test_rfc09_set_get_gravity_scale_roundtrip() {
    let mut world = world_with_one_dynamic();
    assert!(world.set_gravity_scale(0, 2.5));
    let got = world.get_gravity_scale(0);
    assert!(
        (got - 2.5).abs() < 1e-6,
        "gravity scale should roundtrip to 2.5, got {got}"
    );
}

#[test]
fn test_rfc09_set_gravity_scale_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.set_gravity_scale(42, 0.0));
}

#[test]
fn test_rfc09_lock_translations_x_prevents_x_movement() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();
    world.step(1.0 / 60.0)?;

    assert!(world.lock_translations(0, true, false, false));
    // Apply a strong force along X and step.
    assert!(world.add_force(0, 10_000.0, 0.0, 0.0));
    world.step(1.0 / 60.0)?;

    let vx = world.get_linear_velocity(0)[0];
    assert!(
        vx.abs() < 1e-4,
        "locked X translation should keep vx ~zero, got {vx}"
    );

    Ok(())
}

#[test]
fn test_rfc09_lock_rotations_y_prevents_y_rotation() -> Result<(), Physics3DError> {
    let mut world = world_with_one_dynamic();
    assert_eq!(
        world.add_box_collider(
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
            u32::MAX,
            u32::MAX,
            99,
        ),
        Ok(())
    );
    world.step(1.0 / 60.0)?;

    assert!(world.lock_rotations(0, false, true, false));
    assert!(world.add_torque(0, 0.0, 10_000.0, 0.0));
    world.step(1.0 / 60.0)?;

    let ay = world.get_angular_velocity(0)[1];
    assert!(
        ay.abs() < 1e-4,
        "locked Y rotation should keep angular vy ~zero, got {ay}"
    );

    Ok(())
}

#[test]
fn test_rfc09_set_body_sleeping_true_then_is_sleeping() {
    let mut world = world_with_one_dynamic();
    assert!(world.set_body_sleeping(0, true));
    assert!(
        world.is_body_sleeping(0),
        "body should report sleeping after set_body_sleeping(true)"
    );
}

#[test]
fn test_rfc09_wake_all_wakes_sleeping_body() {
    let mut world = world_with_one_dynamic();
    assert!(world.set_body_sleeping(0, true));
    assert!(
        world.is_body_sleeping(0),
        "precondition: body must be asleep"
    );
    world.wake_all();
    assert!(
        !world.is_body_sleeping(0),
        "wake_all should wake the sleeping body"
    );
}

#[test]
fn test_rfc09_is_body_sleeping_unknown_entity_returns_false() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.is_body_sleeping(77));
}

// ── RFC-08: Joints ────────────────────────────────────────────────────────

fn make_two_body_world() -> (PhysicsWorld3D, u32, u32) {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    world.add_body(1, 1.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
    (world, 0, 1)
}

#[test]
fn test_rfc08_add_fixed_joint_returns_valid_id() {
    let (mut world, a, b) = make_two_body_world();
    let id = world.add_fixed_joint(a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    assert_eq!(
        id,
        Ok(0),
        "add_fixed_joint should return the first joint ID"
    );
}

#[test]
fn test_rfc08_add_fixed_joint_missing_entity_returns_body_not_found() {
    let (mut world, a, _) = make_two_body_world();
    let id = world.add_fixed_joint(a, 99, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    assert_eq!(id, Err(Physics3DError::BodyNotFound { slot: 99 }));
}

#[test]
fn test_rfc08_add_revolute_joint_returns_valid_id() {
    let (mut world, a, b) = make_two_body_world();
    let id = world.add_revolute_joint(
        a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, false, 0.0, 0.0,
    );
    assert_eq!(id, Ok(0));
}

#[test]
fn test_rfc08_add_prismatic_joint_returns_valid_id() {
    let (mut world, a, b) = make_two_body_world();
    let id = world.add_prismatic_joint(
        a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, false, 0.0, 0.0,
    );
    assert_eq!(id, Ok(0));
}

#[test]
fn test_rfc08_add_ball_joint_returns_valid_id() {
    let (mut world, a, b) = make_two_body_world();
    let id = world.add_ball_joint(a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    assert_eq!(id, Ok(0));
}

#[test]
fn test_rfc08_add_spring_joint_returns_valid_id() {
    let (mut world, a, b) = make_two_body_world();
    let id = world.add_spring_joint(a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 100.0, 1.0);
    assert_eq!(id, Ok(0));
}

#[test]
fn test_rfc08_remove_joint_returns_ok() {
    let (mut world, a, b) = make_two_body_world();
    assert_eq!(
        world.add_fixed_joint(a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0),
        Ok(0)
    );
    assert_eq!(world.remove_joint(0), Ok(()));
}

#[test]
fn test_rfc08_remove_joint_unknown_id_returns_joint_not_found() {
    let (mut world, _, _) = make_two_body_world();
    assert_eq!(
        world.remove_joint(9999),
        Err(Physics3DError::JointNotFound { joint_id: 9999 })
    );
}

#[test]
fn test_rfc08_set_joint_motor_velocity_unknown_returns_joint_not_found() {
    let (mut world, _, _) = make_two_body_world();
    assert_eq!(
        world.set_joint_motor_velocity(9999, 1.0, 100.0),
        Err(Physics3DError::JointNotFound { joint_id: 9999 })
    );
}

#[test]
fn test_rfc08_set_joint_enabled_false_then_re_enable() {
    let (mut world, a, b) = make_two_body_world();
    assert_eq!(
        world.add_revolute_joint(
            a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, false, 0.0, 0.0,
        ),
        Ok(0)
    );
    assert_eq!(world.set_joint_enabled(0, false), Ok(()));
    assert_eq!(world.set_joint_enabled(0, true), Ok(()));
}

#[test]
fn test_rfc08_remove_body_cleans_up_joint() {
    let (mut world, a, b) = make_two_body_world();
    assert_eq!(
        world.add_fixed_joint(a, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0),
        Ok(0)
    );
    // Removing body A should evict the joint from the map.
    assert!(world.remove_body(a));
    // The joint handle is now stale; remove_joint should report it unknown.
    assert_eq!(
        world.remove_joint(0),
        Err(Physics3DError::JointNotFound { joint_id: 0 }),
        "joint map should be cleaned up after remove_body"
    );
}

// ── RFC-07: Spatial queries ───────────────────────────────────────────────

/// Helper: build a world with a fixed body and box collider at origin.
fn world_with_box_at_origin() -> Result<PhysicsWorld3D, Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.0, 0.0); // Fixed
    assert_eq!(
        world.add_box_collider(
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
        ),
        Ok(())
    );
    world.step(1.0 / 60.0)?; // populates query_pipeline
    Ok(world)
}

#[test]
fn test_rfc07_cast_ray_hits_box_collider() -> Result<(), Physics3DError> {
    let world = world_with_box_at_origin()?;
    // Ray from (0, 5, 0) aimed downward at the box at origin.
    let result = world.cast_ray(
        0.0,
        5.0,
        0.0,
        0.0,
        -1.0,
        0.0,
        20.0,
        0xFFFF_FFFF,
        0xFFFF_FFFF,
        true,
        u32::MAX,
    );
    assert_eq!(result.len(), 9, "hit should produce 9 floats");
    assert_eq!(result[0], 1.0, "hit flag should be 1.0");
    assert_eq!(result[1], 0.0, "entity_index should be 0");
    // Distance from y=5 to y=0.5 (top of box half=0.5) is 4.5
    assert!(
        (result[2] - 4.5).abs() < 1e-3,
        "toi should be ~4.5, got {}",
        result[2]
    );
    Ok(())
}

#[test]
fn test_rfc07_cast_ray_misses_returns_zero() -> Result<(), Physics3DError> {
    let world = world_with_box_at_origin()?;
    // Ray aimed away from all bodies.
    let result = world.cast_ray(
        0.0,
        5.0,
        0.0,
        0.0,
        1.0,
        0.0, // pointing upward, away from box
        20.0,
        0xFFFF_FFFF,
        0xFFFF_FFFF,
        true,
        u32::MAX,
    );
    assert_eq!(result, vec![0.0], "miss should return [0.0]");
    Ok(())
}

#[test]
fn test_rfc07_cast_ray_no_query_pipeline_update_returns_miss() {
    // Build a world but do NOT call step() — query_pipeline is empty.
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.0, 0.0);
    assert_eq!(
        world.add_box_collider(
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
        ),
        Ok(())
    );
    // query_pipeline never updated → ray misses.
    let result = world.cast_ray(
        0.0,
        5.0,
        0.0,
        0.0,
        -1.0,
        0.0,
        20.0,
        0xFFFF_FFFF,
        0xFFFF_FFFF,
        true,
        u32::MAX,
    );
    assert_eq!(
        result,
        vec![0.0],
        "without step(), query_pipeline is empty → miss"
    );
}

#[test]
fn test_rfc07_project_point_onto_box() -> Result<(), Physics3DError> {
    let world = world_with_box_at_origin()?;
    // Point just above the top face of the box (top face at y=0.5).
    let result = world.project_point(0.0, 2.0, 0.0, 0xFFFF_FFFF, 0xFFFF_FFFF, false);
    assert_eq!(result.len(), 6, "hit should produce 6 floats");
    assert_eq!(result[0], 1.0, "hit flag should be 1.0");
    assert_eq!(result[1], 0.0, "entity_index should be 0");
    // Projected y should be at top of box = 0.5
    assert!(
        (result[3] - 0.5).abs() < 1e-3,
        "projected y should be ~0.5, got {}",
        result[3]
    );
    assert_eq!(result[5], 0.0, "point above box is not inside");
    Ok(())
}

#[test]
fn test_rfc07_project_point_miss_empty_world() {
    let world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    let result = world.project_point(0.0, 0.0, 0.0, 0xFFFF_FFFF, 0xFFFF_FFFF, false);
    assert_eq!(result, vec![0.0], "empty world should miss");
}

#[test]
fn test_rfc07_cast_shape_hits_box() -> Result<(), Physics3DError> {
    let world = world_with_box_at_origin()?;
    // Cast a ball (r=0.1) from (0,5,0) downward toward the box at origin.
    let result = world.cast_shape(
        0.0,
        5.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0, // identity rotation
        0.0,
        -1.0,
        0.0, // direction
        1,
        0.1,
        0.0,
        0.0, // ball, radius=0.1
        20.0,
        0xFFFF_FFFF,
        0xFFFF_FFFF,
        u32::MAX,
    );
    assert_eq!(result.len(), 15, "hit should produce 15 floats");
    assert_eq!(result[0], 1.0, "hit flag should be 1.0");
    assert_eq!(result[1], 0.0, "entity_index should be 0");
    // toi: distance from y=5 to y=0.5+0.1=0.6 is 4.4
    assert!(result[2] > 0.0, "toi should be positive, got {}", result[2]);
    Ok(())
}

/// `(0,0,0,2)` is the same rotation as `(0,0,0,1)` after `normalize`.
/// The cuboid cast from `y = 2` and the cuboid beside the ball both change
/// when that call is absent.
#[test]
fn a_non_unit_query_rotation_matches_the_unit_rotation() -> Result<(), Physics3DError> {
    let world = world_with_box_at_origin()?;
    let cast = |rot_w: f32| {
        world.cast_shape(
            0.0,
            2.0,
            0.0,
            0.0,
            0.0,
            0.0,
            rot_w,
            0.0,
            -1.0,
            0.0,
            0,
            0.2,
            0.2,
            0.2,
            10.0,
            0xFFFF_FFFF,
            0xFFFF_FFFF,
            u32::MAX,
        )
    };
    let unit_cast = cast(1.0);
    assert_eq!(unit_cast.first().copied(), Some(1.0));
    assert_eq!(cast(2.0), unit_cast);

    let mut ball_world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert_eq!(
        ball_world.add_body(0, 0.0, 0.0, 0.0, 0, 1.0, 0.0, 0.0),
        true
    );
    ball_world.add_sphere_collider(
        0,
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
    )?;
    ball_world.step(1.0 / 60.0)?;
    let overlap = |rot_w: f32| {
        let mut hits = [u32::MAX; 4];
        let count = ball_world.overlap_shape(
            0.6,
            0.0,
            0.0,
            0.0,
            0.0,
            0.0,
            rot_w,
            0,
            0.2,
            0.2,
            0.2,
            0xFFFF_FFFF,
            0xFFFF_FFFF,
            &mut hits,
            u32::MAX,
        );
        (count, hits)
    };
    let unit_overlap = overlap(1.0);
    assert_eq!(unit_overlap.0, 1);
    assert_eq!(overlap(2.0), unit_overlap);
    Ok(())
}

#[test]
fn test_rfc07_cast_shape_misses_empty_world() {
    let world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    let result = world.cast_shape(
        0.0,
        5.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        0.0,
        -1.0,
        0.0,
        1,
        0.1,
        0.0,
        0.0,
        20.0,
        0xFFFF_FFFF,
        0xFFFF_FFFF,
        u32::MAX,
    );
    assert_eq!(result, vec![0.0], "empty world should miss");
}

#[test]
fn test_rfc07_overlap_shape_empty_world_returns_zero() {
    let world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let mut buf = [0u32; 16];
    let count = world.overlap_shape(
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
        1,
        100.0,
        0.0,
        0.0,
        0xFFFF_FFFF,
        0xFFFF_FFFF,
        &mut buf,
        u32::MAX,
    );
    assert_eq!(count, 0);
}

// ── RFC-09D: Character Controller ─────────────────────────────────────────

/// Build a minimal world with a kinematic body and a ball collider at the origin.
fn world_with_kinematic_body() -> PhysicsWorld3D {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    let body = RigidBodyBuilder::kinematic_position_based().build();
    let handle = world.rigid_body_set.insert(body);
    world.entity_handles.insert(0, handle);
    let collider = ColliderBuilder::ball(0.5).build();
    world
        .collider_set
        .insert_with_parent(collider, handle, &mut world.rigid_body_set);
    world
}

#[test]
fn test_rfc09d_add_character_controller_returns_compact_slot() {
    let mut world = world_with_kinematic_body();
    let slot = world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true);
    assert_eq!(slot, Ok(0), "first CC should get compact slot 0");
}

#[test]
fn test_rfc09d_add_character_controller_unknown_entity_returns_body_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    // Entity 99 has no registered body.
    let result = world.add_character_controller(99, 0.35, 45.0, 0.02, 0.2, true, true);
    assert_eq!(result, Err(Physics3DError::BodyNotFound { slot: 99 }));
}

#[test]
fn test_rfc09d_add_character_controller_stores_controller() {
    let mut world = world_with_kinematic_body();
    assert_eq!(
        world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true),
        Ok(0)
    );
    assert_eq!(
        world.cc_controllers.len(),
        1,
        "one controller should be stored"
    );
}

#[test]
fn test_rfc09d_remove_character_controller_cleans_up() {
    let mut world = world_with_kinematic_body();
    assert_eq!(
        world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true),
        Ok(0)
    );
    assert!(
        !world.cc_controllers.is_empty(),
        "controller should exist before removal"
    );
    assert_eq!(world.remove_character_controller(0), Ok(()));
    assert!(
        world.cc_controllers.is_empty(),
        "cc_controllers should be empty after removal"
    );
    assert!(
        world.cc_slot_indices.is_empty(),
        "cc_slot_indices should be empty after removal"
    );
}

#[test]
fn test_rfc09d_character_controller_move_unknown_entity_returns_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_eq!(
        world.character_controller_move(42, 0.0, -1.0, 0.0, 1.0 / 60.0),
        Err(Physics3DError::CharacterControllerNotFound { slot: 42 })
    );
}

#[test]
fn test_rfc09d_character_controller_move_applies_translation() -> Result<(), Physics3DError> {
    let mut world = world_with_kinematic_body();
    assert_eq!(
        world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true),
        Ok(0)
    );

    // Step once to populate the query pipeline.
    world.step(1.0 / 60.0)?;

    // Record initial y position.
    let handle = *world.entity_handles.get(&0).unwrap();
    let initial_y = world
        .rigid_body_set
        .get(handle)
        .unwrap()
        .position()
        .translation
        .y;

    // Move downward; the character should have a next-position applied.
    assert_eq!(
        world.character_controller_move(0, 0.0, -1.0, 0.0, 1.0 / 60.0),
        Ok(())
    );

    // After set_next_kinematic_position the next position is stored but the
    // current position updates on the following step.  We read the next
    // position directly from the body's predicted position.
    let body = world.rigid_body_set.get(handle).unwrap();
    let next_y = body.next_position().translation.y;
    assert!(
        next_y < initial_y,
        "next_y ({next_y}) should be below initial_y ({initial_y}) after downward move"
    );

    Ok(())
}

// ── Gap 2: set_body_solver_iterations ────────────────────────────────────

#[test]
fn test_rfc_set_body_solver_iterations_unknown_entity_returns_false() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert!(!world.set_body_solver_iterations(99, 2));
}

#[test]
fn test_rfc_set_body_solver_iterations_known_entity_returns_true() {
    let mut world = world_with_one_dynamic();
    assert!(world.set_body_solver_iterations(0, 1));
}

// ── Gap 3: CC SAB buffer — void move, buffer writes ──────────────────────

#[test]
fn test_rfc_character_controller_move_no_cc_returns_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_eq!(
        world.character_controller_move(0, 0.0, -1.0, 0.0, 1.0 / 60.0),
        Err(Physics3DError::CharacterControllerNotFound { slot: 0 })
    );
}

#[test]
fn test_rfc_character_controller_move_no_entity_returns_not_found() {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);
    assert_eq!(
        world.character_controller_move(42, 0.0, -1.0, 0.0, 1.0 / 60.0),
        Err(Physics3DError::CharacterControllerNotFound { slot: 42 })
    );
}

#[test]
fn test_rfc_character_controller_move_writes_no_hit_sentinel_to_sab() -> Result<(), Physics3DError>
{
    let mut world = world_with_kinematic_body();
    assert_eq!(
        world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true),
        Ok(0)
    );
    world.step(1.0 / 60.0)?;
    // Move in empty scene — no floor, so not grounded.
    assert_eq!(
        world.character_controller_move(0, 0.0, -5.0, 0.0, 1.0 / 60.0),
        Ok(())
    );
    // Slot 0: grounded flag must be 0.0
    let grounded = world.cc_state[0];
    assert_eq!(grounded, 0.0_f32, "no-hit sentinel must set grounded=0.0");

    Ok(())
}

#[test]
fn test_rfc_character_controller_move_grounded_flag() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, -9.81, 0.0);

    // Add a kinematic body for the character (kind 3 = KinematicPositionBased).
    assert!(world.add_body(0, 0.0, 2.0, 0.0, 3, 1.0, 0.0, 0.0));
    let h = world.entity_handles[&0];
    let col = rapier3d::prelude::ColliderBuilder::capsule_y(0.5, 0.3).build();
    world
        .collider_set
        .insert_with_parent(col, h, &mut world.rigid_body_set);
    assert_eq!(
        world.add_character_controller(0, 0.35, 45.0, 0.02, 0.2, true, true),
        Ok(0)
    );

    // Add a static floor at y ≈ 0 so the character can land.
    let floor = rapier3d::prelude::ColliderBuilder::cuboid(5.0, 0.1, 5.0)
        .translation(Vector::new(0.0, -0.1, 0.0))
        .build();
    world.collider_set.insert(floor);

    // Warm up the query pipeline.
    world.step(1.0 / 60.0)?;

    // Drive the character downward for up to 120 frames; verify no panic.
    for _ in 0..120 {
        assert_eq!(
            world.character_controller_move(0, 0.0, -5.0, 0.0, 1.0 / 60.0),
            Ok(())
        );
        world.step(1.0 / 60.0)?;
    }
    // Grounded flag is 0.0 or 1.0 — just verify no panic and valid float.
    let grounded = world.cc_state[0];
    assert!(
        grounded == 0.0 || grounded == 1.0,
        "grounded must be 0.0 or 1.0"
    );

    Ok(())
}

fn insert_ball(set: &mut ColliderSet, entity: u32, collider_id: u32) -> ColliderHandle {
    set.insert(
        ColliderBuilder::ball(0.5)
            .user_data(pack_user_data(entity, collider_id))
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

fn feed(
    collector: &EventCollector3D,
    colliders: &ColliderSet,
    event: CollisionEvent,
    times: usize,
) {
    let bodies = RigidBodySet::new();
    for _ in 0..times {
        collector.handle_collision_event(&bodies, colliders, event, None);
    }
}

fn event_at(buf: &CollisionEventBuffer3D, index: usize) -> PhysicsCollisionEvent3D {
    assert_eq!(usize::from(index < buf.len()), 1);
    buf.get(index)
}

/// A solid pair with no contact pair has no manifold: its normal is the axis of the boxes.
#[test]
fn no_manifold_reads_the_box_axis() {
    let mut set = ColliderSet::new();
    let mut at = |entity: u32, x: f32| {
        let cube = ColliderBuilder::cuboid(0.5, 0.5, 0.5).translation(Vector::new(x, 0.0, 0.0));
        set.insert(cube.user_data(pack_user_data(entity, 0)).build())
    };
    let (left, right) = (at(1, 0.0), at(2, 0.9));
    let mut buf = CollisionEventBuffer3D::new();
    for (one, two) in [(left, right), (right, left)] {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(one, two), 1);
    }
    assert_eq!(event_at(&buf, 0).normal, [1.0, 0.0, 0.0]);
    assert_eq!(event_at(&buf, 1).normal, [-1.0, 0.0, 0.0]);
}

#[test]
fn collector_stops_at_the_event_cap() {
    let mut buf = CollisionEventBuffer3D::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    let event = started(h1, h2);
    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, event, 0);
    }
    assert_eq!(buf.len(), 0);

    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, event, MAX_COLLISION_EVENTS_3D);
    }
    assert_eq!(buf.len(), MAX_COLLISION_EVENTS_3D);

    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, event, 1);
    }
    assert_eq!(buf.len(), MAX_COLLISION_EVENTS_3D);

    buf.clear();
    assert_eq!(buf.len(), 0);
}

#[test]
fn two_collectors_write_only_their_own_buffer() {
    let mut buf_a = CollisionEventBuffer3D::new();
    let mut buf_b = CollisionEventBuffer3D::new();
    let (set_a, a1, a2) = collider_pair(1, 7, 2, 8);
    let (set_b, b1, b2) = collider_pair(3, 9, 4, 10);
    {
        let collector_a = EventCollector3D {
            buf: Mutex::new(&mut buf_a),
        };
        let collector_b = EventCollector3D {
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
    let mut buf = CollisionEventBuffer3D::new();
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
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(stale, kept), 1);
    }
    assert_eq!(buf.len(), 0);
    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(tomb, kept), 1);
    }
    assert_eq!(buf.len(), 0);
    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(kept, stale), 1);
    }
    assert_eq!(buf.len(), 0);
    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(kept, tomb), 1);
    }
    assert_eq!(buf.len(), 0);
}

#[test]
fn collector_writes_flag_0_for_a_stopped_event() {
    let mut buf = CollisionEventBuffer3D::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    {
        let collector = EventCollector3D {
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
    let mut buf = CollisionEventBuffer3D::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    {
        let collector = EventCollector3D {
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
    let mut buf = CollisionEventBuffer3D::new();
    let (set, h1, h2) = collider_pair(1, COLLIDER_ID_ABSENT, 2, 8);
    {
        let collector = EventCollector3D {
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
        let collector = EventCollector3D {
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
fn collector_stores_a_collider_id_above_16_bits_whole() {
    let mut buf = CollisionEventBuffer3D::new();
    let (set, h1, h2) = collider_pair(1, 70_000, 2, 8);
    {
        let collector = EventCollector3D {
            buf: Mutex::new(&mut buf),
        };
        feed(&collector, &set, started(h1, h2), 1);
    }
    assert_eq!(buf.len(), 1);
    let ev = event_at(&buf, 0);
    assert_eq!(ev.collider_a_id, 70_000);
    assert_eq!(ev.collider_b_id, 8);
    assert_eq!(ev.entity_a, 1);
    assert_eq!(ev.entity_b, 2);
}

#[test]
fn collector_keeps_collecting_after_a_poisoned_lock() {
    let mut buf = CollisionEventBuffer3D::new();
    let (set, h1, h2) = collider_pair(1, 7, 2, 8);
    {
        let collector = EventCollector3D {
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

#[test]
fn removed_colliders_are_forgotten_3d() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    // Neither body touches anything: no event reads what is remembered.
    for (slot, x) in [(0, 0.0), (1, 9.0)] {
        let added = world.add_body(slot, x, 0.0, 0.0, 1, 1.0, 0.0, 0.0);
        assert_eq!(u8::from(added), 1);
        let all = u32::MAX;
        world.add_sphere_collider(slot, 1.0, 0.0, 0.0, 0.0, false, 0.5, 0.0, all, all, 3)?;
    }
    world.remove_body(0);
    world.remove_collider(1, 3)?;
    assert_eq!(world.collision_events.removed.len(), 2);
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_events.removed.len(), 0);
    Ok(())
}

/// `0` and `16` are stored. `17` and `255` are stored as `16`.
#[test]
fn set_body_solver_iterations_caps_at_16() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert_eq!(world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0), true);
    let cases = [(0u32, 0usize), (16, 16), (17, 16), (255, 16)];
    for (input, expected) in cases {
        assert_eq!(world.set_body_solver_iterations(0, input), true);
        let handle = world.entity_handles[&0];
        let stored = world
            .rigid_body_set
            .get(handle)
            .ok_or(Physics3DError::BodyNotFound { slot: 0 })?
            .additional_solver_iterations();
        assert_eq!(stored, expected, "input {input}");
    }
    Ok(())
}

// ── Refused events ────────────────────────────────────────────────────────

fn push_events(world: &mut PhysicsWorld3D, count: usize) {
    for _ in 0..count {
        world
            .collision_events
            .push(PhysicsCollisionEvent3D::default());
    }
}

#[test]
fn a_full_buffer_counts_the_events_it_refuses_until_consume() {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert_eq!(world.collision_events.dropped, 0);
    push_events(&mut world, MAX_COLLISION_EVENTS_3D);
    assert_eq!(world.collision_events.dropped, 0);
    push_events(&mut world, 1);
    assert_eq!(world.collision_events.dropped, 1);
    assert_eq!(world.get_collision_event_count(), 1024);
    world.consume_events();
    assert_eq!(world.collision_events.dropped, 0);
}

#[test]
fn a_step_resets_the_refused_count() -> Result<(), Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    push_events(&mut world, MAX_COLLISION_EVENTS_3D + 1);
    world.step(1.0 / 60.0)?;
    assert_eq!(world.collision_events.dropped, 0);
    Ok(())
}

#[test]
fn the_refused_count_follows_1024_records_of_32_bytes() {
    assert_eq!(std::mem::offset_of!(CollisionEventBuffer3D, events), 0);
    assert_eq!(
        std::mem::offset_of!(CollisionEventBuffer3D, dropped),
        1024 * 32
    );
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    push_events(&mut world, MAX_COLLISION_EVENTS_3D);
    assert_eq!(world.collision_events.dropped, 0);
    push_events(&mut world, 1);
    assert_eq!(world.collision_events.dropped, 1);
}

// ── Forces hold for one step ──────────────────────────────────────────────

const STEP: f32 = 1.0 / 60.0;

/// Linear velocity, then angular velocity.
type Velocities = [f32; 6];

#[derive(Debug, Clone, Copy)]
enum Push {
    Force,
    Torque,
    AtPoint,
}

const PUSHES: [Push; 3] = [Push::Force, Push::Torque, Push::AtPoint];

/// A dynamic box in slot 0, without gravity or damping: only a call moves it.
fn world_with_a_box() -> Result<PhysicsWorld3D, Physics3DError> {
    let mut world = PhysicsWorld3D::new(0.0, 0.0, 0.0);
    assert_eq!(world.add_body(0, 0.0, 0.0, 0.0, 1, 1.0, 0.0, 0.0), true);
    world.add_box_collider(
        0,
        0.5,
        0.5,
        0.5,
        0.0,
        0.0,
        0.0,
        false,
        0.0,
        0.0,
        u32::MAX,
        u32::MAX,
        1,
    )?;
    Ok(world)
}

/// One call on slot 0. The point is one metre above where the body is now.
fn push(world: &mut PhysicsWorld3D, kind: Push) -> bool {
    match kind {
        Push::Force => world.add_force(0, 10.0, 0.0, 0.0),
        Push::Torque => world.add_torque(0, 0.0, 10.0, 0.0),
        Push::AtPoint => {
            let at = world.get_body_state(0);
            world.add_force_at_point(0, 10.0, 0.0, 0.0, at[0], at[1] + 1.0, at[2])
        }
    }
}

fn velocities(world: &PhysicsWorld3D) -> Velocities {
    let linear = world.get_linear_velocity(0);
    let angular = world.get_angular_velocity(0);
    [
        linear[0], linear[1], linear[2], angular[0], angular[1], angular[2],
    ]
}

/// Whether `actual` is `times` the change `one`, far below one step's change.
fn is_times(actual: Velocities, one: Velocities, times: f32) -> bool {
    actual
        .iter()
        .zip(one)
        .all(|(value, change)| (value - change * times).abs() <= 1.0e-4)
}

/// The change one call gives in one step.
fn one_change(kind: Push) -> Result<Velocities, Physics3DError> {
    let mut world = world_with_a_box()?;
    assert_eq!(push(&mut world, kind), true);
    world.step(STEP)?;
    let change = velocities(&world);
    assert_eq!(
        is_times(change, change, 0.0),
        false,
        "{kind:?} did not push"
    );
    Ok(change)
}

#[test]
fn each_call_holds_one_step() -> Result<(), Physics3DError> {
    for kind in PUSHES {
        let one = one_change(kind)?;
        let mut world = world_with_a_box()?;
        push(&mut world, kind);
        world.step(STEP)?;
        world.step(STEP)?;
        let after = velocities(&world);
        assert_eq!(is_times(after, one, 1.0), true, "{kind:?}: {after:?}");
    }
    Ok(())
}

#[test]
fn a_force_each_step_accelerates_evenly() -> Result<(), Physics3DError> {
    for kind in PUSHES {
        let one = one_change(kind)?;
        let mut world = world_with_a_box()?;
        for step in 1..=5u8 {
            push(&mut world, kind);
            world.step(STEP)?;
            let after = velocities(&world);
            let times = f32::from(step);
            assert_eq!(
                is_times(after, one, times),
                true,
                "{kind:?}, step {step}: {after:?}"
            );
        }
    }
    Ok(())
}

#[test]
fn two_calls_add_up_for_one_step() -> Result<(), Physics3DError> {
    for kind in PUSHES {
        let one = one_change(kind)?;
        let mut world = world_with_a_box()?;
        push(&mut world, kind);
        push(&mut world, kind);
        for step in 1..=2u8 {
            world.step(STEP)?;
            let after = velocities(&world);
            assert_eq!(
                is_times(after, one, 2.0),
                true,
                "{kind:?}, step {step}: {after:?}"
            );
        }
    }
    Ok(())
}

#[test]
fn a_force_waits_for_a_moving_step() -> Result<(), Physics3DError> {
    let one = one_change(Push::Force)?;
    let mut world = world_with_a_box()?;
    push(&mut world, Push::Force);
    for refused in [-1.0, 2.0, f32::NAN, f32::INFINITY] {
        let answer = world.step(refused);
        assert_eq!(
            matches!(answer, Err(Physics3DError::InvalidStepDelta { .. })),
            true,
            "step({refused}) gave {answer:?}"
        );
    }
    world.step(0.0)?;
    assert_eq!(is_times(velocities(&world), one, 0.0), true);
    for step in 1..=2u8 {
        world.step(STEP)?;
        let after = velocities(&world);
        assert_eq!(is_times(after, one, 1.0), true, "step {step}: {after:?}");
    }
    Ok(())
}

#[test]
fn a_force_wakes_a_body_once() -> Result<(), Physics3DError> {
    let one = one_change(Push::Force)?;
    let mut world = world_with_a_box()?;
    world.step(STEP)?;
    assert_eq!(world.set_body_sleeping(0, true), true);
    push(&mut world, Push::Force);
    assert_eq!(world.is_body_sleeping(0), false);
    for step in 1..=2u8 {
        world.step(STEP)?;
        let after = velocities(&world);
        assert_eq!(is_times(after, one, 1.0), true, "step {step}: {after:?}");
    }
    Ok(())
}

#[test]
fn clearing_does_not_wake_a_body() -> Result<(), Physics3DError> {
    let one = one_change(Push::Force)?;
    let mut world = world_with_a_box()?;
    world.step(STEP)?;
    push(&mut world, Push::Force);
    assert_eq!(world.set_body_sleeping(0, true), true);
    world.step(STEP)?;
    assert_eq!(world.is_body_sleeping(0), true, "the step woke the body");
    assert_eq!(world.set_body_sleeping(0, false), true);
    world.step(STEP)?;
    let after = velocities(&world);
    assert_eq!(is_times(after, one, 0.0), true, "woken: {after:?}");
    Ok(())
}

#[test]
fn a_kinematic_turn_drops_forces() -> Result<(), Physics3DError> {
    for kind in PUSHES {
        let one = one_change(kind)?;
        let mut world = world_with_a_box()?;
        push(&mut world, kind);
        assert_eq!(world.set_body_kind(0, 2), true);
        world.step(STEP)?;
        assert_eq!(world.set_body_kind(0, 1), true);
        world.step(STEP)?;
        let after = velocities(&world);
        assert_eq!(is_times(after, one, 0.0), true, "{kind:?}: {after:?}");
        // The body is dynamic again: a new call pushes it.
        push(&mut world, kind);
        world.step(STEP)?;
        let after = velocities(&world);
        assert_eq!(is_times(after, one, 1.0), true, "{kind:?}: {after:?}");
    }
    Ok(())
}
