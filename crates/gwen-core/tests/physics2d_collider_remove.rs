//! Removal of one collider, and what box and ball still accept.
//!
//! Native only. Run with `--features physics2d`.

#![cfg(feature = "physics2d")]

use gwen_core::physics2d::{
    BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsMaterial, PhysicsWorld,
};

#[test]
fn remove_collider_purges_one_way() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let handle = world.add_rigid_body(0, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
    let one_way = |collider_id| ColliderOptions {
        collider_id,
        is_one_way: true,
        ..ColliderOptions::default()
    };
    world.add_box_collider(handle, 1.0, 1.0, one_way(2))?;
    for _ in 0..1000 {
        world.add_box_collider(handle, 1.0, 1.0, one_way(1))?;
        world.remove_collider(0, 1)?;
    }
    assert_eq!(world.one_way_colliders.len(), 1, "only the kept collider");
    Ok(())
}

#[test]
fn box_and_ball_accept_bad_values() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let handle = world.add_rigid_body(0, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
    let size = 1.0e7 + 1.0;
    let bad = ColliderOptions {
        density: -1.0,
        material: PhysicsMaterial {
            restitution: 0.0,
            friction: f32::NAN,
        },
        ..ColliderOptions::default()
    };
    assert_eq!(world.add_box_collider(handle, size, size, bad), Ok(()));
    assert_eq!(world.add_ball_collider(handle, size, bad), Ok(()));
    Ok(())
}
