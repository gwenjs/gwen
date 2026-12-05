//! `add_entity_transform` and `transform3d_add` store a node only for a live entity.
//!
//! Not feature-gated: the 2D and 3D stores ship in every engine variant.

use gwen_core::bindings::Engine;
use gwen_core::CoreError;

const NOT_ALIVE_4: CoreError = CoreError::EntityNotAlive { index: 4 };

/// Adds a default 3D node at `index`.
fn add3(engine: &mut Engine, index: u32) -> Result<(), CoreError> {
    engine.transform3d_add(index, 1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)
}

/// Adds a default 2D node at `index`.
fn add2(engine: &mut Engine, index: u32) -> Result<(), CoreError> {
    engine.add_entity_transform(index, 1.0, 2.0, 0.0, 1.0, 1.0)
}

/// An engine of 8 slots with 4 live entities: indices 0 to 3.
fn four_entities() -> Result<Engine, CoreError> {
    let mut engine = Engine::new(8)?;
    for _ in 0..4 {
        engine.create_entity()?;
    }
    Ok(engine)
}

#[test]
fn transform3d_add_past_the_entities_is_refused_and_stores_no_node() -> Result<(), CoreError> {
    let mut engine = four_entities()?;
    assert_eq!(add3(&mut engine, 3), Ok(()));
    assert_eq!(add3(&mut engine, 4), Err(NOT_ALIVE_4));
    assert_eq!(
        add3(&mut engine, u32::MAX),
        Err(CoreError::EntityNotAlive { index: u32::MAX })
    );
    let has = [3, 4, 5, u32::MAX].map(|index| engine.transform3d_has(index));
    assert_eq!(has, [true, false, false, false]);
    assert_eq!(NOT_ALIVE_4.code(), "CORE:ENTITY_NOT_ALIVE");
    assert_eq!(NOT_ALIVE_4.to_string(), "Entity 4 is not alive");
    Ok(())
}

#[test]
fn add_entity_transform_past_the_entities_is_refused_and_stores_no_node() -> Result<(), CoreError> {
    let mut engine = four_entities()?;
    assert_eq!(add2(&mut engine, 3), Ok(()));
    assert_eq!(add2(&mut engine, 4), Err(NOT_ALIVE_4));
    assert_eq!(
        add2(&mut engine, u32::MAX),
        Err(CoreError::EntityNotAlive { index: u32::MAX })
    );
    let has = [3, 4, 5, u32::MAX].map(|index| engine.has_entity_transform(index));
    assert_eq!(has, [true, false, false, false]);
    Ok(())
}

#[test]
fn an_engine_with_no_entity_refuses_index_zero() -> Result<(), CoreError> {
    let mut engine = Engine::new(4)?;
    let refused = CoreError::EntityNotAlive { index: 0 };
    assert_eq!(add3(&mut engine, 0), Err(refused));
    assert_eq!(add2(&mut engine, 0), Err(refused));
    assert_eq!(
        [engine.transform3d_has(0), engine.has_entity_transform(0)],
        [false, false]
    );
    Ok(())
}

#[test]
fn a_deleted_slot_refuses_an_add_until_the_slot_is_reused() -> Result<(), CoreError> {
    let mut engine = four_entities()?;
    assert_eq!(engine.delete_entity(2, 0), Ok(true));
    let refused = CoreError::EntityNotAlive { index: 2 };
    assert_eq!(add3(&mut engine, 2), Err(refused));
    assert_eq!(add2(&mut engine, 2), Err(refused));
    assert_eq!(
        [engine.transform3d_has(2), engine.has_entity_transform(2)],
        [false, false]
    );
    let reused = engine.create_entity()?;
    assert_eq!((reused.index(), reused.generation()), (2, 1));
    assert_eq!(add3(&mut engine, 2), Ok(()));
    assert_eq!(add2(&mut engine, 2), Ok(()));
    assert_eq!(
        [engine.transform3d_has(2), engine.has_entity_transform(2)],
        [true, true]
    );
    Ok(())
}

#[test]
fn two_engines_judge_the_index_against_their_own_entities() -> Result<(), CoreError> {
    let mut with = four_entities()?;
    let mut without = Engine::new(8)?;
    assert_eq!(add3(&mut with, 0), Ok(()));
    assert_eq!(
        add3(&mut without, 0),
        Err(CoreError::EntityNotAlive { index: 0 })
    );
    assert_eq!(
        [with.transform3d_has(0), without.transform3d_has(0)],
        [true, false]
    );
    Ok(())
}
