//! Layout of the query, 2D transform, 3D transform and shared buffer exports: `bindings.rs`
//! declares the four modules `query`, `transform2d`, `transform3d` and `shared_buffer`. Each
//! holds its section of `Engine`.
//!
//! The tests read the source files. They need no feature and no engine.

use std::fs;
use std::path::PathBuf;

/// Source text of a file under `src`, or an empty string when the file is absent.
fn source(relative: &str) -> String {
    let path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "src", relative]
        .iter()
        .collect();
    fs::read_to_string(path).unwrap_or_default()
}

/// `name` is defined once in `child` and not at all in `bindings.rs`.
fn assert_exports(child_file: &str, exports: &[&str]) {
    let child = source(child_file);
    let bindings = source("bindings.rs");
    for name in exports {
        assert_eq!(
            child.matches(&format!("pub fn {name}(")).count(),
            1,
            "{child_file} defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
}

const QUERY_EXPORTS: [&str; 7] = [
    "update_entity_archetype",
    "remove_entity_from_query",
    "get_entity_generation",
    "query_entities",
    "query_entities_to_buffer",
    "get_query_result_ptr",
    "get_query_result_capacity",
];

const TRANSFORM2D_EXPORTS: [&str; 18] = [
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
    "transform_history_commit",
    "transform_history_ptr",
    "mark_entity_teleport",
];

const TRANSFORM3D_EXPORTS: [&str; 10] = [
    "transform3d_add",
    "transform3d_set_position",
    "transform3d_set_rotation",
    "transform3d_set_scale",
    "transform3d_set_parent",
    "transform3d_mark_teleport",
    "transform3d_has",
    "transform3d_read_world",
    "transform3d_history_commit",
    "transform3d_history_ptr",
];

const SHARED_BUFFER_EXPORTS: [&str; 3] = [
    "alloc_shared_buffer",
    "free_shared_buffer",
    "sync_transforms_to_buffer",
];

#[test]
fn query_exports_live_in_query_rs() {
    assert_exports("bindings/query.rs", &QUERY_EXPORTS);
}

#[test]
fn transform2d_exports_live_in_transform2d_rs() {
    assert_exports("bindings/transform2d.rs", &TRANSFORM2D_EXPORTS);
}

#[test]
fn transform3d_exports_live_in_transform3d_rs() {
    assert_exports("bindings/transform3d.rs", &TRANSFORM3D_EXPORTS);
}

#[test]
fn shared_buffer_exports_live_in_shared_buffer_rs() {
    assert_exports("bindings/shared_buffer.rs", &SHARED_BUFFER_EXPORTS);
}

const CHILDREN: [(&str, &str); 4] = [
    ("query", "bindings/query.rs"),
    ("shared_buffer", "bindings/shared_buffer.rs"),
    ("transform2d", "bindings/transform2d.rs"),
    ("transform3d", "bindings/transform3d.rs"),
];

#[test]
fn bindings_declares_the_four_modules_and_each_file_is_one_block() {
    let bindings = source("bindings.rs");
    for (module, file) in CHILDREN {
        assert_eq!(
            format!("\n{bindings}")
                .matches(&format!("\nmod {module};\n"))
                .count(),
            1,
            "bindings.rs declares `mod {module};` once"
        );
        let child = source(file);
        assert_eq!(
            format!("\n{child}").matches("\nimpl Engine {\n").count(),
            1,
            "{file} holds one column-0 `impl Engine {{` block"
        );
        assert_eq!(
            child.matches("#[cfg(").count(),
            0,
            "{file} holds no `#[cfg(` line"
        );
    }
}
