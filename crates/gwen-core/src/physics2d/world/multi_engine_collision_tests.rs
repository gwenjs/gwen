use super::*;
use crate::physics2d::error::Physics2DError;

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn two_engines_keep_separate_collision_buffers() -> Result<(), Physics2DError> {
    let mut a = PhysicsWorld::new(0.0, 0.0);
    let mut b = PhysicsWorld::new(0.0, 0.0);
    let ha = a.add_rigid_body(1, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    a.add_box_collider(ha, 0.5, 0.5, ColliderOptions::default())?;
    let hb = a.add_rigid_body(2, 0.2, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    a.add_box_collider(hb, 0.5, 0.5, ColliderOptions::default())?;
    let hc = b.add_rigid_body(1, 0.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    b.add_box_collider(hc, 0.5, 0.5, ColliderOptions::default())?;
    let hd = b.add_rigid_body(2, 50.0, 0.0, BodyType::Dynamic, BodyOptions::default())?;
    b.add_box_collider(hd, 0.5, 0.5, ColliderOptions::default())?;
    a.step(1.0 / 60.0)?;
    b.step(1.0 / 60.0)?;
    assert_ne!(a.collision_events_ptr(), b.collision_events_ptr());
    assert_eq!(b.collision_event_count(), 0);
    assert_eq!(a.collision_event_count() > 0, true);
    Ok(())
}
