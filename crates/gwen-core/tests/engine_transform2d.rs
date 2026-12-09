//! The 2D transform logic lives on `EngineCore`; the `Engine` exports only convert and call it.

use gwen_core::engine::EngineCore;
use gwen_core::CoreError;
use std::fs;
use std::path::Path;

/// Adds one live entity with a unit-scale transform at `(x, y)` and returns its index.
fn spawn_at(core: &mut EngineCore, x: f32, y: f32, rotation: f32) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    core.add_entity_transform(index, x, y, rotation, 1.0, 1.0)?;
    Ok(index)
}

#[test]
fn add_entity_transform_on_a_dead_index_is_not_alive_and_stores_no_node() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    // Slot 2 never held an entity.
    assert_eq!(
        core.add_entity_transform(2, 1.0, 2.0, 0.0, 1.0, 1.0),
        Err(CoreError::EntityNotAlive { index: 2 })
    );
    assert_eq!([core.has_entity_transform(2)], [false]);
    // A deleted entity is refused the same way.
    let id = core.create_entity()?;
    assert_eq!(core.delete_entity(id.index(), id.generation()), Ok(true));
    assert_eq!(
        core.add_entity_transform(id.index(), 1.0, 2.0, 0.0, 1.0, 1.0),
        Err(CoreError::EntityNotAlive { index: id.index() })
    );
    assert_eq!([core.has_entity_transform(id.index())], [false]);
    Ok(())
}

#[test]
fn set_entity_parent_refuses_self_and_cycle_and_keeps_the_hierarchy() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let a = spawn_at(&mut core, 0.0, 0.0, 0.0)?;
    let b = spawn_at(&mut core, 0.0, 0.0, 0.0)?;
    // A self parent is refused, with or without keep_world_pos.
    for keep in [false, true] {
        assert_eq!(
            core.set_entity_parent(a, a, keep),
            Err(CoreError::InvalidParent {
                child: a,
                parent: a
            })
        );
        assert_eq!([core.has_entity_parent(a)], [false]);
    }
    // a is the parent of b. Making b the parent of a closes a cycle.
    assert_eq!(core.set_entity_parent(b, a, false), Ok(()));
    assert_eq!([core.has_entity_parent(b)], [true]);
    for keep in [false, true] {
        assert_eq!(
            core.set_entity_parent(a, b, keep),
            Err(CoreError::InvalidParent {
                child: a,
                parent: b
            })
        );
        assert_eq!([core.has_entity_parent(a)], [false]);
        assert_eq!([core.has_entity_parent(b)], [true]);
    }
    Ok(())
}

#[test]
fn detach_with_keep_world_pos_keeps_world_x_y_and_rotation() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = spawn_at(&mut core, 10.0, 5.0, 0.5)?;
    let child = spawn_at(&mut core, 2.0, 3.0, 0.25)?;
    assert_eq!(core.set_entity_parent(child, parent, false), Ok(()));
    core.update_transforms();
    let (x, y, rotation) = (
        core.get_entity_world_x(child),
        core.get_entity_world_y(child),
        core.get_entity_world_rotation(child),
    );
    // The world pose differs from the local one, so the detach has to carry it.
    assert_ne!(x, core.get_entity_local_x(child));
    assert_ne!(y, core.get_entity_local_y(child));
    assert_ne!(rotation, core.get_entity_local_rotation(child));

    assert_eq!(core.set_entity_parent(child, u32::MAX, true), Ok(()));
    core.update_transforms();
    assert_eq!([core.has_entity_parent(child)], [false]);
    assert_eq!(core.get_entity_world_x(child), x);
    assert_eq!(core.get_entity_world_y(child), y);
    assert_eq!(core.get_entity_world_rotation(child), rotation);
    Ok(())
}

#[test]
fn entity_without_a_node_reads_zero_or_false_and_setters_create_none() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    // Entity 0 is live with no transform. Slot 3 never held an entity.
    let live = core.create_entity()?.index();
    for index in [live, 3] {
        core.translate_entity(index, 1.0, 1.0);
        core.set_entity_local_position(index, 1.0, 1.0);
        core.set_entity_local_rotation(index, 1.0);
        core.set_entity_local_scale(index, 2.0, 2.0);
        core.update_transforms();
        assert_eq!(core.get_entity_local_x(index), 0.0);
        assert_eq!(core.get_entity_local_y(index), 0.0);
        assert_eq!(core.get_entity_world_x(index), 0.0);
        assert_eq!(core.get_entity_world_y(index), 0.0);
        assert_eq!(core.get_entity_world_rotation(index), 0.0);
        assert_eq!(core.get_entity_local_rotation(index), 0.0);
        assert_eq!([core.has_entity_parent(index)], [false]);
        assert_eq!([core.has_entity_transform(index)], [false]);
    }
    Ok(())
}

#[test]
fn last_index_works_and_max_entities_index_is_refused() -> Result<(), CoreError> {
    let mut core = EngineCore::new(3)?;
    let mut last = 0;
    for _ in 0..3 {
        last = core.create_entity()?.index();
    }
    assert_eq!(last, 2);
    assert_eq!(
        core.add_entity_transform(2, 4.0, 5.0, 0.0, 1.0, 1.0),
        Ok(())
    );
    assert_eq!([core.has_entity_transform(2)], [true]);
    assert_eq!(core.get_entity_local_x(2), 4.0);
    assert_eq!(core.get_entity_local_y(2), 5.0);

    // max_entities and max_entities + 1 hold nothing.
    for index in [3, 4] {
        assert_eq!(core.get_entity_local_x(index), 0.0);
        assert_eq!(core.get_entity_world_x(index), 0.0);
        assert_eq!([core.has_entity_transform(index)], [false]);
        assert_eq!(
            core.add_entity_transform(index, 1.0, 1.0, 0.0, 1.0, 1.0),
            Err(CoreError::EntityNotAlive { index })
        );
    }
    Ok(())
}

#[test]
fn two_cores_and_a_deleted_entity_keep_separate_transforms() -> Result<(), CoreError> {
    let mut first = EngineCore::new(4)?;
    let mut second = EngineCore::new(4)?;
    let a = spawn_at(&mut first, 1.0, 2.0, 0.0)?;
    let b = spawn_at(&mut second, 7.0, 8.0, 0.0)?;
    assert_eq!(a, b);
    first.update_transforms();
    second.update_transforms();
    assert_eq!(first.get_entity_world_x(a), 1.0);
    assert_eq!(first.get_entity_world_y(a), 2.0);
    assert_eq!(second.get_entity_world_x(b), 7.0);
    assert_eq!(second.get_entity_world_y(b), 8.0);
    first.translate_entity(a, 10.0, 0.0);
    assert_eq!(first.get_entity_local_x(a), 11.0);
    assert_eq!(second.get_entity_local_x(b), 7.0);

    // A deleted entity reads zero and false; the other core is untouched.
    assert_eq!(first.delete_entity(a, 0), Ok(true));
    assert_eq!(first.get_entity_local_x(a), 0.0);
    assert_eq!(first.get_entity_world_y(a), 0.0);
    assert_eq!([first.has_entity_transform(a)], [false]);
    assert_eq!([first.has_entity_parent(a)], [false]);
    assert_eq!([second.has_entity_transform(b)], [true]);
    assert_eq!(second.get_entity_local_x(b), 7.0);
    Ok(())
}

#[test]
fn update_transforms_moves_the_child_world_position() -> Result<(), CoreError> {
    let mut core = EngineCore::new(4)?;
    let parent = spawn_at(&mut core, 10.0, 0.0, 0.0)?;
    let child = spawn_at(&mut core, 1.0, 0.0, 0.0)?;
    assert_eq!(core.set_entity_parent(child, parent, false), Ok(()));
    core.update_transforms();
    assert_eq!(core.get_entity_world_x(child), 11.0);
    assert_eq!([core.has_entity_parent(child)], [true]);

    core.set_entity_local_position(parent, 20.0, 3.0);
    // Not propagated until the next update.
    assert_eq!(core.get_entity_world_x(child), 11.0);
    core.update_transforms();
    assert_eq!(core.get_entity_world_x(child), 21.0);
    assert_eq!(core.get_entity_world_y(child), 3.0);
    // The local pose of the child did not move.
    assert_eq!(core.get_entity_local_x(child), 1.0);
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
fn the_sixteen_transform_exports_only_delegate_to_the_core() -> Result<(), String> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/bindings.rs");
    let text = fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))?;
    let mut failures = Vec::new();
    for name in [
        "add_entity_transform",
        "set_entity_parent",
        "translate_entity",
        "set_entity_local_position",
        "set_entity_local_rotation",
        "set_entity_local_scale",
        "get_entity_local_x",
        "get_entity_local_y",
        "get_entity_world_x",
        "get_entity_world_y",
        "get_entity_world_rotation",
        "get_entity_local_rotation",
        "has_entity_parent",
        "has_entity_transform",
        "update_transforms",
        "mark_entity_teleport",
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
        for banned in ["self.transform", "self.entity_manager", "core.transform"] {
            if squeezed.contains(banned) {
                failures.push(format!("Engine::{name} still holds `{banned}`"));
            }
        }
        for word in body.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
            if matches!(word, "if" | "for" | "match" | "while" | "loop") {
                failures.push(format!("Engine::{name} still holds `{word}`"));
            }
        }
    }
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}
