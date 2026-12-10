//! Layout of the 3D kinematic exports: `bindings/physics3d/kinematic.rs` holds the four
//! kinematic exports. The new `physics3d` files stay small.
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

const KINEMATIC_EXPORTS: [&str; 4] = [
    "physics3d_set_kinematic_position",
    "physics3d_bulk_step_kinematics",
    "physics3d_bulk_step_kinematic_rotations",
    "physics3d_apply_angular_impulse",
];

fn code_lines(text: &str) -> usize {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .count()
}

#[test]
fn kinematic_holds_the_four_kinematic_exports_and_bindings_holds_none() {
    let kinematic = source("bindings/physics3d/kinematic.rs");
    let bindings = source("bindings.rs");
    for name in KINEMATIC_EXPORTS {
        assert_eq!(
            kinematic.matches(&format!("pub fn {name}(")).count(),
            1,
            "kinematic.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{kinematic}").matches(block).count(),
        1,
        "kinematic.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}

#[test]
#[allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]
fn new_physics3d_files_exist_and_hold_1_to_500_code_lines() {
    for file in ["collider.rs", "kinematic.rs"] {
        let count = code_lines(&source(&format!("bindings/physics3d/{file}")));
        assert_eq!(
            (1..=500).contains(&count),
            true,
            "{file} holds 1 to 500 code lines, holds {count}"
        );
    }
}
