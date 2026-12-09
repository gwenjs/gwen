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
//! - `surface-ceiling`: `bindings.rs` holds no more code lines than the five shares sum to.
//!   The shares are in `module_direction/share_*_test.rs`; a share only goes down.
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

#[path = "module_direction/share_bulk_test.rs"]
mod share_bulk;
#[path = "module_direction/share_entity_test.rs"]
mod share_entity;
#[path = "module_direction/share_state_test.rs"]
mod share_state;
#[path = "module_direction/share_transform2d_test.rs"]
mod share_transform2d;
#[path = "module_direction/share_transform3d_test.rs"]
mod share_transform3d;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rule {
    SurfaceRef,
    JsName,
    RootAlias,
    PhysicsRef,
}

impl Rule {
    fn label(self) -> &'static str {
        match self {
            Rule::SurfaceRef => "surface-ref",
            Rule::JsName => "js-name",
            Rule::RootAlias => "root-alias",
            Rule::PhysicsRef => "physics-ref",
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

/// Crate-root modules gated by a physics feature: a column-0 `#[cfg(..)]` line that names
/// `physics2d` or `physics3d` outside `not(..)`, then, past other attributes, a `mod` line.
fn physics_modules(lib: &str) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    let mut gated = false;
    for line in lib.lines() {
        if line.starts_with("#[cfg(") {
            gated |= !line.contains("not(")
                && ["physics2d", "physics3d"]
                    .iter()
                    .any(|feature| line.contains(&format!("feature = \"{feature}\"")));
            continue;
        }
        if line.trim().is_empty() || line.starts_with("#[") || is_comment(line) {
            continue;
        }
        let rest = line
            .strip_prefix("pub(crate) ")
            .or_else(|| line.strip_prefix("pub "))
            .unwrap_or(line);
        if let Some(after) = rest.strip_prefix("mod ").filter(|_| gated) {
            names.insert(after.chars().take_while(|c| is_ident(*c)).collect());
        }
        gated = false;
    }
    names
}

/// `file` is `module.rs` or sits under `module/`.
fn is_module_file(file: &str, module: &str) -> bool {
    file.strip_prefix(module)
        .is_some_and(|rest| rest == ".rs" || rest.starts_with('/'))
}

/// Files `physics-ref` does not scan: the physics side, the link layer, the surface.
fn physics_side(file: &str, physics: &BTreeSet<String>) -> bool {
    ["link", "build_tools", "bin", "bindings"]
        .iter()
        .any(|module| is_module_file(file, module))
        || physics.iter().any(|module| is_module_file(file, module))
}

/// A `<physics module>::` path segment that starts at an identifier boundary.
fn names_physics(line: &str, physics: &BTreeSet<String>) -> bool {
    physics.iter().any(|module| {
        line.match_indices(&format!("{module}::"))
            .any(|(at, _)| !line[..at].chars().next_back().is_some_and(is_ident))
    })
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
    let skipped = match rule {
        Rule::RootAlias => false,
        Rule::PhysicsRef => physics_side(file, declared),
        _ => in_surface(file),
    };
    if skipped {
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
        Rule::PhysicsRef => names_physics(line, declared),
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
        ["bindings", "ecs", "shared_buffer", "transform"].map(has),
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

/// `line` without string and char literal contents and without a `//` tail.
fn code_part(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::new();
    let mut at = 0;
    while at < chars.len() {
        match chars[at] {
            '/' if chars.get(at + 1) == Some(&'/') => break,
            '"' => {
                at += 1;
                while at < chars.len() && chars[at] != '"' {
                    at += if chars[at] == '\\' { 2 } else { 1 };
                }
                at += 1;
            }
            '\'' if chars.get(at + 1) == Some(&'\\') => {
                at += 3;
                while at < chars.len() && chars[at] != '\'' {
                    at += 1;
                }
                at += 1;
            }
            '\'' if chars.get(at + 2) == Some(&'\'') => at += 3,
            c => {
                out.push(c);
                at += 1;
            }
        }
    }
    out
}

/// Index of the last line of the item that starts at line `start`: the first `;` or the
/// first `}` that closes the item, outside any bracket.
fn item_end(lines: &[&str], start: usize) -> usize {
    let mut depth = 0usize;
    for (at, line) in lines.iter().enumerate().skip(start) {
        if is_comment(line) {
            continue;
        }
        for c in code_part(line).chars() {
            match c {
                '(' | '[' | '{' => depth += 1,
                ')' | ']' => depth = depth.saturating_sub(1),
                '}' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        return at;
                    }
                }
                ';' if depth == 0 => return at,
                _ => {}
            }
        }
    }
    lines.len().saturating_sub(1)
}

/// True when the `cfg` expression holds only if `test` is on: `test`, `all(test, ..)`.
/// `any(..)` and `not(..)` do not require it.
fn requires_test(expr: &str) -> bool {
    let expr = expr.trim();
    if expr == "test" {
        return true;
    }
    let Some(args) = expr
        .strip_prefix("all(")
        .and_then(|rest| rest.strip_suffix(')'))
    else {
        return false;
    };
    let mut depth = 0usize;
    let mut arg = String::new();
    let mut parts = Vec::new();
    for c in args.chars() {
        match c {
            '(' => depth += 1,
            ')' => depth = depth.saturating_sub(1),
            ',' if depth == 0 => {
                parts.push(std::mem::take(&mut arg));
                continue;
            }
            _ => {}
        }
        arg.push(c);
    }
    parts.push(arg);
    parts.iter().any(|part| requires_test(part))
}

/// 1-based code lines of `text`: not blank, not a `//` line, outside any item whose
/// `#[cfg(..)]` requires `test`. Such an item runs from its attribute to its `;` or `}`.
fn code_line_numbers(text: &str) -> Vec<usize> {
    let lines: Vec<&str> = text.lines().collect();
    let mut found = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let line = lines[at];
        let trimmed = line.trim();
        if trimmed.is_empty() || is_comment(line) {
            at += 1;
            continue;
        }
        let test_only = trimmed
            .strip_prefix("#[cfg(")
            .and_then(|rest| rest.strip_suffix(")]"))
            .is_some_and(requires_test);
        if test_only {
            at = item_end(&lines, at) + 1;
            continue;
        }
        found.push(at + 1);
        at += 1;
    }
    found
}

fn code_lines(text: &str) -> usize {
    code_line_numbers(text).len()
}

/// The `surface-ceiling` failure of `bindings.rs`, when its code lines exceed the shares.
fn ceiling_failure(count: usize, sum: usize) -> Option<String> {
    (count > sum).then(|| {
        format!("surface-ceiling: bindings.rs has {count} code lines, the shares sum to {sum}")
    })
}

#[test]
fn surface_ceiling_holds_day_one_shares() -> Result<(), String> {
    // Counter fixtures: blank lines and `//`, `///`, `//!` lines drop.
    assert_eq!(code_lines(""), 0);
    assert_eq!(code_lines("\n   \n// a\n/// b\n//! c\n    // d\n"), 0);
    assert_eq!(code_lines("fn a() {}\n\n// x\nfn b() {}\n"), 2);
    // A one-line test item, a block test item and an `all(test, ..)` item drop.
    assert_eq!(
        code_lines("#[cfg(test)]\nconst A: u32 = 1;\nfn b() {}\n"),
        1
    );
    assert_eq!(
        code_lines("#[cfg(test)]\nmod t {\n    fn x() {\n    }\n}\nfn y() {}\n"),
        1
    );
    let wasm_test =
        "#[cfg(all(test, target_arch = \"wasm32\"))]\nmod t {\n    // c\n}\nfn y() {}\n";
    assert_eq!(code_lines(wasm_test), 1);
    let two_tests =
        "#[cfg(test)]\nfn t() {}\n#[cfg(all(test, feature = \"a\"))]\nfn u() {}\nfn v() {}\n";
    assert_eq!(code_lines(two_tests), 1);
    // `not(test)` and `any(test, ..)` do not require `test`: attribute and item count.
    assert_eq!(code_lines("#[cfg(not(test))]\nfn a() {}\n"), 2);
    assert_eq!(code_lines("#[cfg(any(test, unix))]\nfn a() {}\n"), 2);
    assert_eq!(code_lines("#[cfg(feature = \"a\")]\nfn a() {}\n"), 2);
    // A bracket, a string or a char in a test item does not end it early.
    let braces = "#[cfg(test)]\nmod t {\n    const S: &str = \"}\";\n    const C: char = '}';\n    fn z() -> [u8; 2] {\n        [0; 2]\n    }\n}\nfn y() {}\n";
    assert_eq!(code_lines(braces), 1);
    // An attribute and a doc line between the `cfg` and the item stay inside it.
    let stacked = "#[cfg(test)]\n#[allow(dead_code)]\n/// doc\nfn t() -> [u8; 2] {\n    [0; 2]\n}\nfn y() {}\n";
    assert_eq!(code_lines(stacked), 1);

    // The rule: equal passes, one above fails with the exact text.
    assert_eq!(ceiling_failure(10, 10), None);
    assert_eq!(ceiling_failure(9, 10), None);
    assert_eq!(
        ceiling_failure(11, 10),
        Some("surface-ceiling: bindings.rs has 11 code lines, the shares sum to 10".to_string())
    );

    // The real surface: the five shares are the code lines of `bindings.rs` today.
    let files = read_src()?;
    let surface = files
        .iter()
        .find(|(file, _)| file == "bindings.rs")
        .map_or("", |(_, text)| text.as_str());
    let count = code_lines(surface);
    let sum = share_state::CODE_LINES
        + share_entity::CODE_LINES
        + share_transform2d::CODE_LINES
        + share_transform3d::CODE_LINES
        + share_bulk::CODE_LINES;
    assert_ne!(count, 0, "bindings.rs is not empty");
    assert_eq!(ceiling_failure(count, sum), None);
    assert_eq!(count, sum, "day one: the shares are the count, no slack");
    Ok(())
}

/// Lines of `text` that are a `use` line naming `word`.
fn use_lines_naming(text: &str, word: &str) -> Vec<usize> {
    text.lines()
        .enumerate()
        .filter(|(_, line)| line.trim_start().starts_with("use "))
        .filter(|(_, line)| {
            line.split(|c: char| !is_ident(c))
                .any(|token| token == word)
        })
        .map(|(index, _)| index + 1)
        .collect()
}

#[test]
fn bindings_keeps_strides_on_two_separate_use_lines() -> Result<(), String> {
    let files = read_src()?;
    let surface = files
        .iter()
        .find(|(file, _)| file == "bindings.rs")
        .map_or("", |(_, text)| text.as_str());
    // The history block lives in `engine/history.rs`: no definition stays here.
    for definition in [
        "struct TransformHistory",
        "fn history_pair_bytes(",
        "fn history_pair_bytes_3d(",
        "fn write_history_slot<",
    ] {
        assert_eq!(
            [surface.contains(definition)],
            [false],
            "bindings.rs still defines `{definition}`"
        );
    }
    let flat = use_lines_naming(surface, "TRANSFORM_STRIDE");
    let deep = use_lines_naming(surface, "TRANSFORM3D_STRIDE");
    assert_eq!(flat.len(), 1, "TRANSFORM_STRIDE use lines: {flat:?}");
    assert_eq!(deep.len(), 0, "TRANSFORM3D_STRIDE use lines: {deep:?}");
    Ok(())
}

#[test]
fn engine_files_hold_the_six_methods_and_have_no_direction_hit() -> Result<(), String> {
    let files = read_src()?;
    let text_of = |name: &str| {
        files
            .iter()
            .find(|(file, _)| file == name)
            .map(|(_, text)| text.as_str())
    };
    let lib = text_of("lib.rs").unwrap_or("");
    let declared = root_declared(lib);
    assert_eq!(
        [declared.contains("engine")],
        [true],
        "lib.rs does not declare `engine`"
    );

    // Each file holds its methods: `new` and the two shared-buffer methods in `engine.rs`,
    // the three entity methods in `engine/entity.rs`.
    let holders: [(&str, &[&str]); 6] = [
        (
            "engine.rs",
            &[
                "fn new(",
                "fn alloc_shared_buffer(",
                "fn free_shared_buffer(",
            ],
        ),
        (
            "engine/entity.rs",
            &[
                "fn is_alive(",
                "fn get_entity_generation(",
                "fn live_entity(",
            ],
        ),
        ("engine/history.rs", &["struct TransformHistory"]),
        ("engine/transform2d.rs", &[]),
        ("engine/transform3d.rs", &[]),
        ("engine/bulk.rs", &[]),
    ];
    let mut missing = Vec::new();
    for (name, needles) in holders {
        let Some(text) = text_of(name) else {
            missing.push(format!("{name}: no such file"));
            continue;
        };
        for needle in needles {
            if !text.contains(needle) {
                missing.push(format!("{name}: no `{needle}`"));
            }
        }
    }
    assert_eq!(missing, Vec::<String>::new());

    // No direction hit, and no exception entry, for the engine files.
    let engine_files: Files = files
        .iter()
        .filter(|(file, _)| file == "engine.rs" || file.starts_with("engine/"))
        .cloned()
        .collect();
    assert_eq!(
        engine_files.len(),
        6,
        "engine files: {}",
        engine_files.len()
    );
    let entries = all_entries();
    for rule in [Rule::SurfaceRef, Rule::JsName, Rule::RootAlias] {
        let hits: Vec<String> = engine_files
            .iter()
            .flat_map(|(file, text)| {
                hit_lines(rule, file, text, &declared)
                    .into_iter()
                    .map(move |line| format!("{} {file}:{line}", rule.label()))
            })
            .collect();
        assert_eq!(hits, Vec::<String>::new());
    }
    let listed: Vec<&str> = entries
        .iter()
        .map(|e| e.file)
        .filter(|file| *file == "engine.rs" || file.starts_with("engine/"))
        .collect();
    assert_eq!(listed, Vec::<&str>::new(), "engine files need no exception");
    Ok(())
}

/// Fields `Engine` may hold next to its one `EngineCore`: the physics glue.
const PHYSICS_FIELDS: [&str; 2] = ["physics2d", "physics3d"];

/// `(name, type)` of each field of `pub struct Engine`: doc lines, attributes and blank
/// lines drop, so a `#[cfg]` does not hide a field. `None` when the struct is not there.
fn engine_fields(text: &str) -> Option<Vec<(String, String)>> {
    let lines: Vec<&str> = text.lines().collect();
    let start = lines
        .iter()
        .position(|l| l.trim() == "pub struct Engine {")?;
    let mut fields = Vec::new();
    for line in &lines[start + 1..] {
        let trimmed = line.trim();
        if trimmed == "}" {
            return Some(fields);
        }
        if trimmed.is_empty() || is_comment(line) || trimmed.starts_with("#[") {
            continue;
        }
        let decl = trimmed
            .trim_start_matches("pub(crate) ")
            .trim_start_matches("pub ");
        let (name, ty) = decl.split_once(':')?;
        fields.push((
            name.trim().to_string(),
            ty.trim().trim_end_matches(',').to_string(),
        ));
    }
    None
}

/// The text of `text` without comments and literals, and without any whitespace, so a
/// chain split over lines by rustfmt reads the same as one line.
fn squeezed(text: &str) -> String {
    let code: Vec<String> = text.lines().map(code_part).collect();
    code.join("\n").split_whitespace().collect()
}

/// Body of the one `pub fn <head>` of `squeezed` text (brace to brace), `head` squeezed too.
fn fn_body(squeezed: &str, head: &str) -> Result<String, String> {
    let needle = format!("pubfn{head}");
    let mut starts = squeezed.match_indices(&needle).map(|(at, _)| at);
    let (Some(at), None) = (starts.next(), starts.next()) else {
        return Err(format!("`pub fn {head}` is not found exactly once"));
    };
    let rest = &squeezed[at..];
    let open = rest
        .find('{')
        .ok_or(format!("`pub fn {head}` has no body"))?;
    let mut depth = 0usize;
    for (offset, c) in rest[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Ok(rest[open..open + offset + 1].to_string());
                }
            }
            _ => {}
        }
    }
    Err(format!("`pub fn {head}` is not closed"))
}

/// Every way `bindings.rs` still holds engine state or logic of its own.
fn engine_surface_failures(text: &str) -> Vec<String> {
    let mut failures = Vec::new();
    let Some(fields) = engine_fields(text) else {
        return vec!["no `pub struct Engine {` in bindings.rs".to_string()];
    };
    let cores: Vec<&str> = fields
        .iter()
        .filter(|(_, ty)| ty == "EngineCore")
        .map(|(name, _)| name.as_str())
        .collect();
    if cores.len() != 1 {
        failures.push(format!(
            "Engine holds {} fields of type `EngineCore`, not 1",
            cores.len()
        ));
    }
    for (name, ty) in &fields {
        if ty != "EngineCore" && !PHYSICS_FIELDS.contains(&name.as_str()) {
            failures.push(format!("Engine field `{name}: {ty}` belongs to EngineCore"));
        }
    }
    let flat = squeezed(text);
    for banned in ["EntityManager::new(", "ChunkStore::new(", "fn live_entity("] {
        if flat.contains(&banned.replace(' ', "")) {
            failures.push(format!("bindings.rs still holds `{banned}`"));
        }
    }
    match fn_body(&flat, "new(max_entities:u32)") {
        Ok(body) => {
            let hook = body.find("install_panic_hook(");
            let core = body.find("EngineCore::new(");
            if !matches!((hook, core), (Some(h), Some(c)) if h < c) {
                failures
                    .push("Engine::new must call EngineCore::new after install_panic_hook".into());
            }
            for banned in ["MAX_ENTITIES_LIMIT", "InvalidMaxEntities", "contains("] {
                if body.contains(banned) {
                    failures.push(format!("Engine::new still holds `{banned}`"));
                }
            }
        }
        Err(err) => failures.push(format!("Engine::new: {err}")),
    }
    if let [core] = cores[..] {
        for method in [
            "is_alive",
            "get_entity_generation",
            "alloc_shared_buffer",
            "free_shared_buffer",
        ] {
            let call = format!("self.{core}.{method}(");
            match fn_body(&flat, &format!("{method}(")) {
                Ok(body) if body.contains(&call) => {}
                Ok(_) => failures.push(format!("Engine::{method} does not call `{call}`")),
                Err(err) => failures.push(format!("Engine::{method}: {err}")),
            }
        }
    }
    failures
}

#[test]
fn engine_struct_holds_only_the_core_and_physics_fields() -> Result<(), String> {
    // A surface that delegates: one core, one physics field, chains split by rustfmt.
    let good = "pub struct Engine {\n    /// doc\n    pub(crate) core: EngineCore,\n    #[cfg(feature = \"physics2d\")]\n    physics2d: Physics2DLink,\n}\n\
impl Engine {\n    pub fn new(max_entities: u32) -> Result<Engine, CoreError> {\n        panic_hook::install_panic_hook();\n        Ok(Engine { core: EngineCore::new(max_entities)? })\n    }\n\
    pub fn delete_entity(&mut self) -> bool {\n        self.core.is_alive(0, 0)\n    }\n\
    pub fn is_alive(&self, i: u32, g: u32) -> bool {\n        self\n            .core\n            .is_alive(i, g)\n    }\n\
    pub fn get_entity_generation(&self, i: u32) -> u32 {\n        self.core.get_entity_generation(i)\n    }\n\
    pub fn alloc_shared_buffer(&mut self, n: usize) -> usize {\n        self.core.alloc_shared_buffer(n)\n    }\n\
    pub fn free_shared_buffer(&mut self, p: usize, n: usize) -> Result<(), CoreError> {\n        self.core.free_shared_buffer(p, n)\n    }\n}\n";
    let none = Vec::<String>::new();
    let broken = |from: &str, to: &str| engine_surface_failures(&good.replacen(from, to, 1));
    assert_eq!(engine_surface_failures(good), none);
    // One engine field fails and is named.
    assert_eq!(
        broken("}\nimpl", "    storage: ChunkStore,\n}\nimpl"),
        ["Engine field `storage: ChunkStore` belongs to EngineCore"]
    );
    // No `EngineCore` field fails; a boxed one is not `EngineCore` by value.
    assert_eq!(
        broken("    pub(crate) core: EngineCore,\n", ""),
        ["Engine holds 0 fields of type `EngineCore`, not 1"]
    );
    assert_eq!(
        broken("core: EngineCore", "core: Box<EngineCore>"),
        [
            "Engine holds 0 fields of type `EngineCore`, not 1",
            "Engine field `core: Box<EngineCore>` belongs to EngineCore"
        ]
    );
    assert_eq!(
        engine_surface_failures("fn x() {}\n"),
        ["no `pub struct Engine {` in bindings.rs"]
    );
    // `new` builds the core after the hook, and holds no check of its own.
    let hook = "Engine::new must call EngineCore::new after install_panic_hook";
    assert_eq!(broken("panic_hook::install_panic_hook();", ""), [hook]);
    assert_eq!(
        broken(
            "EngineCore::new(max_entities)?",
            "EntityManager::new(max_entities)"
        ),
        ["bindings.rs still holds `EntityManager::new(`", hook]
    );
    assert_eq!(
        broken(
            "Ok(Engine {",
            "let _ = CoreError::InvalidMaxEntities;\n        Ok(Engine {"
        ),
        ["Engine::new still holds `InvalidMaxEntities`"]
    );
    assert_eq!(
        broken(
            "Ok(Engine {",
            "let _ = [1].contains(&max_entities);\n        Ok(Engine {"
        ),
        ["Engine::new still holds `contains(`"]
    );
    // The private second body of `live_entity` is gone.
    assert_eq!(
        broken(
            "impl Engine {\n",
            "impl Engine {\n    fn live_entity(&self) {}\n"
        ),
        ["bindings.rs still holds `fn live_entity(`"]
    );
    // The call must sit in the body of the export, not in another method.
    assert_eq!(
        broken(
            "self\n            .core\n            .is_alive(i, g)",
            "self.entity_manager.is_alive(i, g)"
        ),
        ["Engine::is_alive does not call `self.core.is_alive(`"]
    );

    let files = read_src()?;
    let surface = files
        .iter()
        .find(|(file, _)| file == "bindings.rs")
        .map_or("", |(_, text)| text.as_str());
    assert_eq!(engine_surface_failures(surface), none);
    Ok(())
}

fn phys(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|name| name.to_string()).collect()
}

fn physics_ref(
    entries: &[DirectionException],
    file: &str,
    text: &str,
    set: &BTreeSet<String>,
) -> Vec<DirectionFailure> {
    check(Rule::PhysicsRef, entries, &one(file, text), set)
}

#[test]
fn physics_ref_new_hit_names_file_rule_and_line() -> Result<(), String> {
    let set = phys(&["physics3d"]);
    let failures = physics_ref(&[], "events.rs", "use crate::physics3d::X;\n", &set);
    assert_eq!(failures, new_at(Rule::PhysicsRef, "events.rs", 1));
    assert_eq!(
        message(&failures[0], &[]),
        "new physics-ref in events.rs:1: remove the reference, or ask the owner of the layering rule"
    );
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn physics_ref_record_boundaries_and_comment_and_test_items_count() -> Result<(), String> {
    let set = phys(&["physics2d", "physics3d"]);
    let none = Vec::<DirectionFailure>::new();
    let hit = |entries: &[DirectionException], text: &str| physics_ref(entries, "a.rs", text, &set);
    // Zero hit passes; a hit at the recorded count passes; count + 1 fails.
    assert_eq!(hit(&[], "fn a() {}\n"), none);
    let one_entry = [exception(Rule::PhysicsRef, "a.rs", 1)];
    assert_eq!(hit(&one_entry, "use crate::physics3d::X;\n"), none);
    let two_hits = "use crate::physics3d::X;\nuse crate::physics3d::Y;\n";
    assert_eq!(
        hit(&one_entry, two_hits),
        new_at(Rule::PhysicsRef, "a.rs", 2)
    );
    let two_entries = [exception(Rule::PhysicsRef, "a.rs", 2)];
    let three = "// crate::physics3d::A\n// crate::physics3d::B\n// crate::physics3d::C\n";
    assert_eq!(
        hit(&two_entries, three),
        new_at(Rule::PhysicsRef, "a.rs", 3)
    );
    // A doc line and a `#[cfg(test)]` item count.
    assert_eq!(
        hit(&[], "//! [`X`]: crate::physics3d::X\n"),
        new_at(Rule::PhysicsRef, "a.rs", 1)
    );
    let in_test = "fn a() {}\n#[cfg(test)]\nmod t {\n    use crate::physics2d::Y;\n}\n";
    assert_eq!(hit(&[], in_test), new_at(Rule::PhysicsRef, "a.rs", 4));
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn physics_ref_stale_record_and_recorded_hit_pass() -> Result<(), String> {
    let set = phys(&["physics2d"]);
    let entries = [exception(Rule::PhysicsRef, "events.rs", 1)];
    let stale = vec![failure(
        FailureKind::Stale,
        Rule::PhysicsRef,
        "events.rs",
        0,
    )];
    let failures = physics_ref(&entries, "events.rs", "fn a() {}\n", &set);
    assert_eq!(failures, stale);
    assert_eq!(
        message(&failures[0], &entries),
        "stale physics-ref entry for events.rs (owner #test): remove the entry from the list"
    );
    assert_eq!(
        physics_ref(&entries, "other.rs", "fn a() {}\n", &set),
        stale
    );
    let at = physics_ref(&entries, "events.rs", "use crate::physics2d::X;\n", &set);
    assert_eq!(at, vec![]);
    assert_eq!(physics_ref(&[], "events.rs", "fn a() {}\n", &set), vec![]);
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn physics_ref_physics_side_and_link_exempt_lookalikes_fail() -> Result<(), String> {
    let set = phys(&["physics2d", "physics3d"]);
    let text = "use crate::ecs::A;\nuse crate::physics2d::B;\n";
    let on = |file: &str| physics_ref(&[], file, text, &set);
    let none = Vec::<DirectionFailure>::new();
    for exempt in [
        "link.rs",
        "link/physics2d.rs",
        "link/physics2d/bulk.rs",
        "build_tools.rs",
        "build_tools/x.rs",
        "bin/b.rs",
        "physics2d/p.rs",
        "physics3d.rs",
        "bindings.rs",
    ] {
        assert_eq!(on(exempt), none, "{exempt}");
    }
    for engine in ["events.rs", "linker.rs", "link_x/a.rs", "physics2d_glue.rs"] {
        assert_eq!(on(engine), new_at(Rule::PhysicsRef, engine, 2), "{engine}");
    }
    // A physics file that names the engine is the allowed direction.
    let down = physics_ref(&[], "physics2d/p.rs", "use crate::ecs::A;\n", &set);
    assert_eq!(down, none);
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn physics_ref_feature_word_and_mod_line_are_not_hits() -> Result<(), String> {
    let set = phys(&["physics2d", "physics3d"]);
    let gate = "#[cfg(feature = \"physics3d\")]\npub mod physics2d;\n";
    assert_eq!(physics_ref(&[], "events.rs", gate, &set), vec![]);
    let with_use = format!("{gate}use crate::physics3d::X;\n");
    assert_eq!(
        physics_ref(&[], "events.rs", &with_use, &set),
        new_at(Rule::PhysicsRef, "events.rs", 3)
    );
    let lib = "pub mod physics2d;\nfn f() { crate::physics2d::X; }\n";
    assert_eq!(
        physics_ref(&[], "lib.rs", lib, &set),
        new_at(Rule::PhysicsRef, "lib.rs", 2)
    );
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn physics_ref_through_link_is_a_hit_and_boundaries_hold() -> Result<(), String> {
    let set = phys(&["physics2d", "physics3d"]);
    let none = Vec::<DirectionFailure>::new();
    let at = |text: &str| physics_ref(&[], "a.rs", text, &set);
    let hit = new_at(Rule::PhysicsRef, "a.rs", 1);
    // A path through the link layer, a bare start, a brace import, `super::`.
    for text in [
        "use crate::link::physics2d::X;\n",
        "physics2d::X;\n",
        "use crate::{physics3d::X};\n",
        "use super::physics3d::X;\n",
    ] {
        assert_eq!(at(text), hit, "{text}");
    }
    // A longer identifier that holds a module name is no hit: start side and end side.
    for text in [
        "use crate::my_physics2d::X;\n",
        "use crate::bulk_ops_physics2d::X;\n",
        "use crate::physics2d_v2::X;\n",
        "use crate::physics2dx::X;\n",
    ] {
        assert_eq!(at(text), none, "{text}");
    }
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn physics_modules_are_read_from_lib_rs_cfg_forms() -> Result<(), String> {
    let lib = "#[cfg(feature = \"physics2d\")]\nmod a;\n\
#[cfg(any(feature = \"physics2d\", feature = \"physics3d\"))]\npub mod b;\n\
#[cfg(not(feature = \"physics3d\"))]\nmod c;\n\
#[cfg(feature = \"build-tools\")]\nmod d;\n\
mod e;\n\
#[cfg(feature = \"physics3d\")]\n#[doc(hidden)]\npub(crate) mod f;\n\
#[cfg(all(feature = \"physics2d\", feature = \"physics3d\"))]\ncompile_error!(\"x\");\n\
mod g;\n";
    assert_eq!(physics_modules(lib), phys(&["a", "b", "f"]));
    // A module added under a physics feature joins the set; no list is written by hand.
    let more = format!("{lib}#[cfg(feature = \"physics2d\")]\nmod h;\n");
    assert_eq!(physics_modules(&more), phys(&["a", "b", "f", "h"]));
    assert_eq!(physics_modules(""), phys(&[]));
    real_scan_physics_ref_set_files_and_record()
}

#[test]
fn real_scan_physics_ref_set_files_and_record() -> Result<(), String> {
    let files = read_src()?;
    let lib = files
        .iter()
        .find(|(file, _)| file == "lib.rs")
        .map_or("", |(_, text)| text.as_str());
    let set = physics_modules(lib);
    assert_eq!(set, phys(&["physics_common", "physics2d", "physics3d"]));

    // The committed record passes on the real tree.
    let entries = all_entries();
    let failures: Vec<String> = check(Rule::PhysicsRef, &entries, &files, &set)
        .iter()
        .map(|f| message(f, &entries))
        .collect();
    assert_eq!(failures, Vec::<String>::new());

    // Which files are scanned: a probe line in every real file fails in exactly those.
    let probed: Files = files
        .iter()
        .map(|(file, text)| (file.clone(), format!("{text}\nuse crate::physics2d::X;\n")))
        .collect();
    let mut failing: Vec<String> = check(Rule::PhysicsRef, &[], &probed, &set)
        .into_iter()
        .map(|f| f.file)
        .collect();
    failing.sort();
    let exempt = |file: &str| {
        [
            "link",
            "build_tools",
            "bin",
            "bindings",
            "physics_common",
            "physics2d",
            "physics3d",
        ]
        .iter()
        .any(|name| file == format!("{name}.rs") || file.starts_with(&format!("{name}/")))
    };
    let scanned: Vec<String> = files
        .iter()
        .map(|(file, _)| file.clone())
        .filter(|file| !exempt(file))
        .collect();
    assert_eq!(failing, scanned);
    for name in [
        "lib.rs",
        "events.rs",
        "engine.rs",
        "engine/entity.rs",
        "bulk_ops.rs",
    ] {
        assert_eq!(scanned.iter().filter(|f| *f == name).count(), 1, "{name}");
    }
    for name in [
        "link.rs",
        "link/bulk.rs",
        "link/physics2d/bulk.rs",
        "bindings.rs",
        "build_tools.rs",
    ] {
        assert_eq!(failing.iter().filter(|f| *f == name).count(), 0, "{name}");
    }
    Ok(())
}
