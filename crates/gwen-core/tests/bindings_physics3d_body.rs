//! Layout of the 3D body exports: `bindings/physics3d/body.rs` holds the body management
//! exports. `bindings/physics3d.rs` holds the two body helpers.
//!
//! The tests read the source files. They need no feature and no engine.

use std::fs;
use std::path::PathBuf;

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

#[test]
fn body_holds_the_eleven_body_exports_and_bindings_holds_none() {
    let body = source("bindings/physics3d/body.rs");
    let bindings = source("bindings.rs");
    for name in BODY_EXPORTS {
        assert_eq!(
            body.matches(&format!("pub fn {name}(")).count(),
            1,
            "body.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{body}").matches(block).count(),
        1,
        "body.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn body_holds_no_cfg_line_and_imports_the_helpers_of_physics3d() {
    let body = source("bindings/physics3d/body.rs");
    let physics3d = source("bindings/physics3d.rs");
    let bindings = source("bindings.rs");
    assert_eq!(body.is_empty(), false, "body.rs exists");
    assert_eq!(
        body.matches("cfg(feature = \"physics3d\")").count(),
        0,
        "body.rs holds no physics3d cfg line"
    );
    assert_eq!(
        body.lines()
            .any(|line| line == "use super::{body_found, check_body_kind};"),
        true,
        "body.rs imports both helpers from physics3d.rs"
    );
    assert_eq!(
        body.lines()
            .any(|line| line == "use super::super::{Engine, Physics3DError};"),
        true,
        "body.rs imports `Engine` and `Physics3DError` from bindings.rs"
    );
    for helper in ["body_found", "check_body_kind"] {
        assert_eq!(
            body.matches(&format!("fn {helper}(")).count(),
            0,
            "body.rs does not define `{helper}`"
        );
        assert_eq!(
            body.matches(&format!("{helper}(")).count() > 0,
            true,
            "body.rs calls `{helper}`"
        );
        assert_eq!(
            physics3d.matches(&format!("fn {helper}(")).count(),
            1,
            "physics3d.rs defines `{helper}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {helper}(")).count(),
            0,
            "bindings.rs does not define `{helper}`"
        );
    }
}
