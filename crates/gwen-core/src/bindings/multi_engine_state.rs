//! Two engines keep separate 3D physics state.

use crate::bindings::Engine;
use crate::physics3d::Physics3DError;

#[test]
fn two_engines_keep_separate_physics_state() {
    let mut engines = Vec::new();
    if let Ok(engine) = Engine::new(16) {
        engines.push(engine);
    }
    if let Ok(engine) = Engine::new(16) {
        engines.push(engine);
    }
    assert_eq!(engines.len(), 2);
    engines[0].physics3d_init(0.0, 0.0, 0.0, 16);
    engines[1].physics3d_init(0.0, 0.0, 0.0, 16);
    let cc_a = engines[0].physics3d_get_cc_sab_ptr();
    let cc_b = engines[1].physics3d_get_cc_sab_ptr();
    assert_ne!(cc_a, 0);
    assert_ne!(cc_a, cc_b);
    let ev_a = engines[0].physics3d_get_collision_events_ptr();
    let ev_b = engines[1].physics3d_get_collision_events_ptr();
    assert_ne!(ev_a, ev_b);
    assert_eq!(engines[0].physics3d_step(1.0 / 60.0), Ok(()));
    assert_eq!(engines[1].physics3d_step(1.0 / 60.0), Ok(()));
    assert_eq!(engines[0].physics3d_get_collision_event_count(), 0);
    assert_eq!(engines[1].physics3d_get_collision_event_count(), 0);

    let cells = vec![0u8; 8];
    assert_eq!(
        engines[0].physics3d_init_navgrid_3d(cells, 2, 2, 2, 1.0, 0.0, 0.0, 0.0),
        Ok(())
    );
    assert_eq!(
        engines[0].physics3d_find_path_3d(0.0, 0.0, 0.0, 1.0, 0.0, 0.0),
        Ok(2)
    );
    assert_eq!(
        engines[1].physics3d_find_path_3d(0.0, 0.0, 0.0, 1.0, 0.0, 0.0),
        Err(Physics3DError::NavGridNotInitialized)
    );
}
