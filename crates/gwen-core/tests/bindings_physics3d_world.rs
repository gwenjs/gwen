//! Layout of the 3D world lifecycle exports: `bindings/physics3d.rs` declares the eleven modules
//! and holds the two body helpers. `world` holds the lifecycle exports.
//!
//! The tests read the source files. They need no feature and no engine.

use std::fs;
use std::path::PathBuf;

const WORLD_EXPORTS: [&str; 5] = [
    "physics3d_init",
    "physics3d_step",
    "physics3d_take_disabled_slots",
    "physics3d_set_max_linear_velocity",
    "physics3d_add_body",
];

/// Source text of a file under `src`, or an empty string when the file is absent.
fn source(relative: &str) -> String {
    let path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "src", relative]
        .iter()
        .collect();
    fs::read_to_string(path).unwrap_or_default()
}

fn code_lines(text: &str) -> Vec<&str> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .collect()
}

#[test]
fn world_holds_the_five_lifecycle_exports_and_bindings_holds_none() {
    let world = source("bindings/physics3d/world.rs");
    let bindings = source("bindings.rs");
    for name in WORLD_EXPORTS {
        assert_eq!(
            world.matches(&format!("pub fn {name}(")).count(),
            1,
            "world.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{world}").matches(block).count(),
        1,
        "world.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

const HELPER_SIGNATURES: [&str; 2] = [
    "fn body_found(found: bool, slot: u32) -> Result<bool, Physics3DError> {",
    "fn check_body_kind(kind: u8) -> Result<(), Physics3DError> {",
];

#[test]
fn physics3d_declares_the_eleven_modules_and_the_two_helpers() {
    let physics3d = source("bindings/physics3d.rs");
    let mut lines = code_lines(&physics3d);
    lines.sort_unstable();
    let mut expected = vec![
        "mod body;",
        "mod build;",
        "mod character;",
        "mod collider;",
        "mod event;",
        "mod force;",
        "mod joint;",
        "mod kinematic;",
        "mod nav;",
        "mod query;",
        "mod world;",
        "use super::Physics3DError;",
        HELPER_SIGNATURES[0],
        HELPER_SIGNATURES[1],
        "if found {",
        "Ok(true)",
        "} else {",
        "Err(Physics3DError::BodyNotFound { slot })",
        "}",
        "}",
        "if kind > 2 {",
        "return Err(Physics3DError::InvalidBodyKind { kind });",
        "}",
        "Ok(())",
        "}",
    ];
    expected.sort_unstable();
    assert_eq!(
        lines, expected,
        "bindings/physics3d.rs holds the eleven module declarations, one import and the two helpers"
    );
    assert_eq!(
        physics3d.matches("wasm_bindgen").count(),
        0,
        "bindings/physics3d.rs holds no export"
    );
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn world_holds_no_cfg_line_and_helpers_live_in_physics3d() {
    let world = source("bindings/physics3d/world.rs");
    let physics3d = source("bindings/physics3d.rs");
    let bindings = source("bindings.rs");
    assert_eq!(world.is_empty(), false, "world.rs exists");
    assert_eq!(
        world.matches("cfg(feature = \"physics3d\")").count(),
        0,
        "world.rs holds no physics3d cfg line"
    );
    for helper in ["body_found", "check_body_kind"] {
        assert_eq!(
            world.matches(&format!("fn {helper}(")).count(),
            0,
            "world.rs does not define `{helper}`"
        );
        assert_eq!(
            bindings.matches(&format!("fn {helper}(")).count(),
            0,
            "bindings.rs does not define `{helper}`"
        );
        assert_eq!(
            physics3d.matches(&format!("pub fn {helper}(")).count(),
            0,
            "physics3d.rs keeps `{helper}` private"
        );
    }
    for signature in HELPER_SIGNATURES {
        assert_eq!(
            physics3d.matches(signature).count(),
            1,
            "physics3d.rs defines `{signature}` once"
        );
    }
    assert_eq!(
        physics3d.matches("pub(").count(),
        0,
        "physics3d.rs holds no `pub(` item"
    );
    assert_eq!(
        physics3d.matches("cfg(feature = \"physics3d\")").count(),
        0,
        "physics3d.rs holds no physics3d cfg line"
    );
}

const BUILD_EXPORTS: [&str; 2] = ["physics3d_reserve_body_buffer", "physics3d_build_bodies"];

#[test]
fn build_holds_the_two_build_exports_and_bindings_holds_none() {
    let build = source("bindings/physics3d/build.rs");
    let bindings = source("bindings.rs");
    for name in BUILD_EXPORTS {
        assert_eq!(
            build.matches(&format!("pub fn {name}(")).count(),
            1,
            "build.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs does not define `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{build}").matches(block).count(),
        1,
        "build.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}
