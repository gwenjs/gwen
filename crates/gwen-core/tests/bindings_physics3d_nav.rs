//! Layout of the 3D pathfinding exports: `bindings.rs` declares `physics3d`, which declares
//! `nav`, which holds the exports.
//!
//! The tests read the source files. They need no feature and no engine.

use std::fs;
use std::path::PathBuf;

const EXPORTS: [&str; 3] = [
    "physics3d_init_navgrid_3d",
    "physics3d_find_path_3d",
    "physics3d_get_path_buffer_ptr_3d",
];

/// Source text of a file under `src/bindings`, or an empty string when the file is absent.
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
fn bindings_declares_physics3d_and_physics3d_declares_nav() {
    let bindings = source("bindings.rs");
    assert_eq!(
        bindings
            .matches(
                "#[cfg(feature = \"physics3d\")]
mod physics3d;
"
            )
            .count(),
        1,
        "bindings.rs must declare `mod physics3d;` directly under the physics3d cfg"
    );
    assert_eq!(
        bindings.matches("mod physics3d;").count(),
        1,
        "bindings.rs declares physics3d once"
    );

    let physics3d = source("bindings/physics3d.rs");
    assert_eq!(
        code_lines(&physics3d),
        vec!["mod nav;"],
        "bindings/physics3d.rs holds only `mod nav;`"
    );
    assert_eq!(
        physics3d.matches("wasm_bindgen").count(),
        0,
        "bindings/physics3d.rs holds no export"
    );
}

#[test]
fn nav_holds_the_three_pathfinding_exports_and_bindings_holds_none() {
    let nav = source("bindings/physics3d/nav.rs");
    let bindings = source("bindings.rs");

    for name in EXPORTS {
        let definition = format!("pub fn {name}(");
        assert_eq!(
            nav.matches(&definition).count(),
            1,
            "nav.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }

    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{nav}").matches(block).count(),
        1,
        "nav.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );

    let uses: Vec<&str> = code_lines(&nav)
        .into_iter()
        .filter(|line| line.starts_with("use "))
        .collect();
    assert_eq!(
        uses,
        vec![
            "use super::super::{Engine, Physics3DError};",
            "use wasm_bindgen::prelude::*;"
        ],
        "nav.rs imports only the engine, the error and the wasm_bindgen prelude"
    );
}
