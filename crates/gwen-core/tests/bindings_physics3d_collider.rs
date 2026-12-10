//! Layout of the 3D collider and kinematic exports: `bindings/physics3d/collider.rs` holds the
//! collider management exports and `kinematic.rs` the kinematic exports. `bindings/physics3d.rs`
//! holds the two body helpers.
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

const COLLIDER_EXPORTS: [&str; 12] = [
    "physics3d_add_box_collider",
    "physics3d_add_sphere_collider",
    "physics3d_add_capsule_collider",
    "physics3d_add_heightfield_collider",
    "physics3d_update_heightfield_collider",
    "physics3d_add_mesh_collider",
    "physics3d_rebuild_mesh_collider",
    "physics3d_add_convex_collider",
    "physics3d_load_bvh_collider",
    "physics3d_bulk_spawn_static_boxes",
    "physics3d_add_compound_collider",
    "physics3d_remove_collider",
];

#[test]
fn collider_holds_the_twelve_collider_exports_and_bindings_holds_none() {
    let collider = source("bindings/physics3d/collider.rs");
    let bindings = source("bindings.rs");
    for name in COLLIDER_EXPORTS {
        assert_eq!(
            collider.matches(&format!("pub fn {name}(")).count(),
            1,
            "collider.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{collider}").matches(block).count(),
        1,
        "collider.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn collider_and_kinematic_hold_no_cfg_line_and_helpers_live_in_physics3d() {
    let bindings = source("bindings.rs");
    let physics3d = source("bindings/physics3d.rs");
    let header = "Physics 3D \u{2014} Collider management";
    let collider = source("bindings/physics3d/collider.rs");
    assert_eq!(
        collider.matches(header).count(),
        1,
        "collider.rs holds the collider section header"
    );
    assert_eq!(
        bindings.matches(header).count(),
        0,
        "bindings.rs no longer holds the collider section header"
    );
    for file in ["collider.rs", "kinematic.rs"] {
        let text = source(&format!("bindings/physics3d/{file}"));
        assert_eq!(text.is_empty(), false, "{file} exists");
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
    let kinematic = source("bindings/physics3d/kinematic.rs");
    assert_eq!(
        kinematic
            .lines()
            .any(|line| line == "use super::body_found;"),
        true,
        "kinematic.rs imports `body_found` from physics3d.rs"
    );
    assert_eq!(
        kinematic
            .lines()
            .any(|line| line == "use super::super::{Engine, Physics3DError};"),
        true,
        "kinematic.rs imports `Engine` and `Physics3DError` from bindings.rs"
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
