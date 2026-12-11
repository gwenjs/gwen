use super::*;
use crate::physics2d::error::Physics2DError;

fn add_dynamic(world: &mut PhysicsWorld, slot: u32, x: f32) -> Result<u32, Physics2DError> {
    world.add_rigid_body(slot, x, 0.0, BodyType::Dynamic, BodyOptions::default())
}

fn add_offset_box(world: &mut PhysicsWorld, handle: u32) -> Result<(), Physics2DError> {
    let opts = ColliderOptions {
        offset_x: 0.45,
        ..ColliderOptions::default()
    };
    world.add_box_collider(handle, 0.5, 0.5, opts)
}

/// Torque during the steps, plus one impulse that is not at the centre of mass.
fn drive(world: &mut PhysicsWorld, slot: u32) -> Result<(), Physics2DError> {
    let missing = Physics2DError::BodyNotFound { slot };
    let handle = *world.entity_to_body.get(&slot).ok_or(missing)?;
    {
        let body = world.rigid_body_set.get_mut(handle).ok_or(missing)?;
        body.apply_impulse_at_point(Vector::new(0.0, 25.0), Vector::new(1.0, 0.2), true);
    }
    for _ in 0..30 {
        let handle = *world.entity_to_body.get(&slot).ok_or(missing)?;
        {
            let body = world.rigid_body_set.get_mut(handle).ok_or(missing)?;
            body.add_torque(40.0, true);
        }
        world.step(1.0 / 60.0)?;
    }
    Ok(())
}

#[test]
fn locked_angle_stays_zero_under_torque_and_an_off_centre_impulse() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let handle = add_dynamic(&mut world, 1, 0.0)?;
    world.lock_body_rotation(1, true)?;
    add_offset_box(&mut world, handle)?;
    drive(&mut world, 1)?;
    let angle = world
        .get_position(1)
        .ok_or(Physics2DError::BodyNotFound { slot: 1 })?
        .2;
    assert_eq!(angle.abs() < 1.0e-4, true);
    Ok(())
}

#[test]
fn unlocked_angle_changes_under_torque_and_an_off_centre_impulse() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let handle = add_dynamic(&mut world, 1, 0.0)?;
    add_offset_box(&mut world, handle)?;
    drive(&mut world, 1)?;
    let angle = world
        .get_position(1)
        .ok_or(Physics2DError::BodyNotFound { slot: 1 })?
        .2;
    assert_eq!(angle.abs() > 0.05, true);
    Ok(())
}

#[test]
fn lock_of_an_unknown_slot_is_body_not_found() {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    assert_eq!(
        world.lock_body_rotation(4, true),
        Err(Physics2DError::BodyNotFound { slot: 4 })
    );
}

#[test]
fn only_the_locked_body_keeps_a_zero_angle() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let locked_handle = add_dynamic(&mut world, 1, 0.0)?;
    world.lock_body_rotation(1, true)?;
    add_offset_box(&mut world, locked_handle)?;
    let free_handle = add_dynamic(&mut world, 2, 8.0)?;
    add_offset_box(&mut world, free_handle)?;
    drive(&mut world, 1)?;
    drive(&mut world, 2)?;
    let locked_angle = world
        .get_position(1)
        .ok_or(Physics2DError::BodyNotFound { slot: 1 })?
        .2;
    let free_angle = world
        .get_position(2)
        .ok_or(Physics2DError::BodyNotFound { slot: 2 })?
        .2;
    assert_eq!(locked_angle.abs() < 1.0e-4, true);
    assert_eq!(free_angle.abs() > 0.05, true);
    Ok(())
}

/// GWEN clamp at physics2d/world.rs:291, already present before this PR.
///
/// `0` and `16` are stored. `17` and `255` are stored as `16`.
#[test]
fn additional_solver_iterations_cap_at_16() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let cases = [
        (0u32, 0usize, 0usize),
        (1, 16, 16),
        (2, 17, 16),
        (3, 255, 16),
    ];
    for (slot, input, expected) in cases {
        world.add_rigid_body(
            slot,
            slot as f32,
            0.0,
            BodyType::Dynamic,
            BodyOptions {
                additional_solver_iterations: Some(input),
                ..BodyOptions::default()
            },
        )?;
        let handle = world.entity_to_body[&slot];
        let stored = world
            .rigid_body_set
            .get(handle)
            .ok_or(Physics2DError::BodyNotFound { slot })?
            .additional_solver_iterations();
        assert_eq!(stored, expected, "input {input}");
    }
    Ok(())
}

/// Characterisation test of a Rapier 0.36.1 default already true after P-RAP-3a.
///
/// With `max_ccd_substeps` at 0, a fast box with per-body CCD off passes the wall.
#[test]
fn ccd_off_with_zero_substeps_tunnels() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    world.set_quality_preset(QualityPreset::Low);
    world.integration_params.max_ccd_substeps = 0;
    let wall = world.add_rigid_body(2, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
    world.add_box_collider(wall, 0.05, 2.0, ColliderOptions::default())?;
    let box_handle = world.add_rigid_body(
        3,
        -6.0,
        0.0,
        BodyType::Dynamic,
        BodyOptions {
            initial_velocity: (120.0, 0.0),
            ccd_enabled: Some(false),
            ..BodyOptions::default()
        },
    )?;
    world.add_box_collider(box_handle, 0.08, 0.08, ColliderOptions::default())?;
    for _ in 0..24 {
        world.step(1.0 / 120.0)?;
    }
    let (x, _, _) = world
        .get_position(3)
        .ok_or(Physics2DError::BodyNotFound { slot: 3 })?;
    assert_eq!(x > 0.30, true, "x={x}");
    Ok(())
}
