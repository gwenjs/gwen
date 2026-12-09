//! `EngineCore` keeps the entity and shared-buffer state of one engine, without the
//! JavaScript surface.

use gwen_core::engine::EngineCore;
use gwen_core::CoreError;

const MAX: u32 = 2_000_000;

#[test]
fn new_accepts_one_and_max_and_rejects_zero_and_max_plus_one() {
    let refused = |value: u32| Some(CoreError::InvalidMaxEntities { value, max: MAX });
    assert_eq!(EngineCore::new(0).err(), refused(0));
    assert_eq!(EngineCore::new(MAX + 1).err(), refused(MAX + 1));
    assert_eq!(EngineCore::new(1).err(), None);
    assert_eq!(EngineCore::new(MAX).err(), None);
}

#[test]
fn fresh_core_has_no_generation_and_no_live_entity() -> Result<(), CoreError> {
    let core = EngineCore::new(8)?;
    assert_eq!(core.get_entity_generation(0), u32::MAX);
    assert_eq!(
        core.live_entity(0).err(),
        Some(CoreError::EntityNotAlive { index: 0 })
    );
    assert_eq!([core.is_alive(0, 0)], [false]);
    Ok(())
}

#[test]
fn shared_buffers_zero_size_foreign_free_second_free_and_drop() -> Result<(), CoreError> {
    let mut a = EngineCore::new(8)?;
    let mut b = EngineCore::new(8)?;
    assert_eq!(a.alloc_shared_buffer(0), 0);

    let own = a.alloc_shared_buffer(32);
    let foreign = b.alloc_shared_buffer(64);
    assert_ne!(own, 0);
    assert_ne!(foreign, 0);

    // A pointer of core B is unknown to core A.
    assert_eq!(
        a.free_shared_buffer(foreign, 64),
        Err(CoreError::InvalidSharedBuffer {
            ptr: foreign,
            len: 0
        })
    );
    // A second free of the same pointer is refused.
    assert_eq!(a.free_shared_buffer(own, 32), Ok(()));
    assert_eq!(
        a.free_shared_buffer(own, 32),
        Err(CoreError::InvalidSharedBuffer { ptr: own, len: 0 })
    );
    // Dropping core A leaves the buffer of core B live.
    drop(a);
    assert_eq!(b.free_shared_buffer(foreign, 64), Ok(()));
    Ok(())
}
