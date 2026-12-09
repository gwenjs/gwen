import { normalize } from "./move-proof-syntax.mjs";
import { parentDir } from "./move-proof-syntax.mjs";
import { stemOf } from "./move-proof-syntax.mjs";
import { joinPath } from "./move-proof-syntax.mjs";
import { isModRoot } from "./move-proof-syntax.mjs";
import { moduleFiles } from "./move-proof-syntax.mjs";
import { isChildModule } from "./move-proof-syntax.mjs";
import { visRank } from "./move-proof-syntax.mjs";
import { parseMod } from "./move-proof-syntax.mjs";
import { parseModOpen } from "./move-proof-syntax.mjs";
import { markGlue } from "./move-proof-syntax.mjs";

const RUST_IMPL_HEAD = /^impl(?:<[^>]*>)?\s+[A-Za-z_][\w:]*(?:<[^>]*>)?\s*\{$/;
const RUST_USE_LINE = /^(?:pub(?:\s*\([^)]*\))?\s+)?use\s/;
const RUST_ATTR = /^#\[.*\]$/;
const RUST_CFG = /^#\[cfg\(.*\)\]$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function baseLinesOf(baseText, file) {
  if (baseText === null || typeof baseText !== "object" || !Object.hasOwn(baseText, file)) return null;
  const text = baseText[file];
  return typeof text === "string" ? text.split("\n") : null;
}
function moduleDir(file) {
  return isModRoot(file) ? parentDir(file) : joinPath(parentDir(file), stemOf(file));
}
// The module path of `dest` below that of `former`, or null.
function relativeModule(former, dest) {
  const root = moduleDir(former);
  const prefix = root === "" ? "" : `${root}/`;
  if (dest === former || !dest.startsWith(prefix)) return null;
  const rest = dest.slice(prefix.length).replace(/\.rs$/, "").split("/");
  if (rest[rest.length - 1] === "mod") rest.pop();
  return rest;
}
// `use a::b::{c, d};` as its module path and its names, or null.
function parseUsePath(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([^;]+);$/);
  if (!match) return null;
  const body = (match[1] ?? "").trim();
  const brace = body.match(/^(.*)::\{([^{}]*)\}$/);
  const parts = body.split("::");
  const last = parts.pop() ?? "";
  const items = brace ? (brace[2] ?? "").split(",") : [last];
  const segments = (brace ? (brace[1] ?? "") : parts.join("::")).split("::").map((part) => part.trim());
  const names = items.map((item) => (item.split(/\s+as\s+/)[0] ?? "").trim()).filter((item) => item !== "" && item !== "*");
  if (!segments.concat(names).every((part) => IDENT.test(part))) return null;
  return { segments, names };
}
// The module a `use` path of `dest` reaches below `former`: [] is `former`. Null if it leaves.
function resolveUse(former, dest, segments) {
  const at = relativeModule(former, dest);
  if (at === null) return null;
  let skip = 0;
  while (segments[skip] === "super") {
    if (at.length === 0) return null;
    at.pop();
    skip += 1;
  }
  return [...at, ...segments.slice(skip)];
}
const braceDelta = (text) => (text.match(/\{/g) ?? []).length - (text.match(/\}/g) ?? []).length;

function formersOf(dest, lines, removed, baseText) {
  const held = new Set(lines.map((line) => normalize(line.text)));
  held.delete("}");
  const formers = [];
  for (const file of new Set(removed.map((old) => old.file))) {
    const base = baseLinesOf(baseText, file);
    if (base === null || !isChildModule(file, dest)) continue;
    if (removed.some((old) => old.file === file && held.has(normalize(old.text))))
      formers.push({ file, base: base.map(normalize) });
  }
  return formers;
}

// Case 1, before any pairing: in a created `.rs` child, an `impl T {` line of
// the former file, its attributes as in the base, and the `}` that closes it.
export function acceptRustImpls(added, removed, created, baseText) {
  for (const dest of created) {
    if (!dest.endsWith(".rs")) continue;
    const lines = added.filter((line) => line.file === dest);
    const formers = formersOf(dest, lines, removed, baseText);
    if (formers.length === 0) continue;
    lines.forEach((head, at) => {
      const text = head.text.trim();
      if (head.used || !RUST_IMPL_HEAD.test(text)) return;
      let spots = [];
      for (const former of formers)
        former.base.forEach((entry, index) => {
          if (entry === normalize(text)) spots.push({ base: former.base, index });
        });
      if (spots.length === 0) return;
      markGlue(head);
      head.wrapper = { attrs: [], closer: null };
      for (let up = 1; ; up += 1) {
        const attr = lines.find((item) => item.line === head.line - up);
        if (!attr || attr.used || !RUST_ATTR.test(attr.text.trim())) break;
        spots = spots.filter((spot) => spot.base[spot.index - up] === normalize(attr.text));
        if (spots.length === 0) break;
        markGlue(attr);
        head.wrapper.attrs.push(attr);
      }
      let depth = braceDelta(head.text);
      for (const line of lines.slice(at + 1)) {
        depth += braceDelta(line.text);
        if (depth > 0) continue;
        if (!line.used && line.text.trim() === "}") {
          markGlue(line);
          head.wrapper.closer = line;
        }
        break;
      }
    });
  }
}

// A wrapper whose `impl` line has an unpaired removed twin left with the whole
// impl: its removed attributes and closing `}` in the base pair as moves.
export function releaseTwins(added, removed, baseText) {
  const same = (a, b) => normalize(a.text) === normalize(b.text);
  for (const head of added) {
    const { attrs, closer } = head.wrapper ?? { attrs: [], closer: null };
    if (!head.wrapper) continue;
    for (const twin of removed.filter((old) => !old.used && same(old, head))) {
      const at = (line) => removed.find((old) => !old.used && old.file === twin.file && old.line === line);
      const base = baseLinesOf(baseText, twin.file) ?? [];
      let end = twin.line - 1;
      for (let depth = 0; end < base.length && (end < twin.line || depth > 0); end += 1) depth += braceDelta(base[end]);
      const pairs = [[head, twin], ...attrs.map((attr, i) => [attr, at(twin.line - i - 1)])];
      if (closer) pairs.push([closer, at(end)]);
      if (!pairs.every(([line, old]) => old && same(old, line))) continue;
      for (const [line, old] of pairs) Object.assign(line, { kind: "moved", match: old }), (old.used = true);
      break;
    }
  }
}

// Case 1, after the moves: a `use` of the former file, of its module, or of a module declaring its names.
export function acceptRustUses(added, removed, created, baseText, movedNames) {
  for (const dest of created) {
    if (!dest.endsWith(".rs")) continue;
    const lines = added.filter((line) => line.file === dest);
    const formers = formersOf(dest, lines, removed, baseText);
    for (const line of lines) {
      const text = line.text.trim();
      if (line.used || !RUST_USE_LINE.test(text)) continue;
      if (formers.some((former) => former.base.includes(normalize(text)))) {
        markGlue(line);
        continue;
      }
      const use = parseUsePath(text);
      const reaches = formers.some((former) => {
        const module = use === null ? null : resolveUse(former.file, dest, use.segments);
        if (module === null) return false;
        if (module.length === 0) return true;
        if (use.names.length === 0) return false;
        const dir = moduleDir(former.file);
        const files = [joinPath(dir, `${module.join("/")}.rs`), joinPath(dir, `${module.join("/")}/mod.rs`)];
        return use.names.every((name) => (movedNames.get(name) ?? []).some((home) => files.includes(home)));
      });
      if (reaches) markGlue(line);
    }
  }
}

// Case 2. A removed `#[cfg(x)]` is accepted when the diff adds it directly
// above an accepted `mod m;` and the base line under it moved into `m` or a
// file under it. The added line twins the first removed one: swap if needed.
export function acceptCfgLines(added, removed, baseText) {
  const partner = new Map();
  for (const line of added) if (line.kind === "moved" && line.match !== null) partner.set(line.match, line);
  for (const mod of added) {
    const name = mod.kind === "glue" ? parseMod(mod.text) : null;
    const base = name === null ? null : baseLinesOf(baseText, mod.file);
    if (name === null || base === null) continue;
    const above = added.find((item) => item.file === mod.file && item.line === mod.line - 1);
    if (!above || above.kind !== "moved" || above.match === null || !RUST_CFG.test(above.text.trim())) continue;
    const key = normalize(above.text);
    const targets = moduleFiles(mod.file, name);
    const inside = (file) =>
      targets.some((target) => file === target || file.startsWith(`${target.endsWith("/mod.rs") ? parentDir(target) : target.slice(0, -3)}/`));
    const atBase = (old) => normalize(base[old.line - 1] ?? "") === normalize(old.text);
    const holds = (old) => {
      if (old.file !== mod.file || normalize(old.text) !== key || !atBase(old)) return false;
      const next = removed.find((item) => item.file === old.file && item.line === old.line + 1);
      const home = next ? partner.get(next) : undefined;
      return home !== undefined && atBase(next) && inside(home.file);
    };
    const same = removed.filter((old) => old.file === mod.file && normalize(old.text) === key);
    if (!holds(above.match)) {
      const swap = same.find((old) => !old.used && holds(old));
      if (swap) {
        above.match.used = false;
        swap.used = true;
        above.match = swap;
      }
    }
    for (const old of same) if (!old.used && holds(old)) old.used = true;
  }
}

// Case 3. A removed `mod m {` and its closer, with `mod n;` added by the same
// file for a created file. The span between them is the body of the module.
export function acceptRustMods(added, removed, created, keep) {
  const nonBlank = (lines) => lines.filter((line) => line.text.trim() !== "");
  const key = (lines) =>
    nonBlank(lines)
      .map((line) => normalize(line.text))
      .sort()
      .join("\0");
  const target = (line) => moduleFiles(line.file, parseMod(line.text) ?? "").find((file) => created.has(file) && keep(file));
  for (const head of removed) {
    const name = head.used ? null : parseModOpen(head.text);
    if (name === null) continue;
    const after = removed.filter((old) => old.file === head.file && old.line > head.line);
    let depth = braceDelta(head.text);
    let end = 0;
    for (; end < after.length && depth > 0; end += 1) depth += braceDelta(after[end].text);
    const closer = depth <= 0 ? after[end - 1] : undefined;
    if (!closer || closer.text.trim() !== "}") continue;
    const span = after.slice(0, end - 1);
    const all = added.filter((line) => !line.used && line.file === head.file && parseMod(line.text) !== null);
    if (all.length === 0) continue;
    const mods = all.filter((line) => visRank(line.text) <= visRank(head.text));
    const body = (mod) => added.filter((line) => line.file === target(mod));
    const home =
      mods.find((mod) => parseMod(mod.text) === name && target(mod) !== undefined) ??
      mods.find((mod) => target(mod) !== undefined && key(body(mod)) === key(span));
    if (!home) {
      if (added.some((line) => !line.used && normalize(line.text) === normalize(head.text))) continue;
      for (const line of [head, closer]) Object.assign(line, { used: true, kind: "held" });
      continue;
    }
    markGlue(home);
    head.used = true;
    closer.used = true;
    for (const line of nonBlank(body(home))) {
      const twin = span.find((old) => !old.used && normalize(old.text) === normalize(line.text));
      if (!twin) continue;
      twin.used = true;
      Object.assign(line, { used: true, kind: "moved", match: twin });
    }
  }
}
