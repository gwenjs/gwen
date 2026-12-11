//! The 3D navigation state (grid and path buffer) lives in `NavState3D`, held by `Physics3DLink`
//! beside the world. The world source names none of it.
//!
//! The tests read the source files. They need no feature and no engine.

use std::fs;
use std::path::{Path, PathBuf};

const FORBIDDEN: [&str; 3] = ["NavGrid3D", "nav_grid", "path_buffer"];

/// Text of a source file under the crate root; a missing file reads as an empty text.
fn source(relative: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    fs::read_to_string(path).unwrap_or_default()
}

/// Every `.rs` file under `dir` (relative to the crate root), recursively.
fn rust_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            files.extend(rust_files(&path));
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            files.push(path);
        }
    }
    files
}

/// Lines of `text` that hold a forbidden name, as `file:line: text`.
fn offending_lines(label: &str, text: &str) -> Vec<String> {
    text.lines()
        .enumerate()
        .filter(|(_, line)| FORBIDDEN.iter().any(|name| line.contains(name)))
        .map(|(index, line)| format!("{label}:{}: {}", index + 1, line.trim()))
        .collect()
}

#[test]
fn world_holds_no_nav_state() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/physics3d");
    let mut offenders = offending_lines("physics3d/world.rs", &source("src/physics3d/world.rs"));
    let world_dir = root.join("world");
    let files = rust_files(&world_dir);
    assert_ne!(files.len(), 0, "physics3d/world/ holds no .rs file to scan");
    for file in files {
        let text = fs::read_to_string(&file).unwrap_or_default();
        let label = file
            .strip_prefix(&root)
            .unwrap_or(&file)
            .display()
            .to_string();
        offenders.extend(offending_lines(&label, &text));
    }
    assert_eq!(
        offenders,
        Vec::<String>::new(),
        "the world holds no nav grid and no path buffer"
    );
}

#[test]
fn link_holds_the_nav_state_and_pathfinding_defines_it() {
    let link = source("src/link/physics3d.rs");
    let pathfinding = source("src/physics3d/pathfinding.rs");
    assert_eq!(
        link.matches("nav: Option<NavState3D>").count(),
        1,
        "link/physics3d.rs declares `nav: Option<NavState3D>` once"
    );
    assert_eq!(
        pathfinding.matches("struct NavState3D").count(),
        1,
        "physics3d/pathfinding.rs defines `struct NavState3D` once"
    );
}
