//! Layout of the 3D build exports: `bindings/physics3d/build.rs` holds the two exports of the
//! build buffer.
//!
//! The test reads the source files. It needs no feature and no engine.

use std::fs;
use std::path::PathBuf;

/// Source text of a file under `src`, or an empty string when the file is absent.
fn source(relative: &str) -> String {
    let path: PathBuf = [env!("CARGO_MANIFEST_DIR"), "src", relative]
        .iter()
        .collect();
    fs::read_to_string(path).unwrap_or_default()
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
