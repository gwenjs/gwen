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
