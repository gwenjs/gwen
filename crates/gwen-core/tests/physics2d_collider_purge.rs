//! A removed body leaves no one-way handle behind, by body removal and by chunk unload.
//!
//! Native only. Run with `--features physics2d`.

#![cfg(feature = "physics2d")]

use gwen_core::physics2d::{BodyOptions, BodyType, ColliderOptions, Physics2DError, PhysicsWorld};

#[test]
fn removals_purge_one_way() -> Result<(), Physics2DError> {
    let mut world = PhysicsWorld::new(0.0, 0.0);
    let one_way = ColliderOptions {
        is_one_way: true,
        ..ColliderOptions::default()
    };
    let kept = world.add_rigid_body(1, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
    world.add_box_collider(kept, 1.0, 1.0, one_way)?;
    for _ in 0..1000 {
        let body = world.add_rigid_body(0, 0.0, 0.0, BodyType::Fixed, BodyOptions::default())?;
        world.add_box_collider(body, 1.0, 1.0, one_way)?;
        world.remove_rigid_body(0);
    }
    assert_eq!(world.one_way_colliders.len(), 1, "after body removal");
    for _ in 0..1000 {
        let chunk = world.load_tilemap_chunk_body(7, 0x8000_0007, 0.0, 0.0)?;
        world.add_box_collider(chunk, 1.0, 1.0, one_way)?;
        world.unload_tilemap_chunk_body(7)?;
    }
    assert_eq!(world.one_way_colliders.len(), 1, "after chunk unload");
    Ok(())
}
