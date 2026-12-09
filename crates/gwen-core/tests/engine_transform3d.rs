//! The 3D transform logic lives on `EngineCore`; the `Engine` exports only convert and call it.

use gwen_core::engine::EngineCore;
use gwen_core::CoreError;
use std::fs;

type Done = Result<(), CoreError>;
const POSE: [f32; 10] = [1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0];

fn add(core: &mut EngineCore, index: u32, x: f32) -> Done {
    core.transform3d_add(index, x, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0)
}

fn spawn_at(core: &mut EngineCore, x: f32) -> Result<u32, CoreError> {
    let index = core.create_entity()?.index();
    add(core, index, x)?;
    Ok(index)
}

fn bytes(ptr: usize, len: usize) -> Vec<u8> {
    assert_ne!(ptr, 0);
    // SAFETY: every caller passes the start of a live buffer owned by a live core, `len` bytes max.
    unsafe { std::slice::from_raw_parts(ptr as *const u8, len) }.to_vec()
}

fn f32s(data: &[u8]) -> Vec<f32> {
    data.as_chunks::<4>()
        .0
        .iter()
        .map(|c| f32::from_le_bytes(*c))
        .collect()
}

/// The world pose of node `index`: 10 values read through a fresh 40-byte shared buffer.
fn world(core: &mut EngineCore, index: u32) -> Result<Vec<f32>, CoreError> {
    let ptr = core.alloc_shared_buffer(40);
    let read = core.transform3d_read_world(index, ptr);
    let values = f32s(&bytes(ptr, 40));
    core.free_shared_buffer(ptr, 40)?;
    assert_eq!(read, Ok(true));
    Ok(values)
}

#[test]
fn core_add_on_a_dead_index_is_not_alive() -> Done {
    let mut core = EngineCore::new(4)?;
    let id = core.create_entity()?;
    assert_eq!(core.delete_entity(id.index(), id.generation()), Ok(true));
    // Slot 2 never held an entity.
    for index in [2, id.index()] {
        let refused = add(&mut core, index, 1.0);
        assert_eq!(refused, Err(CoreError::EntityNotAlive { index }));
        assert_eq!([core.transform3d_has(index)], [false]);
    }
    Ok(())
}

#[test]
fn core_add_zero_quat_is_identity_second_add_keeps() -> Done {
    let mut core = EngineCore::new(4)?;
    let i = core.create_entity()?.index();
    core.transform3d_add(i, 1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0)?;
    assert_eq!(world(&mut core, i)?, POSE);
    core.transform3d_set_rotation(i, f32::NAN, 0.0, 0.0, 1.0);
    assert_eq!(world(&mut core, i)?, POSE);
    add(&mut core, i, 9.0)?;
    assert_eq!(world(&mut core, i)?, POSE);
    Ok(())
}

#[test]
fn core_set_parent_refuses_self_and_cycle() -> Done {
    let mut core = EngineCore::new(4)?;
    let (a, b) = (spawn_at(&mut core, 0.0)?, spawn_at(&mut core, 0.0)?);
    let err = |child, parent| Err(CoreError::InvalidParent { child, parent });
    assert_eq!(core.transform3d_set_parent(a, a), err(a, a));
    assert_eq!(core.transform3d_set_parent(b, a), Ok(()));
    assert_eq!(core.transform3d_set_parent(a, b), err(a, b));
    core.transform3d_set_position(a, 4.0, 0.0, 0.0);
    core.transform3d_set_position(b, 1.0, 0.0, 0.0);
    let (wb, wa) = (world(&mut core, b)?[0], world(&mut core, a)?[0]);
    assert_eq!([wb, wa], [5.0, 4.0]);
    Ok(())
}

#[test]
fn core_set_parent_u32_max_detaches_missing_ok() -> Done {
    let mut core = EngineCore::new(4)?;
    let (parent, child) = (spawn_at(&mut core, 10.0)?, spawn_at(&mut core, 1.0)?);
    assert_eq!(core.transform3d_set_parent(child, parent), Ok(()));
    assert_eq!(world(&mut core, child)?[0], 11.0);
    assert_eq!(core.transform3d_set_parent(child, u32::MAX), Ok(()));
    assert_eq!(world(&mut core, child)?[0], 1.0);
    // A missing node on either side is `Ok` and changes nothing; setters create no node.
    let bare = core.create_entity()?.index();
    for (c, p) in [(bare, parent), (child, bare), (bare, u32::MAX), (3, parent)] {
        assert_eq!(core.transform3d_set_parent(c, p), Ok(()));
    }
    for index in [bare, 3] {
        core.transform3d_set_position(index, 1.0, 1.0, 1.0);
        core.transform3d_set_rotation(index, 0.0, 0.0, 1.0, 0.0);
        core.transform3d_set_scale(index, 2.0, 2.0, 2.0);
        core.transform3d_mark_teleport(index);
        assert_eq!([core.transform3d_has(index)], [false]);
    }
    assert_eq!(world(&mut core, child)?[0], 1.0);
    Ok(())
}

#[test]
fn core_read_world_refuses_bad_buffers_first() -> Done {
    let mut core = EngineCore::new(4)?;
    let node = spawn_at(&mut core, 1.0)?;
    let short = core.alloc_shared_buffer(39);
    let bad = |ptr, len| Err(CoreError::InvalidSharedBuffer { ptr, len });
    for index in [node, 3] {
        assert_eq!(core.transform3d_read_world(index, 0x1234), bad(0x1234, 0));
        assert_eq!(core.transform3d_read_world(index, short), bad(short, 39));
        assert_eq!(bytes(short, 39), vec![0u8; 39]);
    }
    core.free_shared_buffer(short, 39)
}

#[test]
fn core_read_world_false_no_node_ten_values() -> Done {
    let mut core = EngineCore::new(4)?;
    let live = core.create_entity()?.index();
    let ptr = core.alloc_shared_buffer(40);
    for index in [live, 3] {
        assert_eq!(core.transform3d_read_world(index, ptr), Ok(false));
        assert_eq!(f32s(&bytes(ptr, 40)), vec![0.0; 10]);
    }
    let node = spawn_at(&mut core, 1.0)?;
    core.transform3d_set_position(node, 1.0, 2.0, 3.0);
    core.transform3d_set_scale(node, 2.0, 3.0, 4.0);
    assert_eq!(core.transform3d_read_world(node, ptr), Ok(true));
    let expected = [1.0, 2.0, 3.0, 0.0, 0.0, 0.0, 1.0, 2.0, 3.0, 4.0];
    assert_eq!(f32s(&bytes(ptr, 40)), expected);
    core.free_shared_buffer(ptr, 40)
}

fn source(file: &str) -> Result<String, String> {
    let path = format!("{}/{file}", env!("CARGO_MANIFEST_DIR"));
    fs::read_to_string(&path).map_err(|err| format!("{path}: {err}"))
}

#[test]
fn the_eight_node_exports_only_delegate_to_the_core() -> Result<(), String> {
    let text = source("src/bindings.rs")?;
    let mut failures = Vec::new();
    let names = "add set_position set_rotation set_scale set_parent mark_teleport has read_world";
    for name in names.split_whitespace() {
        let name = format!("transform3d_{name}");
        let head = format!("pub fn {name}(");
        let (Some(at), 1) = (text.find(&head), text.matches(&head).count()) else {
            failures.push(format!("`{head}` is not found exactly once"));
            continue;
        };
        let rest = &text[at..];
        let body = &rest[..rest.find("\n    }\n").unwrap_or(rest.len())];
        let squeezed: String = body.split_whitespace().collect();
        let call = squeezed.contains(&format!("self.core.{name}("));
        if !call || squeezed.contains("self.transform3d_") {
            failures.push(format!("Engine::{name} does not only call the core"));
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

#[test]
fn bindings_gates_quat_use_and_drops_system3d_import() -> Result<(), String> {
    let surface = source("src/bindings.rs")?;
    let uses = |word: &str| -> Vec<String> {
        let named = |line: &&str| line.starts_with("use ") && line.contains(word);
        surface.lines().filter(named).map(str::to_string).collect()
    };
    assert_eq!(uses("TransformSystem3D"), Vec::<String>::new());
    let gated =
        "#[cfg(feature = \"physics3d\")]\nuse crate::transform3d::{Quat, Transform3D, Vec3};";
    assert_eq!([surface.contains(gated)], [true]);
    let engine = source("src/engine/transform3d.rs")?;
    for word in ["bindings::", "wasm_bindgen", "js_sys", "web_sys"] {
        assert_eq!([engine.contains(word)], [false], "names `{word}`");
    }
    Ok(())
}
