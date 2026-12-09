//! `Physics2DLink` owns the 2D physics state: the exported `Engine` holds one gated field for it,
//! and the link source names no physics-engine path. Source scans, std only, no feature gate.

use std::fs;
use std::path::Path;

/// Text of a source file under the crate root; a missing file reads as an empty text.
fn read_source(relative: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    fs::read_to_string(path).unwrap_or_default()
}

/// `(name, type)` of each `physics2d`-gated field of `pub struct Engine`. Doc lines, comments
/// and other attributes do not hide a field; a field declared over several lines is one field.
fn physics2d_gated_fields(text: &str) -> Vec<(String, String)> {
    let mut fields = Vec::new();
    let mut inside = false;
    let mut gated = false;
    let mut open: Option<String> = None;
    for line in text.lines() {
        let trimmed = line.trim();
        if !inside {
            inside = trimmed == "pub struct Engine {";
            continue;
        }
        if let Some(decl) = open.as_mut() {
            decl.push(' ');
            decl.push_str(trimmed);
        } else if trimmed == "}" {
            break;
        } else if trimmed.is_empty() || trimmed.starts_with("//") {
            continue;
        } else if trimmed.starts_with("#[") {
            gated |= trimmed.contains("feature = \"physics2d\"");
            continue;
        } else {
            open = Some(trimmed.to_string());
        }
        let complete = open.as_deref().is_some_and(|decl| {
            let depth = |open: char, close: char| {
                decl.matches(open).count() as isize - decl.matches(close).count() as isize
            };
            decl.ends_with(',') && depth('<', '>') == 0 && depth('[', ']') == 0
        });
        if complete {
            if let Some(decl) = open.take() {
                if gated {
                    let decl = decl.trim_end_matches(',');
                    if let Some((name, kind)) = decl.split_once(':') {
                        let kind = kind.split_whitespace().collect::<Vec<_>>().join(" ");
                        fields.push((name.trim().to_string(), kind));
                    }
                }
            }
            gated = false;
        }
    }
    fields
}

/// How many times a text names the `rapier2d` crate.
fn rapier2d_hits(text: &str) -> usize {
    text.matches("rapier2d").count()
}

fn pair(name: &str, kind: &str) -> (String, String) {
    (name.to_string(), kind.to_string())
}

#[test]
fn engine_holds_one_physics2d_field_of_type_physics2d_link() {
    // Zero gated fields.
    let zero = "pub struct Engine {\n    core: EngineCore,\n    #[cfg(feature = \"physics3d\")]\n    world3: Option<World3>,\n}\n";
    assert_eq!(physics2d_gated_fields(zero), Vec::<(String, String)>::new());
    // One gated field, doc line between the attribute and the field.
    let one = "pub struct Engine {\n    core: EngineCore,\n    #[cfg(feature = \"physics2d\")]\n    /// doc\n    link: Link,\n}\n";
    assert_eq!(physics2d_gated_fields(one), [pair("link", "Link")]);
    // Two gated fields; the ungated one stays out.
    let two = "pub struct Engine {\n    #[cfg(feature = \"physics2d\")]\n    a: A,\n    b: B,\n    #[cfg(feature = \"physics2d\")]\n    c: Option<C>,\n}\n";
    assert_eq!(
        physics2d_gated_fields(two),
        [pair("a", "A"), pair("c", "Option<C>")]
    );
    // One field declared over several lines.
    let split = "pub struct Engine {\n    #[cfg(feature = \"physics2d\")]\n    path: Box<\n        [Node; 4],\n    >,\n}\n";
    assert_eq!(
        physics2d_gated_fields(split),
        [pair("path", "Box< [Node; 4], >")]
    );

    let bindings = read_source("src/bindings.rs");
    assert_ne!(bindings.len(), 0, "src/bindings.rs exists");
    assert_eq!(
        physics2d_gated_fields(&bindings),
        [pair("physics2d", "Physics2DLink")],
        "the physics2d-gated fields of Engine"
    );
}

#[test]
fn link_source_names_no_rapier2d_path() {
    // A text with the name is found; a text without it is clean.
    assert_eq!(rapier2d_hits("use rapier2d::prelude::RigidBody;"), 1);
    assert_eq!(rapier2d_hits("use crate::physics2d::PhysicsWorld;"), 0);

    let link = read_source("src/link.rs");
    let physics2d = read_source("src/link/physics2d.rs");
    assert_ne!(link.len(), 0, "link source exists: src/link.rs");
    assert_ne!(
        physics2d.len(),
        0,
        "link source exists: src/link/physics2d.rs"
    );
    assert_eq!(
        rapier2d_hits(&link),
        0,
        "src/link.rs names no rapier2d path"
    );
    assert_eq!(
        rapier2d_hits(&physics2d),
        0,
        "src/link/physics2d.rs names no rapier2d path"
    );
}

/// The link state names the surface must not touch.
const LINK_STATE_NAMES: [&str; 3] = ["pose_book", "path_buffer", "read_scratch"];

/// `(line number, name)` of each field access to a link state name on a code line. An access is a
/// `.`, the name, then one char that is not an identifier char and not `(`; a line end counts.
/// Lines that start with `//` are not code.
fn link_state_accesses(text: &str) -> Vec<(usize, String)> {
    let mut found = Vec::new();
    for (index, line) in text.lines().enumerate() {
        if line.trim_start().starts_with("//") {
            continue;
        }
        for name in LINK_STATE_NAMES {
            let needle = format!(".{name}");
            for (at, _) in line.match_indices(&needle) {
                let after = line[at + needle.len()..].chars().next();
                let is_access = match after {
                    None => true,
                    Some(next) => !(next.is_alphanumeric() || next == '_' || next == '('),
                };
                if is_access {
                    found.push((index + 1, name.to_string()));
                }
            }
        }
    }
    found
}

#[test]
fn bindings_holds_no_field_access_to_the_link_state() {
    // One access per name is found, whatever follows the name.
    let each = "a.pose_book.checks;\nb.path_buffer.as_mut();\nc.read_scratch[0] = 1.0;\nd.read_scratch = x;\n";
    assert_eq!(
        link_state_accesses(each),
        [
            (1, "pose_book".to_string()),
            (2, "path_buffer".to_string()),
            (3, "read_scratch".to_string()),
            (4, "read_scratch".to_string()),
        ]
    );
    // A name alone on a chain line is found: the line end counts.
    assert_eq!(
        link_state_accesses("self.physics2d\n    .pose_book\n    .resolve();\n"),
        [(2, "pose_book".to_string())]
    );
    // A text with none is clean: a function name, a longer name, a call and a comment.
    let none = "fn physics_get_read_scratch_ptr() {}\nx.path_buffer_ptr();\ny.path_buffer();\n// z.pose_book.checks\n    /// w.read_scratch[0]\n";
    assert_eq!(link_state_accesses(none), Vec::<(usize, String)>::new());

    let bindings = read_source("src/bindings.rs");
    assert_ne!(bindings.len(), 0, "src/bindings.rs exists");
    assert_eq!(
        link_state_accesses(&bindings),
        Vec::<(usize, String)>::new(),
        "src/bindings.rs holds no field access to pose_book, path_buffer or read_scratch"
    );
}
