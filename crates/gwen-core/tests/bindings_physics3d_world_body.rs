//! Layout of the 3D world and body exports: `bindings/physics3d.rs` declares `nav`, `world`
//! and `body`. `world` holds the lifecycle exports and `body` holds the body exports.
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

const BODY_EXPORTS: [&str; 11] = [
    "physics3d_remove_body",
    "physics3d_has_body",
    "physics3d_get_body_state",
    "physics3d_set_body_state",
    "physics3d_get_linear_velocity",
    "physics3d_set_linear_velocity",
    "physics3d_get_angular_velocity",
    "physics3d_set_angular_velocity",
    "physics3d_apply_impulse",
    "physics3d_get_body_kind",
    "physics3d_set_body_kind",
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

/// Assert that `file` defines every export once, in one column-0 block, and `bindings` none.
fn assert_moved(file_name: &str, file: &str, bindings: &str, exports: &[&str]) {
    for name in exports {
        assert_eq!(
            file.matches(&format!("pub fn {name}(")).count(),
            1,
            "{file_name} defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{file}").matches(block).count(),
        1,
        "{file_name} holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

#[test]
fn world_holds_the_five_lifecycle_exports_and_bindings_holds_none() {
    assert_moved(
        "world.rs",
        &source("bindings/physics3d/world.rs"),
        &source("bindings.rs"),
        &WORLD_EXPORTS,
    );
}

#[test]
fn body_holds_the_eleven_body_exports_and_bindings_holds_none() {
    assert_moved(
        "body.rs",
        &source("bindings/physics3d/body.rs"),
        &source("bindings.rs"),
        &BODY_EXPORTS,
    );
}

#[test]
fn physics3d_declares_nav_world_and_body_only() {
    let physics3d = source("bindings/physics3d.rs");
    let mut lines = code_lines(&physics3d);
    lines.sort_unstable();
    assert_eq!(
        lines,
        vec!["mod body;", "mod nav;", "mod world;"],
        "bindings/physics3d.rs holds only the three module declarations"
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
fn moved_files_hold_no_cfg_line_and_helpers_stay_in_bindings() {
    let bindings = source("bindings.rs");
    for name in ["world.rs", "body.rs"] {
        let file = source(&format!("bindings/physics3d/{name}"));
        assert_eq!(file.is_empty(), false, "{name} exists");
        assert_eq!(
            file.matches("cfg(feature = \"physics3d\")").count(),
            0,
            "{name} holds no physics3d cfg line"
        );
        for helper in ["body_found", "check_body_kind"] {
            assert_eq!(
                file.matches(&format!("fn {helper}(")).count(),
                0,
                "{name} does not define `{helper}`"
            );
        }
    }
    for helper in ["body_found", "check_body_kind"] {
        assert_eq!(
            bindings.matches(&format!("fn {helper}(")).count(),
            1,
            "bindings.rs still defines `{helper}` once"
        );
    }
    let body = source("bindings/physics3d/body.rs");
    let uses: Vec<&str> = code_lines(&body)
        .into_iter()
        .filter(|line| line.starts_with("use "))
        .collect();
    for helper in ["body_found", "check_body_kind"] {
        assert_eq!(
            uses.iter().any(|line| line.contains(helper)),
            true,
            "body.rs reaches `{helper}` by a `use` path"
        );
    }
}
