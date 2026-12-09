//! The entity lifecycle lives on `EngineCore`; the five `Engine` exports only convert and call it.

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

/// The body of `pub fn <name>(` in `text`, or why it cannot be read.
fn export_body(text: &str, name: &str) -> Result<String, String> {
    let head = format!("pub fn {name}(");
    let mut starts = text.match_indices(&head).map(|(at, _)| at);
    let (Some(at), None) = (starts.next(), starts.next()) else {
        return Err(format!("`{head}` is not found exactly once in bindings.rs"));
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
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/bindings.rs");
    let text = fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))?;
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
