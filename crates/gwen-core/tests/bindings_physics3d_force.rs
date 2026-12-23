//! Layout of the 3D force, query and character exports: `bindings/physics3d/force.rs` holds the
//! force, torque, gravity, CCD, lock and sleep exports, `query.rs` the spatial queries and
//! `character.rs` the character controller. `bindings/physics3d.rs` holds the two body helpers.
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

const FORCE_EXPORTS: [&str; 12] = [
    "physics3d_add_force",
    "physics3d_add_torque",
    "physics3d_add_force_at_point",
    "physics3d_set_gravity_scale",
    "physics3d_get_gravity_scale",
    "physics3d_set_ccd_enabled",
    "physics3d_lock_translations",
    "physics3d_lock_rotations",
    "physics3d_set_body_sleeping",
    "physics3d_is_body_sleeping",
    "physics3d_wake_all",
    "physics3d_set_body_solver_iterations",
];

const HEADERS: [(&str, &str); 3] = [
    (
        "bindings/physics3d/force.rs",
        "// ─── Physics 3D — RFC-09: Forces, torques, gravity scale, locks, sleep ────",
    ),
    (
        "bindings/physics3d/query.rs",
        "// ─── Physics 3D — Spatial queries (RFC-07) ────────────────────────────────",
    ),
    (
        "bindings/physics3d/character.rs",
        "// ─── Physics 3D — Character Controller (RFC-09D) ──────────────────────────",
    ),
];

#[test]
fn force_holds_the_twelve_force_exports_and_bindings_holds_none() {
    let force = source("bindings/physics3d/force.rs");
    let bindings = source("bindings.rs");
    for name in FORCE_EXPORTS {
        assert_eq!(
            force.matches(&format!("pub fn {name}(")).count(),
            1,
            "force.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{force}").matches(block).count(),
        1,
        "force.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn force_query_and_character_hold_their_headers_no_cfg_line_and_helpers_live_in_physics3d() {
    let bindings = source("bindings.rs");
    let physics3d = source("bindings/physics3d.rs");
    for (file, header) in HEADERS {
        let text = source(file);
        assert_eq!(text.is_empty(), false, "{file} exists");
        assert_eq!(
            text.matches(header).count(),
            1,
            "{file} holds its section header once"
        );
        assert_eq!(
            bindings.matches(header).count(),
            0,
            "bindings.rs no longer holds the header of {file}"
        );
        assert_eq!(
            text.matches("cfg(feature = \"physics3d\")").count(),
            0,
            "{file} holds no physics3d cfg line"
        );
        for helper in ["body_found", "check_body_kind"] {
            assert_eq!(
                text.matches(&format!("fn {helper}(")).count(),
                0,
                "{file} does not define `{helper}`"
            );
        }
    }
    let force = source("bindings/physics3d/force.rs");
    assert_eq!(
        force.lines().any(|line| line == "use super::body_found;"),
        true,
        "force.rs imports `body_found` from physics3d.rs"
    );
    assert_eq!(
        force
            .lines()
            .any(|line| line == "use super::super::{Engine, Physics3DError};"),
        true,
        "force.rs imports `Engine` and `Physics3DError` from bindings.rs"
    );
    for helper in ["body_found", "check_body_kind"] {
        assert_eq!(
            bindings.matches(&format!("fn {helper}(")).count(),
            0,
            "bindings.rs does not define `{helper}`"
        );
        assert_eq!(
            physics3d.matches(&format!("fn {helper}(")).count(),
            1,
            "physics3d.rs defines `{helper}` once"
        );
    }
}
