//! Layout of the 3D spatial query exports: `bindings/physics3d/query.rs` holds the four
//! spatial queries.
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

const QUERY_EXPORTS: [&str; 4] = [
    "physics3d_cast_ray",
    "physics3d_cast_shape",
    "physics3d_overlap_shape",
    "physics3d_project_point",
];

#[test]
fn query_holds_the_four_spatial_query_exports_and_bindings_holds_none() {
    let query = source("bindings/physics3d/query.rs");
    let bindings = source("bindings.rs");
    for name in QUERY_EXPORTS {
        assert_eq!(
            query.matches(&format!("pub fn {name}(")).count(),
            1,
            "query.rs defines `{name}` once"
        );
        assert_eq!(
            bindings.matches(&format!("fn {name}(")).count(),
            0,
            "bindings.rs no longer defines `{name}`"
        );
    }
    let block = "\n#[wasm_bindgen]\nimpl Engine {\n";
    assert_eq!(
        format!("\n{query}").matches(block).count(),
        1,
        "query.rs holds one column-0 `#[wasm_bindgen]` `impl Engine {{` block"
    );
}
