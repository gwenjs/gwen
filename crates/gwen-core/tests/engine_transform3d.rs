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

const SLOT3D: usize = 48;
const FLAG_LIVE: u32 = 0b001;
const FLAG_TELEPORT: u32 = 0b100;

/// The first `len` bytes of 3D history buffer `buffer`.
fn history3d_bytes(core: &EngineCore, buffer: u32, len: usize) -> Vec<u8> {
    bytes(core.transform3d_history_ptr(buffer), len)
}

/// Slot `index` of 3D history buffer `buffer`.
fn slot3d(core: &EngineCore, buffer: u32, index: usize) -> Vec<u8> {
    let all = history3d_bytes(core, buffer, (index + 1) * SLOT3D);
    all.get(index * SLOT3D..).unwrap_or_default().to_vec()
}

fn slot3d_flags(slot: &[u8]) -> u32 {
    let mut word = [0u8; 4];
    word.copy_from_slice(slot.get(40..44).unwrap_or_default());
    u32::from_le_bytes(word)
}

fn slot3d_x(slot: &[u8]) -> f32 {
    f32s(slot.get(..4).unwrap_or_default())[0]
}

#[test]
fn core_history_commits_alternate_and_clear_the_teleport_bit() -> Done {
    let mut core = EngineCore::new(4)?;
    let index = spawn_at(&mut core, 7.0)? as usize;
    assert_eq!(core.transform3d_history_commit(), Ok(0));
    let first = slot3d(&core, 0, index);
    assert_eq!(first.len(), SLOT3D);
    assert_eq!(slot3d_x(&first), 7.0);
    assert_eq!(slot3d_flags(&first), FLAG_LIVE | FLAG_TELEPORT);

    assert_eq!(core.transform3d_history_commit(), Ok(1));
    assert_eq!(slot3d_flags(&slot3d(&core, 1, index)), FLAG_LIVE);
    assert_eq!(core.transform3d_history_commit(), Ok(0));
    assert_eq!(slot3d_flags(&slot3d(&core, 0, index)), FLAG_LIVE);

    core.transform3d_mark_teleport(index as u32);
    assert_eq!(core.transform3d_history_commit(), Ok(1));
    assert_eq!(
        slot3d_flags(&slot3d(&core, 1, index)),
        FLAG_LIVE | FLAG_TELEPORT
    );
    assert_eq!(core.transform3d_history_commit(), Ok(0));
    assert_eq!(slot3d_flags(&slot3d(&core, 0, index)), FLAG_LIVE);
    Ok(())
}

#[test]
fn core_history_slot_without_node_or_of_deleted_entity_is_48_zero_bytes() -> Done {
    let mut core = EngineCore::new(4)?;
    let with_node = spawn_at(&mut core, 3.0)? as usize;
    let without_node = core.create_entity()?.index() as usize;
    let deleted = spawn_at(&mut core, 9.0)?;
    let generation = core.get_entity_generation(deleted);
    assert_eq!(core.delete_entity(deleted, generation), Ok(true));
    assert_eq!(core.transform3d_history_commit(), Ok(0));
    let zero = vec![0u8; SLOT3D];
    assert_eq!(
        slot3d_flags(&slot3d(&core, 0, with_node)),
        FLAG_LIVE | FLAG_TELEPORT
    );
    // Slot 3 never held an entity.
    for index in [without_node, deleted as usize, 3] {
        assert_eq!(slot3d(&core, 0, index), zero);
    }
    Ok(())
}

#[test]
fn core_history_with_zero_nodes_commits_and_writes_zero_slots() -> Done {
    let mut core = EngineCore::new(2)?;
    for (committed, buffer) in [(0, 0), (1, 1)] {
        assert_eq!(core.transform3d_history_commit(), Ok(committed));
        assert_eq!(history3d_bytes(&core, buffer, 2 * SLOT3D), vec![0u8; 96]);
    }
    Ok(())
}

#[test]
fn core_history_ptr_is_zero_before_commit_and_for_buffer_2() -> Done {
    let mut core = EngineCore::new(4)?;
    for buffer in [0, 1, 2, u32::MAX] {
        assert_eq!(core.transform3d_history_ptr(buffer), 0);
    }
    assert_eq!(core.transform3d_history_commit(), Ok(0));
    let (first, second) = (
        core.transform3d_history_ptr(0),
        core.transform3d_history_ptr(1),
    );
    assert_ne!(first, 0);
    assert_ne!(second, 0);
    assert_ne!(first, second);
    assert_eq!(core.transform3d_history_ptr(2), 0);
    assert_eq!(core.transform3d_history_ptr(u32::MAX), 0);
    // Later commits keep both buffers.
    assert_eq!(core.transform3d_history_commit(), Ok(1));
    assert_eq!(core.transform3d_history_commit(), Ok(0));
    assert_eq!(core.transform3d_history_ptr(0), first);
    assert_eq!(core.transform3d_history_ptr(1), second);
    Ok(())
}

#[test]
fn two_cores_own_separate_3d_history_buffers_and_2d_stays_zero() -> Done {
    let mut a = EngineCore::new(4)?;
    let mut b = EngineCore::new(4)?;
    let index_a = spawn_at(&mut a, 1.0)? as usize;
    let index_b = spawn_at(&mut b, 2.0)? as usize;
    assert_eq!(a.transform3d_history_commit(), Ok(0));
    assert_eq!(b.transform3d_history_commit(), Ok(0));
    for buffer in [0, 1] {
        assert_ne!(
            a.transform3d_history_ptr(buffer),
            b.transform3d_history_ptr(buffer)
        );
        assert_eq!(a.transform_history_ptr(buffer), 0);
        assert_eq!(b.transform_history_ptr(buffer), 0);
    }
    assert_eq!(slot3d_x(&slot3d(&a, 0, index_a)), 1.0);
    assert_eq!(slot3d_x(&slot3d(&b, 0, index_b)), 2.0);
    Ok(())
}

#[test]
fn the_two_3d_history_exports_only_delegate_to_the_core() -> Result<(), String> {
    let text = source("src/bindings.rs")?;
    let mut failures = Vec::new();
    for name in ["transform3d_history_commit", "transform3d_history_ptr"] {
        let head = format!("pub fn {name}(");
        let (Some(at), 1) = (text.find(&head), text.matches(&head).count()) else {
            failures.push(format!("`{head}` is not found exactly once"));
            continue;
        };
        let rest = &text[at..];
        let body = &rest[..rest.find("\n    }\n").unwrap_or(rest.len())];
        let squeezed: String = body.split_whitespace().collect();
        let call = squeezed.contains(&format!("self.core.{name}("));
        if !call
            || squeezed.contains("self.transform3d_")
            || squeezed.contains("transform3d_history.")
        {
            failures.push(format!("Engine::{name} does not only call the core"));
        }
        for word in body.split(|c: char| !(c.is_alphanumeric() || c == '_')) {
            if matches!(word, "if" | "for" | "match" | "while" | "loop") {
                failures.push(format!("Engine::{name} still holds `{word}`"));
            }
        }
    }
    assert_eq!([text.contains("fn commit_3d_history")], [false]);
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}

#[test]
fn bindings_drops_the_3d_stride_and_history_helper_imports() -> Result<(), String> {
    let surface = source("src/bindings.rs")?;
    let uses = |word: &str| -> Vec<String> {
        let named = |line: &&str| {
            let tokens = line.split(|c: char| !(c.is_alphanumeric() || c == '_'));
            line.starts_with("use ") && tokens.into_iter().any(|token| token == word)
        };
        surface.lines().filter(named).map(str::to_string).collect()
    };
    for word in [
        "TRANSFORM3D_STRIDE",
        "history_pair_bytes_3d",
        "write_history_slot",
    ] {
        assert_eq!(
            uses(word),
            Vec::<String>::new(),
            "bindings.rs imports `{word}`"
        );
    }
    assert_eq!(uses("TRANSFORM_STRIDE").len(), 1);
    Ok(())
}
