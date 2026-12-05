//! `has_entity_transform` answers whether a live entity holds a 2D transform node.
//!
//! Not feature-gated: the 2D and 3D stores ship in every engine variant.

use gwen_core::bindings::Engine;
use gwen_core::CoreError;

#[test]
fn has_entity_transform_is_false_for_a_live_entity_without_a_node() -> Result<(), CoreError> {
    let mut engine = Engine::new(4)?;
    let id = engine.create_entity()?;
    let answers = vec![
        engine.is_alive(id.index(), id.generation()),
        engine.has_entity_transform(id.index()),
    ];
    assert_eq!(answers, vec![true, false]);
    Ok(())
}

#[test]
fn has_entity_transform_is_true_after_add_entity_transform() -> Result<(), CoreError> {
    let mut engine = Engine::new(4)?;
    let id = engine.create_entity()?;
    let before = engine.has_entity_transform(id.index());
    engine.add_entity_transform(id.index(), 1.0, 2.0, 0.0, 1.0, 1.0)?;
    let after = engine.has_entity_transform(id.index());
    assert_eq!(vec![before, after], vec![false, true]);
    Ok(())
}

#[test]
fn has_entity_transform_is_false_after_delete_entity() -> Result<(), CoreError> {
    let mut engine = Engine::new(4)?;
    let id = engine.create_entity()?;
    engine.add_entity_transform(id.index(), 1.0, 2.0, 0.0, 1.0, 1.0)?;
    let before = engine.has_entity_transform(id.index());
    let deleted = engine.delete_entity(id.index(), id.generation())?;
    let after = engine.has_entity_transform(id.index());
    assert_eq!(vec![before, deleted, after], vec![true, true, false]);
    Ok(())
}

#[test]
fn has_entity_transform_ignores_a_3d_only_node() -> Result<(), CoreError> {
    let mut engine = Engine::new(4)?;
    let id = engine.create_entity()?;
    engine.transform3d_add(id.index(), 1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)?;
    let answers = vec![
        engine.is_alive(id.index(), id.generation()),
        engine.has_entity_transform(id.index()),
    ];
    assert_eq!(answers, vec![true, false]);
    Ok(())
}

#[test]
fn has_entity_transform_is_false_for_the_first_index_past_the_entities() -> Result<(), CoreError> {
    let mut engine = Engine::new(4)?;
    for _ in 0..4 {
        let id = engine.create_entity()?;
        engine.add_entity_transform(id.index(), 1.0, 2.0, 0.0, 1.0, 1.0)?;
    }
    let inside = [0, 1, 2, 3].map(|index| engine.has_entity_transform(index));
    let past = [4, 5, u32::MAX].map(|index| engine.has_entity_transform(index));
    assert_eq!((inside, past), ([true; 4], [false; 3]));
    Ok(())
}
