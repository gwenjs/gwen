//! Layout of the 3D character controller exports: `bindings/physics3d/character.rs` holds the
//! seven character controller exports.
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

const CHARACTER_EXPORTS: [&str; 7] = [
    "physics3d_add_character_controller",
    "physics3d_character_controller_move",
    "physics3d_character_listen",
    "physics3d_get_cc_sab_ptr",
    "physics3d_get_character_meets_ptr",
    "physics3d_get_max_cc_entities",
    "physics3d_remove_character_controller",
];

#[test]
fn character_holds_the_seven_character_exports_and_bindings_holds_none() {
    let character = source("bindings/physics3d/character.rs");
    let bindings = source("bindings.rs");
    for name in CHARACTER_EXPORTS {
        assert_eq!(
            character.matches(&format!("pub fn {name}(")).count(),
            1,
            "character.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{character}").matches(block).count(),
        1,
        "character.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}
