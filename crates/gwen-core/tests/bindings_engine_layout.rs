//! Layout of the entity, component, query, bulk, 2D transform, 3D transform and shared buffer
//! exports: `bindings.rs` declares the seven modules `entity`, `component`, `query`, `bulk`,
//! `transform2d`, `transform3d` and `shared_buffer`. Each holds its section of `Engine`.
//!
//! `testing.rs` holds the test helpers (none is a wasm export) and `build_tools.rs` holds the
//! two `build_bvh_*` exports behind the `build-tools` feature.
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

const ENTITY_EXPORTS: [&str; 4] = [
    "create_entity",
    "delete_entity",
    "count_entities",
    "is_alive",
];

const COMPONENT_EXPORTS: [&str; 15] = [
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
    "set_entity_dormant",
    "is_entity_dormant",
    "register_query",
    "query_chunks",
    "release_query",
];

const BULK_EXPORTS: [&str; 6] = [
    "get_components_bulk",
    "set_components_bulk",
    "query_read_bulk",
    "query_write_bulk",
    "bulk_destroy",
    "bulk_spawn_with_transforms",
];

const QUERY_EXPORTS: [&str; 7] = [
    "update_entity_archetype",
    "remove_entity_from_query",
    "get_entity_generation",
    "query_entities",
    "query_entities_to_buffer",
    "get_query_result_ptr",
    "get_query_result_capacity",
];

const TRANSFORM2D_EXPORTS: [&str; 19] = [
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
    "transform_history_snap",
    "mark_entity_teleport",
];

const TRANSFORM3D_EXPORTS: [&str; 11] = [
    "transform3d_add",
    "transform3d_set_position",
    "transform3d_set_rotation",
    "transform3d_set_scale",
    "transform3d_set_parent",
    "transform3d_mark_teleport",
    "transform3d_has",
    "transform3d_read_world",
    "transform3d_history_commit",
    "transform3d_history_snap",
    "transform3d_history_ptr",
];

const SHARED_BUFFER_EXPORTS: [&str; 3] = [
    "alloc_shared_buffer",
    "free_shared_buffer",
    "sync_transforms_to_buffer",
];

#[test]
fn entity_exports_live_in_entity_rs() {
    assert_exports("bindings/entity.rs", &ENTITY_EXPORTS);
}

#[test]
fn component_exports_live_in_component_rs() {
    assert_exports("bindings/component.rs", &COMPONENT_EXPORTS);
}

#[test]
fn bulk_exports_live_in_bulk_rs() {
    assert_exports("bindings/bulk.rs", &BULK_EXPORTS);
}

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

const CHILDREN: [(&str, &str); 7] = [
    ("bulk", "bindings/bulk.rs"),
    ("component", "bindings/component.rs"),
    ("entity", "bindings/entity.rs"),
    ("query", "bindings/query.rs"),
    ("shared_buffer", "bindings/shared_buffer.rs"),
    ("transform2d", "bindings/transform2d.rs"),
    ("transform3d", "bindings/transform3d.rs"),
];

#[test]
fn bindings_declares_the_seven_modules_and_each_file_is_one_block() {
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

#[test]
fn testing_helpers_live_in_testing_rs() {
    let child = source("bindings/testing.rs");
    let bindings = source("bindings.rs");
    assert_eq!(
        child.matches("pub fn testing_shrink_query_buffer(").count(),
        1,
        "bindings/testing.rs defines `testing_shrink_query_buffer` once"
    );
    assert_eq!(
        bindings.matches("fn testing_shrink_query_buffer(").count(),
        0,
        "bindings.rs no longer defines `testing_shrink_query_buffer`"
    );
    assert_eq!(
        format!("\n{bindings}").matches("\nmod testing;\n").count(),
        1,
        "bindings.rs declares `mod testing;` once"
    );
    // The doc comment of the helper names the attribute to say it is absent: skip comments.
    let code_uses = child
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .filter(|line| line.contains("wasm_bindgen"))
        .count();
    assert_eq!(
        code_uses, 0,
        "bindings/testing.rs holds no `wasm_bindgen`: the helper is not an export"
    );
}

#[test]
fn the_four_other_helpers_live_in_testing_rs() {
    assert_exports(
        "bindings/testing.rs",
        &[
            "is_body_enabled",
            "physics3d_is_body_enabled",
            "check_shared_u32_slots",
            "physics3d_path_buffer",
        ],
    );
    let child = source("bindings/testing.rs");
    // The docs of the helpers name the attribute to say it is absent: skip comments.
    let code_uses = child
        .lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .filter(|line| line.contains("wasm_bindgen"))
        .count();
    assert_eq!(
        code_uses, 0,
        "bindings/testing.rs holds no `wasm_bindgen`: the helpers are not exports"
    );
    // The accessors stay private in bindings.rs; testing.rs calls them as a child module.
    let bindings = source("bindings.rs");
    for accessor in ["fn world3d(", "fn world3d_mut("] {
        assert_eq!(
            bindings.matches(accessor).count(),
            1,
            "bindings.rs defines `{accessor}` once"
        );
        assert_eq!(
            child.matches(accessor).count(),
            0,
            "bindings/testing.rs does not define `{accessor}`"
        );
    }
}

#[test]
fn build_tools_exports_live_in_build_tools_rs() {
    assert_exports(
        "bindings/build_tools.rs",
        &["build_bvh_buffer", "build_bvh_from_glb"],
    );
    let child = source("bindings/build_tools.rs");
    assert_eq!(
        child.matches("#[cfg(").count(),
        0,
        "bindings/build_tools.rs holds no `#[cfg(` line"
    );
    assert_eq!(
        child.matches("impl Engine").count(),
        0,
        "bindings/build_tools.rs holds no `impl Engine`"
    );
    let bindings = source("bindings.rs");
    assert_eq!(
        format!("\n{bindings}")
            .matches("\n#[cfg(feature = \"build-tools\")]\nmod build_tools;\n")
            .count(),
        1,
        "bindings.rs declares `mod build_tools;` once, under the build-tools feature"
    );
    assert_eq!(
        format!("\n{bindings}")
            .matches(
                "\n#[cfg(feature = \"build-tools\")]\npub use build_tools::{build_bvh_buffer, build_bvh_from_glb};\n"
            )
            .count(),
        1,
        "bindings.rs re-exports the two build_bvh functions once, under the build-tools feature"
    );
}
