//! `gwen_core::link` is the one public path of the six bulk physics functions.
//! Source scans, std only, no feature gate. Each scan is proven on small fixtures first,
//! then run on the real files.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const WRAPPERS: [&str; 3] = [
    "physics2d_bulk_sync_from_rapier",
    "physics2d_bulk_sync_to_rapier",
    "physics2d_bulk_apply_impulse",
];
const GENERIC: [&str; 3] = ["sync_from_rapier", "sync_to_rapier", "apply_impulse"];
const LINKS: [&str; 2] = ["Physics2DLink", "Physics3DLink"];

fn crate_path(relative: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(relative)
}

/// Text of a source file under the crate root.
fn read_source(relative: &str) -> io::Result<String> {
    fs::read_to_string(crate_path(relative))
}

/// Every `.rs` file under `dir`, as `(path, text)`.
fn rust_sources(dir: &Path, out: &mut Vec<(PathBuf, String)>) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            rust_sources(&path, out)?;
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            let text = fs::read_to_string(&path)?;
            out.push((path, text));
        }
    }
    Ok(())
}

/// The text without its `//` comment lines (doc comments included).
fn code_only(text: &str) -> String {
    text.lines()
        .filter(|line| !line.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

fn is_ident(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Whether `name` stands in `text` as a whole word.
fn has_word(text: &str, name: &str) -> bool {
    text.match_indices(name).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let after = text[at + name.len()..].chars().next();
        !before.is_some_and(is_ident) && !after.is_some_and(is_ident)
    })
}

/// Names of the modules a code line declares with `pub mod`.
fn pub_mods(text: &str) -> Vec<String> {
    code_only(text)
        .lines()
        .filter_map(|line| line.trim().strip_prefix("pub mod "))
        .map(|rest| rest.trim_end_matches([';', '{', ' ']).to_string())
        .collect()
}

/// How many times `name` is declared with `pub mod`.
fn pub_mod_count(text: &str, name: &str) -> usize {
    pub_mods(text).iter().filter(|have| *have == name).count()
}

/// Text of each `pub use` statement, up to its `;`.
fn pub_use_statements(text: &str) -> Vec<String> {
    let code = code_only(text);
    code.split("pub use ")
        .skip(1)
        .map(|rest| rest.split(';').next().unwrap_or_default().to_string())
        .collect()
}

/// Names a `pub use` statement brings in: the last segment of each path, `*` for a glob.
fn pub_use_names(text: &str) -> Vec<String> {
    let mut names = Vec::new();
    for statement in pub_use_statements(text) {
        let list = statement.replace(['{', '}'], ",");
        for item in list.split(',') {
            let item = item.trim();
            if item.is_empty() {
                continue;
            }
            let last = item.rsplit("::").next().unwrap_or_default().trim();
            if !last.is_empty() {
                names.push(last.to_string());
            }
        }
    }
    names
}

/// How many times `needle` stands in `text`.
fn count(text: &str, needle: &str) -> usize {
    text.matches(needle).count()
}

/// How many times code names `physics_common::bulk::` with one of the three generic functions:
/// in a path call, or in a `use` list, on one line or several.
fn generic_path_hits(text: &str) -> usize {
    let code = code_only(text);
    code.match_indices("physics_common::bulk::")
        .filter(|(at, _)| {
            let span = code[*at..].split([';', '(']).next().unwrap_or_default();
            GENERIC.iter().any(|name| has_word(span, name))
        })
        .count()
}

#[test]
fn lib_declares_no_pub_bulk_ops_physics2d_module() -> Result<(), io::Error> {
    let name = "bulk_ops_physics2d";
    assert_eq!(pub_mod_count("pub mod bulk_ops_physics2d;", name), 1);
    assert_eq!(
        pub_mod_count("#[cfg(a)]\n    pub mod bulk_ops_physics2d {", name),
        1
    );
    assert_eq!(pub_mod_count("mod bulk_ops_physics2d;", name), 0);
    assert_eq!(pub_mod_count("// pub mod bulk_ops_physics2d;", name), 0);
    assert_eq!(pub_mod_count("pub mod bulk_ops_physics2d_more;", name), 0);
    assert_eq!(pub_mod_count("", name), 0);

    let lib = read_source("src/lib.rs")?;
    assert_ne!(lib.len(), 0);
    assert_eq!(
        pub_mod_count(&lib, name),
        0,
        "src/lib.rs still declares `pub mod {name}`"
    );
    Ok(())
}

#[test]
fn link_re_exports_the_six_bulk_functions_by_name() -> Result<(), io::Error> {
    let single = "pub use a::b;";
    assert_eq!(pub_use_names(single), vec!["b"]);
    let list = "pub use a::{b, c};\npub use d::e;";
    assert_eq!(pub_use_names(list), vec!["b", "c", "e"]);
    let multi = "pub use a::{\n    b,\n    // pub use z::y;\n    c,\n};";
    assert_eq!(pub_use_names(multi), vec!["b", "c"]);
    assert_eq!(pub_use_names("pub use a::*;"), vec!["*"]);
    assert_eq!(pub_use_names("use a::b;"), Vec::<String>::new());
    assert_eq!(pub_use_names(""), Vec::<String>::new());

    let link = read_source("src/link.rs")?;
    assert_ne!(link.len(), 0);
    let names = pub_use_names(&link);
    let missing: Vec<&str> = WRAPPERS
        .iter()
        .chain(GENERIC.iter())
        .copied()
        .filter(|name| !names.iter().any(|have| have == name))
        .collect();
    assert_eq!(
        missing,
        Vec::<&str>::new(),
        "src/link.rs `pub use` names miss these functions"
    );
    assert_eq!(
        names.iter().filter(|name| *name == "*").count(),
        0,
        "src/link.rs re-exports with a glob"
    );
    assert_eq!(
        pub_mods(&link),
        Vec::<String>::new(),
        "src/link.rs declares a `pub mod`"
    );
    Ok(())
}

#[test]
fn bindings_reaches_the_wrappers_through_link() -> Result<(), io::Error> {
    let fixture = "[`crate::link::f`] f(); crate::link::f(); crate::bulk_ops_physics2d::g";
    assert_eq!(count(fixture, "crate::link::f"), 2);
    assert_eq!(count(fixture, "crate::bulk_ops_physics2d"), 1);
    assert_eq!(count("crate::link::f", "crate::link::f"), 1);
    assert_eq!(count("", "crate::link::f"), 0);

    let bindings = read_source("src/bindings/physics2d/bulk.rs")?;
    assert_ne!(bindings.len(), 0);
    assert_eq!(
        count(&bindings, "crate::bulk_ops_physics2d"),
        0,
        "src/bindings/physics2d/bulk.rs still names `crate::bulk_ops_physics2d`"
    );
    for wrapper in WRAPPERS {
        assert_eq!(
            count(&bindings, &format!("crate::link::{wrapper}")),
            2,
            "src/bindings/physics2d/bulk.rs: `crate::link::{wrapper}` must stand in the doc link and the call"
        );
    }
    Ok(())
}

#[test]
fn no_source_names_the_generic_bulk_path() -> Result<(), io::Error> {
    let hit = "crate::physics_common::bulk::sync_from_rapier::<12>(e)";
    assert_eq!(generic_path_hits(hit), 1);
    let listed = "use x::physics_common::bulk::{apply_impulse, rows_bytes};";
    assert_eq!(generic_path_hits(listed), 1);
    let multi = "use x::physics_common::bulk::{\n    rows_bytes,\n    sync_to_rapier,\n};";
    assert_eq!(generic_path_hits(multi), 1);
    let two = "physics_common::bulk::apply_impulse(); physics_common::bulk::sync_to_rapier(";
    assert_eq!(generic_path_hits(two), 2);
    assert_eq!(
        generic_path_hits("use x::physics_common::bulk::rows_bytes;"),
        0
    );
    assert_eq!(
        generic_path_hits("pub use crate::physics_common::bulk::*;"),
        0
    );
    assert_eq!(
        generic_path_hits("// crate::physics_common::bulk::sync_from_rapier("),
        0
    );
    let wrapper = "physics_common::bulk::rows_bytes(); physics2d_bulk_sync_from_rapier(";
    assert_eq!(generic_path_hits(wrapper), 0);
    assert_eq!(generic_path_hits("sync_from_rapier()"), 0);
    assert_eq!(generic_path_hits(""), 0);

    let mut sources = Vec::new();
    rust_sources(&crate_path("src"), &mut sources)?;
    assert_ne!(sources.len(), 0);
    let naming: Vec<String> = sources
        .iter()
        .filter(|(_, text)| generic_path_hits(text) > 0)
        .map(|(path, _)| path.display().to_string())
        .collect();
    assert_eq!(
        naming,
        Vec::<String>::new(),
        "these files name the generic bulk path instead of `crate::link::`"
    );
    Ok(())
}

/// Text of a source file under the crate root, empty when the file is missing,
/// so a missing file fails on an assertion about its content.
fn read_or_empty(relative: &str) -> String {
    read_source(relative).unwrap_or_default()
}

/// Whether the crate root holds `relative`.
fn crate_has(relative: &str) -> bool {
    crate_path(relative).exists()
}

/// The six bulk functions and the two links `src/link.rs` re-exports, sorted.
fn expected_link_names() -> Vec<String> {
    let mut names: Vec<String> = WRAPPERS
        .iter()
        .chain(GENERIC.iter())
        .chain(LINKS.iter())
        .map(|name| (*name).to_string())
        .collect();
    names.sort();
    names
}

/// Whether the `pub use` statements of `text` bring in a glob.
fn has_pub_glob(text: &str) -> bool {
    pub_use_names(text).iter().any(|name| name == "*")
}

/// Whether code declares `mod name;` (private or `pub`).
fn declares_mod(text: &str, name: &str) -> bool {
    let plain = format!("mod {name};");
    let public = format!("pub mod {name};");
    code_only(text)
        .lines()
        .any(|line| line.trim() == plain || line.trim() == public)
}

/// Whether code declares `mod name;` with no `#[cfg` line right above it.
fn declares_ungated_mod(text: &str, name: &str) -> bool {
    let wanted = format!("mod {name};");
    let code = code_only(text);
    let lines: Vec<&str> = code
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    lines
        .iter()
        .enumerate()
        .any(|(at, line)| *line == wanted && !(at > 0 && lines[at - 1].starts_with("#[cfg")))
}

/// Code of `text` outside its `use` statements, one line or several.
fn code_outside_use(text: &str) -> String {
    let mut kept = Vec::new();
    let mut in_use = false;
    let code = code_only(text);
    for line in code.lines() {
        let trimmed = line.trim_start();
        if in_use || trimmed.starts_with("use ") || trimmed.starts_with("pub use ") {
            in_use = !line.contains(';');
            continue;
        }
        kept.push(line);
    }
    kept.join("\n")
}

/// Whether some line of `text` starts with `use `, or holds `#[cfg(doc)]`.
fn has_use_or_cfg_doc(text: &str) -> bool {
    text.lines()
        .any(|line| line.trim_start().starts_with("use ") || line.contains("#[cfg(doc)]"))
}

/// What is wrong with the `**Bulk ops**` line of a crate doc. Empty when it is right.
fn bulk_line_problems(text: &str, exists: impl Fn(&str) -> bool) -> Vec<String> {
    let Some(line) = text.lines().find(|line| line.contains("**Bulk ops**")) else {
        return vec!["no `**Bulk ops**` line".to_string()];
    };
    let mut problems = Vec::new();
    if line.replacen("**Bulk ops**", "", 1).contains('*') {
        problems.push("the line holds a `*`".to_string());
    }
    let paths: Vec<&str> = line.split('`').skip(1).step_by(2).collect();
    if !paths.contains(&"bulk_ops.rs") {
        problems.push("no `bulk_ops.rs`".to_string());
    }
    if !paths.iter().any(|path| path.starts_with("link/")) {
        problems.push("no path under `link/`".to_string());
    }
    for path in paths {
        if !exists(path) {
            problems.push(format!("`{path}` does not exist under src/"));
        }
    }
    problems
}

#[test]
fn link_has_no_glob_re_export() -> Result<(), io::Error> {
    assert_eq!(u8::from(has_pub_glob("pub use a::*;")), 1);
    assert_eq!(u8::from(has_pub_glob("pub use a::{b, *};")), 1);
    assert_eq!(u8::from(has_pub_glob("use super::*;")), 0);
    assert_eq!(u8::from(has_pub_glob("pub use a::{b, c};")), 0);
    assert_eq!(u8::from(has_pub_glob("")), 0);

    let mut sources = vec![(PathBuf::from("src/link.rs"), read_or_empty("src/link.rs"))];
    rust_sources(&crate_path("src/link"), &mut sources)?;
    assert_ne!(sources.len(), 1);
    let globs: Vec<String> = sources
        .iter()
        .filter(|(_, text)| has_pub_glob(text))
        .map(|(path, _)| path.display().to_string())
        .collect();
    assert_eq!(
        globs,
        Vec::<String>::new(),
        "these files under `link` re-export with a glob"
    );
    Ok(())
}

#[test]
fn link_re_exports_only_the_six_functions_and_two_types() {
    let mut names = pub_use_names(&read_or_empty("src/link.rs"));
    names.sort();
    assert_eq!(names, expected_link_names());
}

#[test]
fn wrappers_sit_in_link_physics2d_bulk() {
    let ungated = "//! doc\n\nmod bulk;\n\npub use bulk::f;";
    assert_eq!(u8::from(declares_ungated_mod(ungated, "bulk")), 1);
    assert_eq!(
        u8::from(declares_ungated_mod("#[cfg(a)]\nmod bulk;", "bulk")),
        0
    );
    assert_eq!(u8::from(declares_ungated_mod("// mod bulk;", "bulk")), 0);
    assert_eq!(u8::from(declares_ungated_mod("mod bulk_more;", "bulk")), 0);
    assert_eq!(u8::from(declares_ungated_mod("", "bulk")), 0);
    assert_eq!(u8::from(declares_mod("#[cfg(a)]\nmod bulk;", "bulk")), 1);
    assert_eq!(u8::from(declares_mod("pub mod bulk;", "bulk")), 1);
    assert_eq!(u8::from(declares_mod("// mod bulk;", "bulk")), 0);
    assert_eq!(u8::from(declares_mod("", "bulk")), 0);

    let wrappers = read_or_empty("src/link/physics2d/bulk.rs");
    assert_eq!(
        u8::from(WRAPPERS.iter().all(|name| has_word(&wrappers, name))),
        1,
        "src/link/physics2d/bulk.rs misses a wrapper, or is absent"
    );
    assert_eq!(
        u8::from(crate_has("src/link/bulk_ops_physics2d.rs")),
        0,
        "src/link/bulk_ops_physics2d.rs is still there"
    );
    assert_eq!(
        u8::from(declares_ungated_mod(
            &read_or_empty("src/link/physics2d.rs"),
            "bulk"
        )),
        1,
        "src/link/physics2d.rs must declare `mod bulk;` without a cfg"
    );
    assert_eq!(
        u8::from(declares_mod(
            &read_or_empty("src/link.rs"),
            "bulk_ops_physics2d"
        )),
        0,
        "src/link.rs still declares `mod bulk_ops_physics2d;`"
    );
}

#[test]
fn link_bulk_names_its_types_through_imports() {
    let imported = "use crate::engine::EngineCore;\nfn f(e: &mut EngineCore) {}";
    assert_eq!(code_outside_use(imported), "fn f(e: &mut EngineCore) {}");
    let listed = "use crate::{\n    ecs::error::CoreError,\n};\nfn f() {}";
    assert_eq!(code_outside_use(listed), "fn f() {}");
    let full = "fn f(e: &mut crate::engine::EngineCore) -> crate::ecs::error::CoreError {}";
    assert_eq!(code_outside_use(full), full);
    assert_eq!(code_outside_use("/// [`crate::engine::EngineCore`]"), "");
    assert_eq!(code_outside_use(""), "");

    let bulk = read_or_empty("src/link/bulk.rs");
    assert_ne!(bulk.len(), 0);
    let code = code_outside_use(&bulk);
    for path in ["crate::engine::", "crate::ecs::"] {
        assert_eq!(
            count(&code, path),
            0,
            "src/link/bulk.rs names `{path}` outside a `use` line"
        );
    }
}

#[test]
fn physics_common_bulk_holds_no_cfg_doc_or_use() {
    assert_eq!(u8::from(has_use_or_cfg_doc("use a::b;")), 1);
    assert_eq!(u8::from(has_use_or_cfg_doc("    use a::b;")), 1);
    assert_eq!(u8::from(has_use_or_cfg_doc("#[cfg(doc)]\nfn f() {}")), 1);
    assert_eq!(
        u8::from(has_use_or_cfg_doc("//! use the rows\nfn f() {}")),
        0
    );
    assert_eq!(u8::from(has_use_or_cfg_doc("")), 0);

    let bulk = read_or_empty("src/physics_common/bulk.rs");
    assert_ne!(bulk.len(), 0);
    assert_eq!(
        u8::from(has_use_or_cfg_doc(&bulk)),
        0,
        "src/physics_common/bulk.rs holds a `use` line or `#[cfg(doc)]`"
    );
}

#[test]
fn lib_doc_names_real_bulk_files() {
    let exists = |path: &str| {
        matches!(
            path,
            "bulk_ops.rs" | "link/bulk.rs" | "link/physics2d/bulk.rs"
        )
    };
    let good = "//! - **Bulk ops** (`bulk_ops.rs`, `link/bulk.rs`): batch transfers.";
    assert_eq!(bulk_line_problems(good, exists), Vec::<String>::new());
    let missing = "//! - **Engine core** (`engine.rs`)";
    assert_eq!(bulk_line_problems(missing, exists).len(), 1);
    assert_eq!(bulk_line_problems("", exists).len(), 1);
    let none = "//! - **Bulk ops**: batch transfers.";
    assert_eq!(bulk_line_problems(none, exists).len(), 2);
    let only = "//! - **Bulk ops** (`bulk_ops.rs`): batch transfers.";
    assert_eq!(bulk_line_problems(only, exists).len(), 1);
    let glob = "//! - **Bulk ops** (`bulk_ops*.rs`, `link/bulk.rs`): batch transfers.";
    assert_eq!(bulk_line_problems(glob, exists).len(), 3);
    let absent = "//! - **Bulk ops** (`bulk_ops.rs`, `link/gone.rs`): batch transfers.";
    assert_eq!(bulk_line_problems(absent, exists).len(), 1);

    let lib = read_or_empty("src/lib.rs");
    assert_ne!(lib.len(), 0);
    assert_eq!(
        bulk_line_problems(&lib, |path| crate_has(&format!("src/{path}"))),
        Vec::<String>::new(),
        "the `**Bulk ops**` line of src/lib.rs"
    );
}
