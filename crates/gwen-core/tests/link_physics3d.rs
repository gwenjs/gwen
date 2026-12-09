//! `Physics3DLink` owns the 3D physics world: the exported `Engine` holds one gated field for it,
//! the link source names no physics-engine path, takes narrow parts and never the engine, and
//! `add_body` takes the world before it checks the kind. Source scans, std only, no feature gate.

use std::fs;
use std::path::Path;

/// Text of a source file under the crate root; a missing file reads as an empty text.
fn read_source(relative: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
    fs::read_to_string(path).unwrap_or_default()
}

/// `(name, type)` of each `physics3d`-gated field of `pub struct Engine`. Doc lines, comments
/// and other attributes do not hide a field; a field declared over several lines is one field.
fn physics3d_gated_fields(text: &str) -> Vec<(String, String)> {
    let body = text.split("pub struct Engine {").nth(1).unwrap_or_default();
    let body = body.split("\n}").next().unwrap_or_default();
    let (mut fields, mut decl, mut gated) = (Vec::new(), String::new(), false);
    for line in body.lines().map(str::trim) {
        if line.is_empty() || line.starts_with("//") {
            continue;
        } else if line.starts_with("#[") {
            gated |= line.contains("feature = \"physics3d\"");
            continue;
        }
        decl = format!("{decl} {line}");
        let open = |a: char, b: char| decl.matches(a).count() == decl.matches(b).count();
        if line.ends_with(',') && open('<', '>') && open('[', ']') {
            if let Some((name, kind)) = decl.trim().trim_end_matches(',').split_once(':') {
                if gated {
                    let kind = kind.split_whitespace().collect::<Vec<_>>().join(" ");
                    fields.push((name.to_string(), kind));
                }
            }
            (decl, gated) = (String::new(), false);
        }
    }
    fields
}

fn pair(name: &str, kind: &str) -> (String, String) {
    (name.to_string(), kind.to_string())
}

#[test]
fn engine_holds_one_physics3d_field_of_type_physics3d_link() {
    // Zero gated fields: another feature and an ungated field stay out.
    let zero =
        "pub struct Engine {\n    #[cfg(feature = \"physics2d\")]\n    a: A,\n    b: B,\n}\n";
    assert_eq!(physics3d_gated_fields(zero), Vec::<(String, String)>::new());
    // Gated fields: a doc line after the attribute, then a field over several lines.
    let two = "pub struct Engine {\n    #[cfg(feature = \"physics3d\")]\n    /// doc\n    a: A,\n    #[cfg(feature = \"physics3d\")]\n    path: Box<\n        [Node; 4],\n    >,\n}\n";
    assert_eq!(
        physics3d_gated_fields(two),
        [pair("a", "A"), pair("path", "Box< [Node; 4], >")]
    );

    let bindings = read_source("src/bindings.rs");
    assert_ne!(bindings.len(), 0, "src/bindings.rs exists");
    assert_eq!(
        physics3d_gated_fields(&bindings),
        [pair("physics3d", "Physics3DLink")],
        "the physics3d-gated fields of Engine"
    );
}

/// How many times a text names the `rapier3d` crate.
fn rapier3d_hits(text: &str) -> usize {
    text.matches("rapier3d").count()
}

#[test]
fn link_source_names_no_rapier3d_path() {
    // A text with the name is found; a text without it is clean.
    assert_eq!(rapier3d_hits("use rapier3d::prelude::RigidBody;"), 1);
    assert_eq!(rapier3d_hits("use crate::physics3d::PhysicsWorld3D;"), 0);

    for file in ["src/link.rs", "src/link/physics3d.rs"] {
        let text = read_source(file);
        assert_ne!(text.len(), 0, "link source exists: {file}");
        assert_eq!(rapier3d_hits(&text), 0, "{file} names no rapier3d path");
    }
}

/// Index of the char after the one that closes the group opened at `open_at`, which holds
/// `open`. `None` when the group never closes.
fn group_end(text: &str, open_at: usize, open: char, close: char) -> Option<usize> {
    let mut depth = 0usize;
    for (at, ch) in text[open_at..].char_indices() {
        depth += usize::from(ch == open);
        if ch == close {
            depth -= 1;
            if depth == 0 {
                return Some(open_at + at + ch.len_utf8());
            }
        }
    }
    None
}

/// `(parameters, body)` of the first `fn <name>(` of a text. The parameters are one text, white
/// space folded to one space and wrapped as `, a, b, `, so a whole parameter is `, a, `. `None`
/// when the fn is absent or its groups never close.
fn fn_parts(text: &str, name: &str) -> Option<(String, String)> {
    let head = format!("fn {name}(");
    let open_params = text.find(&head)? + head.len() - 1;
    let end_params = group_end(text, open_params, '(', ')')?;
    let inner = text[open_params + 1..end_params - 1].trim_end_matches([',', ' ', '\n']);
    let params = format!(
        ", {}, ",
        inner.split_whitespace().collect::<Vec<_>>().join(" ")
    );
    let open_body = end_params + text[end_params..].find('{')?;
    let end_body = group_end(text, open_body, '{', '}')?;
    Some((params, text[open_body..end_body].to_string()))
}

/// How many times a text holds `word` as a whole word: no identifier char on either side.
fn whole_word_hits(text: &str, word: &str) -> usize {
    let is_ident = |ch: char| ch.is_alphanumeric() || ch == '_';
    text.match_indices(word)
        .filter(|(at, _)| {
            let before = text[..*at].chars().next_back();
            let after = text[at + word.len()..].chars().next();
            !before.is_some_and(is_ident) && !after.is_some_and(is_ident)
        })
        .count()
}

/// The narrow parts each link fn takes: `(fn name, parameter that must be there)`.
const NARROW_PARAMS: [(&str, &str); 6] = [
    ("step", "nodes: &mut TransformSystem3D"),
    ("step", "entities: &EntityManager"),
    ("add_body", "nodes: &mut TransformSystem3D"),
    ("add_body", "entities: &EntityManager"),
    ("overlap_shape", "buffers: &mut SharedBuffers"),
    ("check_shared_u32_slots", "buffers: &SharedBuffers"),
];

/// Problems of a link source against the narrow-parts rule: a missing fn, a missing narrow
/// parameter, a whole-word `EngineCore` or `Engine`, a `bindings::` path.
fn narrow_parts_problems(text: &str) -> Vec<String> {
    let mut problems = Vec::new();
    for (name, wanted) in NARROW_PARAMS {
        match fn_parts(text, name) {
            None => problems.push(format!("no fn {name}")),
            Some((params, _)) if !params.contains(&format!(", {wanted}, ")) => {
                problems.push(format!("fn {name} lacks `{wanted}`"));
            }
            Some(_) => {}
        }
    }
    for word in ["EngineCore", "Engine"] {
        if whole_word_hits(text, word) != 0 {
            problems.push(format!("names `{word}`"));
        }
    }
    if text.contains("bindings::") {
        problems.push("names `bindings::`".to_string());
    }
    problems
}

#[test]
fn link_takes_narrow_parts_and_never_the_engine() {
    // Good: the four fns with the narrow parts, one over two lines; `Engines` is another word.
    let good = "// Engines are not named.\nimpl L {\n\
        pub fn step(&mut self, delta: f32, nodes: &mut TransformSystem3D, entities: &EntityManager) -> R { Ok(()) }\n\
        pub fn add_body(&mut self, slot: u32, nodes: &mut TransformSystem3D,\n    entities: &EntityManager) -> R { Ok(true) }\n\
        pub fn overlap_shape(&mut self, x: f32, buffers: &mut SharedBuffers) -> R { Ok(0) }\n\
        pub fn check_shared_u32_slots(&self, ptr: usize, buffers: &SharedBuffers) -> R { Ok(()) }\n}\n";
    assert_eq!(narrow_parts_problems(good), Vec::<String>::new());
    // A `&mut EngineCore` in place of the transform part is refused, twice.
    let core = good.replace(
        "nodes: &mut TransformSystem3D, entities",
        "nodes: &mut EngineCore, entities",
    );
    assert_eq!(
        narrow_parts_problems(&core),
        [
            "fn step lacks `nodes: &mut TransformSystem3D`".to_string(),
            "names `EngineCore`".to_string(),
        ]
    );
    // A whole-word `Engine` and a `bindings::` path are refused.
    let engine = format!("use crate::bindings::Engine;\n{good}");
    assert_eq!(
        narrow_parts_problems(&engine),
        [
            "names `Engine`".to_string(),
            "names `bindings::`".to_string()
        ]
    );
    // A shared-buffers part taken as `&mut` is refused for the read-only check.
    let loose = good.replace("buffers: &SharedBuffers", "buffers: &mut SharedBuffers");
    assert_eq!(
        narrow_parts_problems(&loose),
        ["fn check_shared_u32_slots lacks `buffers: &SharedBuffers`".to_string()]
    );
    let physics3d = read_source("src/link/physics3d.rs");
    assert_eq!(
        narrow_parts_problems(&physics3d),
        Vec::<String>::new(),
        "src/link/physics3d.rs takes narrow parts and names no engine"
    );
    let link = read_source("src/link.rs");
    assert_ne!(link.len(), 0, "src/link.rs exists");
    assert_eq!(
        narrow_parts_problems(&link).len(),
        6,
        "src/link.rs holds no fn"
    );
}

/// Problems of a link source against the `add_body` order: world, then kind, then
/// `BodyAlreadyExists`; and no use of the surface `check_body_kind`.
fn add_body_order_problems(text: &str) -> Vec<String> {
    let mut problems = Vec::new();
    if text.contains("check_body_kind") {
        problems.push("names `check_body_kind`".to_string());
    }
    let Some((_, body)) = fn_parts(text, "add_body") else {
        problems.push("no fn add_body".to_string());
        return problems;
    };
    let world = body.find("self.world");
    let kind = body.find("check_kind(");
    let exists = body.find("has_body(");
    for (label, at) in [
        ("self.world", world),
        ("check_kind(", kind),
        ("has_body(", exists),
    ] {
        if at.is_none() {
            problems.push(format!("add_body holds no `{label}`"));
        }
    }
    if world >= kind && world.is_some() && kind.is_some() {
        problems.push("the kind check comes before the world take".to_string());
    }
    if kind >= exists && kind.is_some() && exists.is_some() {
        problems.push("the kind check comes after has_body".to_string());
    }
    problems
}

#[test]
fn link_add_body_takes_the_world_before_the_kind() {
    let take = "let Some(world) = self.world.as_mut() else { return Err(E::NoWorld); };";
    let exists = "if world.has_body(slot) { return Err(E::Exists); }";
    let body = |lines: [&str; 3]| {
        let lines = lines.join("\n  ");
        format!("impl L {{\n fn add_body(&mut self, slot: u32) -> R {{\n  {lines}\n  Ok(true)\n }}\n}}\n")
    };
    let good = body([take, "check_kind(kind)?;", exists]);
    assert_eq!(add_body_order_problems(&good), Vec::<String>::new());
    // The kind check before the world take is refused.
    let kind_first = body(["check_kind(kind)?;", take, exists]);
    assert_eq!(
        add_body_order_problems(&kind_first),
        ["the kind check comes before the world take".to_string()]
    );
    // A body with no kind check is refused.
    let none = body([take, "", exists]);
    assert_eq!(
        add_body_order_problems(&none),
        ["add_body holds no `check_kind(`".to_string()]
    );
    let physics3d = read_source("src/link/physics3d.rs");
    assert_ne!(
        physics3d.len(),
        0,
        "link source exists: src/link/physics3d.rs"
    );
    assert_eq!(
        add_body_order_problems(&physics3d),
        Vec::<String>::new(),
        "src/link/physics3d.rs: world, then kind, then BodyAlreadyExists"
    );
    let link = read_source("src/link.rs");
    assert_eq!(
        link.matches("check_body_kind").count(),
        0,
        "src/link.rs names no check_body_kind"
    );
}
