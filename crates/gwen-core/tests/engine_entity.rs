//! The entity and component logic lives on `EngineCore`; the `Engine` exports only convert and call it.

use gwen_core::ecs::chunk_store::{LAYOUT_REASON_BAD_LEN, LAYOUT_REASON_UNREGISTERED_TYPE};
use gwen_core::ecs::entity::EntityId;
use gwen_core::engine::EngineCore;
use gwen_core::CoreError;
use std::fs;
use std::path::Path;

#[test]
fn create_entity_returns_the_id_and_fails_past_the_maximum() -> Result<(), CoreError> {
    let mut core = EngineCore::new(2)?;
    assert_eq!(core.create_entity(), Ok(EntityId::from_parts(0, 0)));
    assert_eq!(core.create_entity(), Ok(EntityId::from_parts(1, 0)));
    // One past the maximum: refused, and nothing is created.
    assert_eq!(
        core.create_entity(),
        Err(CoreError::EntityLimitReached { max: 2 })
    );
    assert_eq!(core.count_entities(), 2);
    // A freed slot is issued again with the next generation.
    assert_eq!(core.delete_entity(1, 0), Ok(true));
    assert_eq!(core.create_entity(), Ok(EntityId::from_parts(1, 1)));
    Ok(())
}

#[test]
fn delete_entity_with_a_stale_generation_is_false_and_keeps_the_count() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let first = core.create_entity()?;
    assert_eq!(
        core.delete_entity(first.index(), first.generation()),
        Ok(true)
    );
    let second = core.create_entity()?;
    assert_eq!(
        second,
        EntityId::from_parts(first.index(), first.generation() + 1)
    );
    assert_eq!(core.count_entities(), 1);

    // The old handle of the reused slot is refused and the live entity stays.
    assert_eq!(
        core.delete_entity(first.index(), first.generation()),
        Ok(false)
    );
    assert_eq!(core.count_entities(), 1);
    assert_eq!([core.is_alive(second.index(), second.generation())], [true]);

    // A second delete of the same id is refused too.
    assert_eq!(
        core.delete_entity(second.index(), second.generation()),
        Ok(true)
    );
    assert_eq!(
        core.delete_entity(second.index(), second.generation()),
        Ok(false)
    );
    assert_eq!(core.count_entities(), 0);
    // A slot that was never issued is refused.
    assert_eq!(core.delete_entity(3, 0), Ok(false));
    Ok(())
}

#[test]
fn count_entities_is_zero_then_follows_create_and_delete() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    assert_eq!(core.count_entities(), 0);
    let a = core.create_entity()?;
    let b = core.create_entity()?;
    assert_eq!(core.count_entities(), 2);
    assert_eq!(core.delete_entity(a.index(), a.generation()), Ok(true));
    assert_eq!(core.count_entities(), 1);
    assert_eq!(core.delete_entity(b.index(), b.generation()), Ok(true));
    assert_eq!(core.count_entities(), 0);
    Ok(())
}

#[test]
fn two_cores_keep_separate_entity_counts() -> Result<(), CoreError> {
    let mut a = EngineCore::new(4)?;
    let mut b = EngineCore::new(4)?;
    let id_a = a.create_entity()?;
    a.create_entity()?;
    a.create_entity()?;
    let id_b = b.create_entity()?;
    // Both cores issued the same id; they are still two entities.
    assert_eq!(id_a, id_b);
    assert_eq!((a.count_entities(), b.count_entities()), (3, 1));
    assert_eq!(a.delete_entity(id_a.index(), id_a.generation()), Ok(true));
    assert_eq!((a.count_entities(), b.count_entities()), (2, 1));
    assert_eq!([b.is_alive(id_b.index(), id_b.generation())], [true]);
    Ok(())
}

#[test]
fn dormancy_of_a_dead_stale_or_row_less_entity_is_false() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    // Never issued.
    assert_eq!(core.set_entity_dormant(0, 0, true), Ok(false));
    assert_eq!(core.is_entity_dormant(0, 0), Ok(false));

    // Live, but with no component row: dormancy lives on the row.
    let id = core.create_entity()?;
    assert_eq!(
        core.set_entity_dormant(id.index(), id.generation(), true),
        Ok(false)
    );
    assert_eq!(
        core.is_entity_dormant(id.index(), id.generation()),
        Ok(false)
    );

    // Deleted, then reused: the old handle is stale.
    assert_eq!(core.delete_entity(id.index(), id.generation()), Ok(true));
    assert_eq!(
        core.set_entity_dormant(id.index(), id.generation(), true),
        Ok(false)
    );
    assert_eq!(
        core.is_entity_dormant(id.index(), id.generation()),
        Ok(false)
    );
    let reused = core.create_entity()?;
    assert_eq!(reused.index(), id.index());
    assert_eq!(
        core.set_entity_dormant(id.index(), id.generation(), true),
        Ok(false)
    );
    assert_eq!(
        core.is_entity_dormant(id.index(), id.generation()),
        Ok(false)
    );
    Ok(())
}

/// `bindings.rs` and every file under `bindings/`, joined with `\n`.
fn surface_text() -> Result<String, String> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut paths = vec![src.join("bindings.rs")];
    let dir = src.join("bindings");
    let entries = fs::read_dir(&dir).map_err(|err| format!("{}: {err}", dir.display()))?;
    for entry in entries {
        let path = entry.map_err(|err| err.to_string())?.path();
        if path.extension().is_some_and(|ext| ext == "rs") {
            paths.push(path);
        }
    }
    paths.sort();
    let mut texts = Vec::new();
    for path in paths {
        texts.push(fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))?);
    }
    Ok(texts.join("\n"))
}

/// The body of `pub fn <name>(` in `text`, or why it cannot be read.
fn export_body(text: &str, name: &str) -> Result<String, String> {
    let head = format!("pub fn {name}(");
    let mut starts = text.match_indices(&head).map(|(at, _)| at);
    let (Some(at), None) = (starts.next(), starts.next()) else {
        return Err(format!(
            "`{head}` is not found exactly once in the bindings surface"
        ));
    };
    let rest = &text[at..];
    let open = rest.find('{').ok_or(format!("`{head}` has no body"))?;
    let mut depth = 0usize;
    for (offset, c) in rest[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok(rest[open..open + offset + 1].to_string());
                }
            }
            _ => {}
        }
    }
    Err(format!("`{head}` is not closed"))
}

#[test]
fn the_five_entity_exports_only_delegate_to_the_core() -> Result<(), String> {
    let text = surface_text()?;
    let mut failures = Vec::new();
    for name in [
        "create_entity",
        "delete_entity",
        "count_entities",
        "set_entity_dormant",
        "is_entity_dormant",
    ] {
        let body = match export_body(&text, name) {
            Ok(body) => body,
            Err(err) => {
                failures.push(err);
                continue;
            }
        };
        // rustfmt may split `self.core.x(` over lines.
        let squeezed: String = body.split_whitespace().collect();
        let call = format!("self.core.{name}(");
        if !squeezed.contains(&call) {
            failures.push(format!("Engine::{name} does not call `{call}`"));
        }
        for banned in ["self.entity_manager", "self.storage", "self.transform"] {
            if squeezed.contains(banned) {
                failures.push(format!("Engine::{name} still holds `{banned}`"));
            }
        }
        for word in body.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
            if matches!(word, "if" | "for" | "match") {
                failures.push(format!("Engine::{name} still holds `{word}`"));
            }
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}

/// A live entity of `core` with one 4-byte row of `type_id` holding `row`.
fn entity_with_row(
    core: &mut EngineCore,
    type_id: u32,
    row: [u8; 4],
) -> Result<EntityId, CoreError> {
    let id = core.create_entity()?;
    assert_eq!(
        core.add_component(id.index(), id.generation(), type_id, &row),
        Ok(true)
    );
    Ok(id)
}

#[test]
fn dead_to_the_manager_component_calls_are_false_and_keep_the_state() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let t = core.register_component(&[0])?;
    let generation = core.storage_generation();

    // Never issued: slot 0, generation 0 matches the store, the manager calls it dead.
    assert_eq!(core.add_component(0, 0, t, &[1, 2, 3, 4]), Ok(false));
    assert_eq!(core.write_component_staged(0, 0, t), Ok(false));
    assert_eq!(core.storage_generation(), generation);
    assert_eq!(core.has_component(0, 0, t), Ok(false));
    assert_eq!(core.get_component_raw(0, 0, t), Ok(Vec::new()));

    // Deleted, not yet reused: the store is at generation + 1, the manager still calls it dead.
    let id = entity_with_row(&mut core, t, [9, 9, 9, 9])?;
    assert_eq!(core.delete_entity(id.index(), id.generation()), Ok(true));
    let generation = core.storage_generation();
    let next = id.generation() + 1;
    assert_eq!(
        core.add_component(id.index(), next, t, &[1, 2, 3, 4]),
        Ok(false)
    );
    assert_eq!(core.write_component_staged(id.index(), next, t), Ok(false));
    assert_eq!(core.storage_generation(), generation);
    assert_eq!(core.has_component(id.index(), next, t), Ok(false));
    assert_eq!(core.get_component_raw(id.index(), next, t), Ok(Vec::new()));

    // The slot is issued again with that generation and carries no row.
    let reused = core.create_entity()?;
    assert_eq!(reused, EntityId::from_parts(id.index(), next));
    assert_eq!(
        core.has_component(reused.index(), reused.generation(), t),
        Ok(false)
    );
    Ok(())
}

#[test]
fn get_component_raw_of_an_unregistered_type_is_an_empty_row() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let t = core.register_component(&[0])?;
    let id = entity_with_row(&mut core, t, [1, 2, 3, 4])?;
    assert_eq!(
        core.get_component_raw(id.index(), id.generation(), t),
        Ok(vec![1, 2, 3, 4])
    );
    // A type id nobody registered: no row, no error.
    assert_eq!(
        core.get_component_raw(id.index(), id.generation(), t + 1),
        Ok(Vec::new())
    );
    // Writing it is refused with the unregistered-type reason.
    assert_eq!(
        core.add_component(id.index(), id.generation(), t + 1, &[1, 2, 3, 4]),
        Err(CoreError::ComponentLayoutInvalid {
            type_id: t + 1,
            reason: LAYOUT_REASON_UNREGISTERED_TYPE
        })
    );
    Ok(())
}

#[test]
fn add_component_with_a_wrong_length_is_layout_invalid() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let t = core.register_component(&[0])?;
    let id = core.create_entity()?;
    let generation = core.storage_generation();
    for bad in [&[][..], &[1, 2, 3][..], &[1, 2, 3, 4, 5][..]] {
        assert_eq!(
            core.add_component(id.index(), id.generation(), t, bad),
            Err(CoreError::ComponentLayoutInvalid {
                type_id: t,
                reason: LAYOUT_REASON_BAD_LEN
            })
        );
    }
    // Nothing was written.
    assert_eq!(
        core.has_component(id.index(), id.generation(), t),
        Ok(false)
    );
    assert_eq!(core.storage_generation(), generation);
    // The exact width is accepted.
    assert_eq!(
        core.add_component(id.index(), id.generation(), t, &[1, 2, 3, 4]),
        Ok(true)
    );
    Ok(())
}

#[test]
fn release_component_is_refused_while_a_row_exists() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let t = core.register_component(&[0])?;
    let id = entity_with_row(&mut core, t, [1, 2, 3, 4])?;
    assert_eq!(
        core.release_component(t),
        Err(CoreError::ComponentTypeInUse { type_id: t })
    );
    // The refusal changed nothing.
    assert_eq!(
        core.get_component_raw(id.index(), id.generation(), t),
        Ok(vec![1, 2, 3, 4])
    );
    // Once the row is gone the type is released, then it reads as unregistered.
    assert_eq!(
        core.remove_component(id.index(), id.generation(), t),
        Ok(true)
    );
    assert_eq!(core.release_component(t), Ok(()));
    assert_eq!(
        core.add_component(id.index(), id.generation(), t, &[1, 2, 3, 4]),
        Err(CoreError::ComponentLayoutInvalid {
            type_id: t,
            reason: LAYOUT_REASON_UNREGISTERED_TYPE
        })
    );
    Ok(())
}

#[test]
fn same_dormant_state_twice_keeps_the_storage_generation() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let t = core.register_component(&[0])?;
    let id = entity_with_row(&mut core, t, [1, 2, 3, 4])?;
    let (i, g) = (id.index(), id.generation());

    // A row is awake: clearing the flag is a no-op that still answers true.
    let generation = core.storage_generation();
    assert_eq!(core.set_entity_dormant(i, g, false), Ok(true));
    assert_eq!(core.storage_generation(), generation);

    // The first change moves the row; the same state again does not.
    assert_eq!(core.set_entity_dormant(i, g, true), Ok(true));
    let generation = core.storage_generation();
    assert_eq!(core.set_entity_dormant(i, g, true), Ok(true));
    assert_eq!(core.storage_generation(), generation);
    assert_eq!(core.is_entity_dormant(i, g), Ok(true));
    Ok(())
}

#[test]
fn staged_pair_round_trips_a_row() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let t = core.register_component(&[0])?;
    let source = entity_with_row(&mut core, t, [5, 6, 7, 8])?;
    let target = core.create_entity()?;
    // No row yet: nothing is read.
    assert_eq!(
        core.read_component_staged(target.index(), target.generation(), t),
        Ok(false)
    );
    // Read the row into the staging buffer, write it back on another entity.
    assert_eq!(
        core.read_component_staged(source.index(), source.generation(), t),
        Ok(true)
    );
    assert_eq!(
        core.write_component_staged(target.index(), target.generation(), t),
        Ok(true)
    );
    assert_eq!(
        core.get_component_raw(target.index(), target.generation(), t),
        Ok(vec![5, 6, 7, 8])
    );
    assert_ne!(core.component_staging_ptr(), u32::MAX);
    Ok(())
}

#[test]
fn the_ten_component_exports_only_delegate_to_the_core() -> Result<(), String> {
    let text = surface_text()?;
    let mut failures = Vec::new();
    for name in [
        "register_component",
        "release_component",
        "add_component",
        "remove_component",
        "has_component",
        "get_component_raw",
        "storage_generation",
        "component_staging_ptr",
        "write_component_staged",
        "read_component_staged",
    ] {
        let body = match export_body(&text, name) {
            Ok(body) => body,
            Err(err) => {
                failures.push(err);
                continue;
            }
        };
        // rustfmt may split `self.core.x(` over lines.
        let squeezed: String = body.split_whitespace().collect();
        let call = format!("self.core.{name}(");
        if !squeezed.contains(&call) {
            failures.push(format!("Engine::{name} does not call `{call}`"));
        }
        for banned in [
            "self.entity_manager",
            "self.storage",
            "core.storage.",
            "core.entity_manager",
        ] {
            if squeezed.contains(banned) {
                failures.push(format!("Engine::{name} still holds `{banned}`"));
            }
        }
        for word in body.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
            if matches!(word, "if" | "for" | "match") {
                failures.push(format!("Engine::{name} still holds `{word}`"));
            }
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}
