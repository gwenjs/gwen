//! Which module of `crates/gwen-core/src` may refer to which (#785).
//!
//! Three rules, read as text (std only, no parser):
//! - `surface-ref`: no file outside the WASM surface (`bindings.rs`) holds `bindings::`.
//!   Comment lines and `#[cfg(test)]` items count: doc links and test imports are leaks too.
//! - `js-name`: no code line outside the surface names `wasm_bindgen`, `js_sys` or `web_sys`.
//!   Comment lines do not count.
//! - `root-alias`: the first segment after `crate::` is declared in `lib.rs`, not a re-export.
//!   Code lines only. A brace import is read on one line.
//!
//! Known limit: `use crate::bindings as b;` then `b::Engine` escapes `surface-ref`.
//! Each exception sits in the list of the issue that removes it, in `module_direction/`.
//! Fixtures run before the real scan, so a scanner that ignores its input cannot pass.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

#[path = "module_direction/owner_758_test.rs"]
mod owner_758;
#[path = "module_direction/owner_786_test.rs"]
mod owner_786;
#[path = "module_direction/owner_787_test.rs"]
mod owner_787;
#[path = "module_direction/owner_788_test.rs"]
mod owner_788;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rule {
    SurfaceRef,
    JsName,
    RootAlias,
}

impl Rule {
    fn label(self) -> &'static str {
        match self {
            Rule::SurfaceRef => "surface-ref",
            Rule::JsName => "js-name",
            Rule::RootAlias => "root-alias",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Must go: the owner removes it, then deletes the entry.
    Exception,
    /// Stays for good. Any number of hits is fine.
    Allowed,
}

#[derive(Clone, Copy, Debug)]
pub struct DirectionException {
    pub rule: Rule,
    /// Path under `crates/gwen-core/src`, `/`-separated.
    pub file: &'static str,
    pub kind: Kind,
    /// Matching lines today. Read for `Exception` only.
    pub count: usize,
    /// Issue that removes the exception. Empty for `Allowed`.
    pub owner: &'static str,
}

impl DirectionException {
    pub const fn exception(
        rule: Rule,
        file: &'static str,
        count: usize,
        owner: &'static str,
    ) -> Self {
        Self {
            rule,
            file,
            kind: Kind::Exception,
            count,
            owner,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FailureKind {
    /// No entry, or hits above the count.
    New,
    /// Hits below the count.
    Stale,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct DirectionFailure {
    kind: FailureKind,
    rule: Rule,
    file: String,
    /// Line of the hit. 0 for `Stale`.
    line: usize,
}

/// Permanent entries. The bridge text of `fingerprint.rs` is a deliberate export.
const ALLOWED: &[DirectionException] = &[DirectionException {
    kind: Kind::Allowed,
    ..DirectionException::exception(Rule::JsName, "fingerprint.rs", 0, "")
}];

fn all_entries() -> Vec<DirectionException> {
    let lists = [ALLOWED, owner_758::ENTRIES, owner_786::ENTRIES];
    let more = [owner_787::ENTRIES, owner_788::ENTRIES];
    [lists.concat(), more.concat()].concat()
}

type Files = Vec<(String, String)>;

fn in_surface(file: &str) -> bool {
    file == "bindings.rs" || file.starts_with("bindings/")
}

fn is_ident(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

fn is_comment(line: &str) -> bool {
    line.trim_start().starts_with("//")
}

/// Names declared at column 0 of the crate root text: modules, functions and types.
fn root_declared(lib: &str) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    for line in lib.lines() {
        let rest = line
            .strip_prefix("pub(crate) ")
            .or_else(|| line.strip_prefix("pub "))
            .unwrap_or(line);
        for keyword in ["mod ", "fn ", "struct ", "enum ", "type ", "const "] {
            if let Some(after) = rest.strip_prefix(keyword) {
                let name: String = after.chars().take_while(|c| is_ident(*c)).collect();
                if !name.is_empty() {
                    names.insert(name);
                }
            }
        }
    }
    names
}

/// First segments named by the `crate::` paths of one line.
fn crate_segments(line: &str) -> Vec<String> {
    let mut segments = Vec::new();
    for (at, _) in line.match_indices("crate::") {
        if line[..at].chars().next_back().is_some_and(is_ident) {
            continue;
        }
        let rest = &line[at + "crate::".len()..];
        let Some(group) = rest.strip_prefix('{') else {
            segments.push(rest.chars().take_while(|c| is_ident(*c)).collect());
            continue;
        };
        let mut depth = 0usize;
        let mut item = String::new();
        let mut items = Vec::new();
        for c in group.chars() {
            match c {
                '{' => depth += 1,
                '}' if depth == 0 => break,
                '}' => depth -= 1,
                ',' if depth == 0 => items.push(std::mem::take(&mut item)),
                _ => {}
            }
            if c != ',' || depth > 0 {
                item.push(c);
            }
        }
        items.push(item);
        for item in items {
            segments.push(item.trim().chars().take_while(|c| is_ident(*c)).collect());
        }
    }
    segments
}

/// 1-based lines of `text` that break `rule` in the file labelled `file`.
fn hit_lines(rule: Rule, file: &str, text: &str, declared: &BTreeSet<String>) -> Vec<usize> {
    if rule != Rule::RootAlias && in_surface(file) {
        return Vec::new();
    }
    let broken = |line: &str| match rule {
        Rule::SurfaceRef => line.contains("bindings::"),
        Rule::JsName => {
            !is_comment(line)
                && ["wasm_bindgen", "js_sys", "web_sys"]
                    .iter()
                    .any(|name| line.contains(name))
        }
        Rule::RootAlias => {
            !is_comment(line)
                && crate_segments(line)
                    .iter()
                    .any(|name| !name.is_empty() && name != "self" && !declared.contains(name))
        }
    };
    text.lines()
        .enumerate()
        .filter(|(_, line)| broken(line))
        .map(|(index, _)| index + 1)
        .collect()
}

fn check(
    rule: Rule,
    entries: &[DirectionException],
    files: &Files,
    declared: &BTreeSet<String>,
) -> Vec<DirectionFailure> {
    let mut failures = Vec::new();
    for (file, text) in files {
        let entry = entries.iter().find(|e| e.rule == rule && e.file == file);
        if entry.is_some_and(|e| e.kind == Kind::Allowed) {
            continue;
        }
        let count = entry.map_or(0, |e| e.count);
        let lines = hit_lines(rule, file, text, declared);
        for line in lines.iter().skip(count) {
            failures.push(failure(FailureKind::New, rule, file, *line));
        }
        if lines.len() < count {
            failures.push(failure(FailureKind::Stale, rule, file, 0));
        }
    }
    for entry in entries {
        let seen = files.iter().any(|(file, _)| file == entry.file);
        if entry.rule == rule && entry.kind == Kind::Exception && entry.count > 0 && !seen {
            failures.push(failure(FailureKind::Stale, rule, entry.file, 0));
        }
    }
    failures
}

fn failure(kind: FailureKind, rule: Rule, file: &str, line: usize) -> DirectionFailure {
    DirectionFailure {
        kind,
        rule,
        file: file.to_string(),
        line,
    }
}

fn message(failure: &DirectionFailure, entries: &[DirectionException]) -> String {
    let rule = failure.rule.label();
    match failure.kind {
        FailureKind::New => format!(
            "new {rule} in {}:{}: remove the reference, or ask the owner of the layering rule",
            failure.file, failure.line
        ),
        FailureKind::Stale => {
            let owner = entries
                .iter()
                .find(|e| e.rule == failure.rule && e.file == failure.file)
                .map_or("", |e| e.owner);
            format!(
                "stale {rule} entry for {} (owner {owner}): remove the entry from the list",
                failure.file
            )
        }
    }
}

fn one(file: &str, text: &str) -> Files {
    vec![(file.to_string(), text.to_string())]
}

fn exception(rule: Rule, file: &'static str, count: usize) -> DirectionException {
    DirectionException::exception(rule, file, count, "#test")
}

fn new_at(rule: Rule, file: &str, line: usize) -> Vec<DirectionFailure> {
    vec![failure(FailureKind::New, rule, file, line)]
}

fn run(rule: Rule, entries: &[DirectionException], files: &Files) -> Vec<DirectionFailure> {
    check(rule, entries, files, &BTreeSet::new())
}

#[test]
fn new_surface_ref_leak_names_file_rule_and_line() -> Result<(), String> {
    let files = one("physics3d/x.rs", "use crate::bindings::Engine;\n");
    let failures = run(Rule::SurfaceRef, &[], &files);
    assert_eq!(failures, new_at(Rule::SurfaceRef, "physics3d/x.rs", 1));
    assert_eq!(
        message(&failures[0], &[]),
        "new surface-ref in physics3d/x.rs:1: remove the reference, or ask the owner of the layering rule"
    );
    real_scan_surface_ref_and_js_name_match_day_one_lists()
}

#[test]
fn scanner_boundaries_for_surface_ref_and_js_name() -> Result<(), String> {
    let new = new_at;
    let none = Vec::<DirectionFailure>::new();

    // surface-ref: empty text, brace import, doc link, `#[cfg(test)]` item, inside the surface.
    let sref = |file: &str, text: &str| run(Rule::SurfaceRef, &[], &one(file, text));
    assert_eq!(sref("a.rs", ""), none);
    assert_eq!(
        sref("a.rs", "use crate::{bindings::Engine, ecs::CoreError};\n"),
        new(Rule::SurfaceRef, "a.rs", 1)
    );
    assert_eq!(
        sref("a.rs", "//! [`E`]: crate::bindings::Engine::go\n"),
        new(Rule::SurfaceRef, "a.rs", 1)
    );
    assert_eq!(
        sref(
            "a.rs",
            "fn a() {}\n#[cfg(test)]\nmod t {\n    use crate::bindings::Engine;\n}\n"
        ),
        new(Rule::SurfaceRef, "a.rs", 4)
    );
    assert_eq!(sref("bindings.rs", "use crate::bindings::Engine;\n"), none);
    assert_eq!(
        sref("bindings/x.rs", "use crate::bindings::Engine;\n"),
        none
    );

    let js = |file: &str, text: &str| run(Rule::JsName, &[], &one(file, text));
    assert_eq!(js("physics2d/x.rs", ""), none);
    assert_eq!(
        js(
            "physics2d/x.rs",
            "fn a() {}\nweb_sys::console::log_1(&m);\n"
        ),
        new(Rule::JsName, "physics2d/x.rs", 2)
    );
    assert_eq!(
        js("a.rs", "use wasm_bindgen::prelude::*;\n"),
        new(Rule::JsName, "a.rs", 1)
    );
    assert_eq!(
        js("a.rs", "fn a() -> js_sys::Array { todo }\n"),
        new(Rule::JsName, "a.rs", 1)
    );
    assert_eq!(js("physics2d/x.rs", "// web_sys::console::log_1\n"), none);
    assert_eq!(js("physics2d/x.rs", "/// wasm_bindgen docs\n"), none);
    assert_eq!(js("bindings.rs", "web_sys::console::log_1(&m);\n"), none);
    real_scan_surface_ref_and_js_name_match_day_one_lists()
}

#[test]
fn known_exception_at_count_passes_and_one_more_fails() -> Result<(), String> {
    let entries = [exception(Rule::SurfaceRef, "a.rs", 1)];
    let at = one("a.rs", "use crate::bindings::Engine;\n");
    assert_eq!(run(Rule::SurfaceRef, &entries, &at), vec![]);

    let above = one(
        "a.rs",
        "use crate::bindings::Engine;\nuse crate::bindings::Other;\n",
    );
    assert_eq!(
        run(Rule::SurfaceRef, &entries, &above),
        new_at(Rule::SurfaceRef, "a.rs", 2)
    );

    let two = [exception(Rule::SurfaceRef, "a.rs", 2)];
    let three = one(
        "a.rs",
        "// crate::bindings::A\n// crate::bindings::B\n// crate::bindings::C\n",
    );
    assert_eq!(
        run(Rule::SurfaceRef, &two, &three),
        new_at(Rule::SurfaceRef, "a.rs", 3)
    );

    let other = [exception(Rule::JsName, "a.rs", 1)];
    assert_eq!(run(Rule::SurfaceRef, &other, &at).len(), 1);

    let allowed = [DirectionException {
        kind: Kind::Allowed,
        ..exception(Rule::JsName, "a.rs", 0)
    }];
    let many = one("a.rs", "use web_sys::A;\nuse web_sys::B;\nuse js_sys::C;\n");
    assert_eq!(run(Rule::JsName, &allowed, &many), vec![]);
    real_scan_surface_ref_and_js_name_match_day_one_lists()
}

#[test]
fn stale_exception_asks_to_remove_the_entry() -> Result<(), String> {
    let entries = [exception(Rule::SurfaceRef, "a.rs", 2)];
    let stale = vec![failure(FailureKind::Stale, Rule::SurfaceRef, "a.rs", 0)];

    let zero = one("a.rs", "fn a() {}\n");
    let failures = run(Rule::SurfaceRef, &entries, &zero);
    assert_eq!(failures, stale);
    assert_eq!(
        message(&failures[0], &entries),
        "stale surface-ref entry for a.rs (owner #test): remove the entry from the list"
    );

    let below = one("a.rs", "use crate::bindings::Engine;\n");
    assert_eq!(run(Rule::SurfaceRef, &entries, &below), stale);

    let at = one("a.rs", "use crate::bindings::A;\nuse crate::bindings::B;\n");
    assert_eq!(run(Rule::SurfaceRef, &entries, &at), vec![]);

    let gone = one("b.rs", "fn b() {}\n");
    assert_eq!(run(Rule::SurfaceRef, &entries, &gone), stale);
    real_scan_root_alias_has_no_hit()
}

fn read_src() -> Result<Files, String> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    walk(&root, &root, &mut files)?;
    files.sort();
    Ok(files)
}

fn walk(root: &Path, dir: &Path, files: &mut Files) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|err| format!("{}: {err}", dir.display()))? {
        let path = entry.map_err(|err| err.to_string())?.path();
        if path.is_dir() {
            walk(root, &path, files)?;
            continue;
        }
        if path.extension().and_then(|ext| ext.to_str()) != Some("rs") {
            continue;
        }
        let text = fs::read_to_string(&path).map_err(|err| format!("{}: {err}", path.display()))?;
        let rel = path.strip_prefix(root).unwrap_or(path.as_path());
        let label = rel.to_string_lossy().replace('\\', "/");
        files.push((label, text));
    }
    Ok(())
}

fn total_hits(rule: Rule, files: &Files, declared: &BTreeSet<String>) -> usize {
    files
        .iter()
        .map(|(file, text)| hit_lines(rule, file, text, declared).len())
        .sum()
}

#[test]
fn real_scan_surface_ref_and_js_name_match_day_one_lists() -> Result<(), String> {
    let files = read_src()?;
    let entries = all_entries();
    let declared = BTreeSet::new();
    for rule in [Rule::SurfaceRef, Rule::JsName] {
        let failures: Vec<String> = check(rule, &entries, &files, &declared)
            .iter()
            .map(|f| message(f, &entries))
            .collect();
        assert_eq!(failures, Vec::<String>::new(), "{} failures", rule.label());

        // The scan is not empty: it sees every listed line, and the allowed file too.
        let listed: usize = entries
            .iter()
            .filter(|e| e.rule == rule && e.kind == Kind::Exception)
            .map(|e| e.count)
            .sum();
        let allowed: usize = files
            .iter()
            .filter(|(file, _)| {
                entries
                    .iter()
                    .any(|e| e.rule == rule && e.kind == Kind::Allowed && e.file == file)
            })
            .map(|(file, text)| hit_lines(rule, file, text, &declared).len())
            .sum();
        assert_eq!(
            total_hits(rule, &files, &declared),
            listed + allowed,
            "{} hits",
            rule.label()
        );
        // `fingerprint.rs` holds two js-name lines, `physics3d/debug_warn.rs` one; no `bindings::`.
        assert_eq!(allowed, if rule == Rule::JsName { 3 } else { 0 });
    }
    Ok(())
}

#[test]
fn real_scan_root_alias_has_no_hit() -> Result<(), String> {
    let lib = "mod a;\npub mod b;\npub(crate) fn hook() {}\n    mod nested;\n";
    let declared = root_declared(lib);
    let expected: BTreeSet<String> = ["a", "b", "hook"].iter().map(|s| s.to_string()).collect();
    assert_eq!(declared, expected);
    let alias = |text: &str| check(Rule::RootAlias, &[], &one("x.rs", text), &declared);
    let new1 = new_at(Rule::RootAlias, "x.rs", 1);
    assert_eq!(alias("use crate::CoreError;\n"), new1);
    assert_eq!(alias("use crate::entity::EntityId;\n"), new1);
    assert_eq!(alias("use crate::{CoreError, b::X};\n"), new1);
    assert_eq!(alias("use crate::{b::X, CoreError};\n"), new1);
    assert_eq!(alias("use crate::b::X;\n"), vec![]);
    assert_eq!(alias("use crate::{b::X, a::Y};\n"), vec![]);
    assert_eq!(alias("fn f() { crate::hook(); }\n"), vec![]);
    assert_eq!(alias("// use crate::CoreError;\n"), vec![]);
    assert_eq!(alias(""), vec![]);

    let files = read_src()?;
    let lib_text = files
        .iter()
        .find(|(file, _)| file == "lib.rs")
        .map_or("", |(_, text)| text.as_str());
    let declared = root_declared(lib_text);
    let has = |name: &str| declared.contains(name);
    assert_eq!(
        ["bindings", "ecs", "shared_buffer", "install_panic_hook"].map(has),
        [true; 4]
    );
    assert_eq!(["CoreError", "entity"].map(has), [false; 2]);
    let failures: Vec<String> = check(Rule::RootAlias, &[], &files, &declared)
        .iter()
        .map(|f| message(f, &[]))
        .collect();
    assert_eq!(failures, Vec::<String>::new());
    Ok(())
}
