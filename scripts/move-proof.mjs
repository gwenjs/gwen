/**
 * Prove that every changed production line is a move or glue.
 * Lines match across hunks and files. Each removed line is used once.
 * Leftovers of one hunk pair in order. One pair is one failure on the
 * added side. Glue counts added lines only. A removed import paired with
 * a glue line is consumed. A same-file visibility edit stays `changed`.
 * Production lines and test lines are judged apart: `tests` holds one entry
 * per test path, the other fields count production lines only.
 * `baseText` (path to text) adds Rust glue, each guarded by the base text of
 * the former file: in a created child module `impl T {` with its attributes,
 * its `}` and a `use` line; and a removed `#[cfg(x)]` the diff adds above
 * `mod m;` when the base line under it moved into `m`. Without it, none.
 * An inline `mod m {` of a Rust file that becomes `mod n;` plus a created `n.rs` passes:
 * the wrapper is the `mod` line and the first removed `}` that balances braces by depth
 * (counted on removed lines only). Another name than `m` needs the created file to hold
 * the removed body lines as a multiset; a wrapper that fails is reported with its lines.
 * A TypeScript re-export (`export { a } from "./m"`, `export type {..}`, `export *`) at the old
 * path is glue when the target received moved lines from it and each name moved, exported at
 * the base. An `export {` ... `} from "./m";` multi-line statement is read as one.
 * An import or Rust `use` whose only change is its path is glue in a file with no moved line
 * when the old path lost moved lines to the new one; names must be moved declarations.
 *
 * @typedef {'changed' | 'different-symbol' | 'visibility-widened'} MoveReason
 * @typedef {{ file: string, side: 'added' | 'removed', line: number, text: string, reason: MoveReason }} MoveFailure
 * @typedef {{ file: string, line: number }} MovedLine
 * @typedef {{ file: string, moved: number, failures: MoveFailure[] }} TestMove
 * @typedef {{
 *   pass: boolean,
 *   moved: number,
 *   glue: number,
 *   edited: number,
 *   failures: MoveFailure[],
 *   exempt: MovedLine[],
 *   files: string[],
 *   tests: TestMove[],
 * }} MoveProof
 */
function normalize(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote) {
      out += c;
      if (c === "\\" && i + 1 < text.length) {
        out += next;
        i += 1;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r") continue;
    out += c;
  }
  return out;
}
// Glue lines of the move proof: an import, a re-export or a Rust `use` whose
// only change is the module path. Names, aliases and the `type` word must
// stay equal. An import is read line by line: the last line of a multi-line
// import (`} from "x";`) is masked like a one-line import. A re-export is read
// as a whole statement (`exportStatement`).

const DYNAMIC = /^(.*?\bimport\(\s*)(['"`])[^'"`]*\2(\s*\).*)$/;
const SIDE_EFFECT = /^(import\s+)(['"`])[^'"`]*\2(\s*;?)$/;
const FROM_TAIL = /^([^'"`]*\bfrom\s+)(['"`])[^'"`]*\2(\s*;?)$/;
const RUST_USE =
  /^((?:pub(?:\s*\([^)]*\))?\s+)?use\s+)[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*(::\{.*|::\*\s*;?|::[A-Za-z_]\w*(?:\s+as\s+[A-Za-z_]\w*)?\s*;?)$/;

// The line with its module path replaced by `PATH`, or null for a non-import line.
function maskModulePath(text) {
  const line = text.trim();
  if (/^(?:\/\/|\/\*|\*)/.test(line)) return null;
  for (const rule of [DYNAMIC, SIDE_EFFECT, FROM_TAIL]) {
    const match = line.match(rule);
    if (match) return `${match[1]}PATH${match[3]}`;
  }
  const use = line.match(RUST_USE);
  return use ? `${use[1]}PATH${use[2]}` : null;
}

// The `name as alias` pairs of a line, sorted: another alias is another line.
function aliasKey(text) {
  const pairs = [...text.matchAll(/\b([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)/g)];
  return pairs
    .map((pair) => `${pair[1]}>${pair[2]}`)
    .sort()
    .join("\0");
}
function codeTokens(text) {
  let out = "";
  let quote = "";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote) {
      if (c === "\\") {
        i += 1;
        continue;
      }
      if (c === quote) quote = "";
      continue;
    }
    if (c === "/" && next === "/") break;
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      quote = c;
      continue;
    }
    out += c;
  }
  const ids = out.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const skip = new Set(["pub", "crate", "super", "export", "in"]);
  return ids.filter((id) => !skip.has(id)).join("\0");
}

function isDocsPath(path) {
  return path.endsWith(".md") || path === "docs" || path.startsWith("docs/") || path.includes("/docs/");
}
export function isTestPath(file) {
  const path = String(file).split("\\").join("/");
  if (isDocsPath(path)) return false;
  return !isProductionPath(file);
}
export function isProductionPath(file) {
  const path = String(file).split("\\").join("/");
  if (isDocsPath(path)) return false;
  if (/\.(?:test|spec|pw)\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts)$/.test(path)) return false;
  if (/(?:_test|\.test)\.rs$/.test(path)) return false;
  if (/^crates\/[^/]+\/tests\/.*\.rs$/.test(path)) return false;
  return true;
}
function fileName(file) {
  const index = file.lastIndexOf("/");
  return index === -1 ? file : file.slice(index + 1);
}
function parentDir(file) {
  const index = file.lastIndexOf("/");
  return index === -1 ? "" : file.slice(0, index);
}
function stemOf(file) {
  const base = fileName(file);
  const dot = base.lastIndexOf(".");
  return dot === -1 ? base : base.slice(0, dot);
}
function joinPath(dir, name) {
  return dir === "" ? name : `${dir}/${name}`;
}
function isModRoot(file) {
  const stem = stemOf(file);
  return stem === "lib" || stem === "main" || stem === "mod";
}
function moduleFiles(fromFile, name) {
  if (isModRoot(fromFile)) {
    const dir = parentDir(fromFile);
    return [joinPath(dir, `${name}.rs`), joinPath(dir, `${name}/mod.rs`)];
  }
  return [joinPath(joinPath(parentDir(fromFile), stemOf(fromFile)), `${name}.rs`)];
}
function isChildModule(former, dest) {
  const root = isModRoot(former) ? parentDir(former) : joinPath(parentDir(former), stemOf(former));
  const prefix = root === "" ? "" : `${root}/`;
  return dest !== former && dest.startsWith(prefix);
}
// private 0, pub(self) 1, pub(in path) 2, pub(super) 3, pub(crate) 4, pub 5.
// Dropping export is narrower. Glue for an added import is added lines only.
function visRank(text) {
  const line = text.trim();
  if (/^export\b/.test(line)) return 5;
  if (/^pub\s*\(\s*self\s*\)/.test(line)) return 1;
  if (/^pub\s*\(\s*in\s+/.test(line)) return 2;
  if (/^pub\s*\(\s*super\s*\)/.test(line)) return 3;
  if (/^pub\s*\(\s*crate\s*\)/.test(line)) return 4;
  if (/^pub\b/.test(line)) return 5;
  return 0;
}
function stripVis(text) {
  return text
    .trim()
    .replace(/^export\s+(?:default\s+)?/, "")
    .replace(/^pub\s*\(\s*in\s+[^)]*\)\s+/, "")
    .replace(/^pub\s*\(\s*(?:crate|super|self)\s*\)\s+/, "")
    .replace(/^pub\s+/, "");
}
function declaredName(text) {
  const match = stripVis(text).match(
    /^(?:async\s+)?(?:unsafe\s+)?(?:fn|struct|enum|trait|type|const|static|class|interface|function)\s+([A-Za-z_][A-Za-z0-9_]*)/,
  );
  return match ? match[1] : null;
}
function declKey(text) {
  const name = declaredName(text);
  if (!name) return null;
  return `${name}\0${normalize(stripVis(text))}`;
}
function parseTsImport(text) {
  const line = text.trim();
  const side = line.match(/^import\s+["']([^"']+)["']\s*;?$/);
  if (side) return { names: [], spec: side[1] ?? "" };
  const named = line.match(/^import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["']([^"']+)["']\s*;?$/);
  if (named) {
    const names = (named[1] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => {
        const alias = part.match(/^([A-Za-z_][A-Za-z0-9_]*)\s+as\s+[A-Za-z_][A-Za-z0-9_]*$/);
        return alias ? (alias[1] ?? part) : part;
      });
    return { names, spec: named[2] ?? "" };
  }
  const def = line.match(/^import\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+["']([^"']+)["']\s*;?$/);
  if (def) return { names: [def[1] ?? ""], spec: def[2] ?? "" };
  return null;
}
function nameKey(names) {
  return names.slice().sort().join("\0");
}
function specifierFiles(fromFile, spec) {
  if (!spec.startsWith(".")) return [];
  const parts = [];
  for (const part of `${parentDir(fromFile)}/${spec}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  const joined = parts.join("/");
  if (/\.(?:tsx|ts|jsx|js|mjs|cjs|mts|cts)$/.test(joined)) return [joined];
  return [".ts", ".tsx", ".js", ".jsx", ".mjs"].map((ext) => `${joined}${ext}`);
}
function parseRustUse(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?use\s+([^;]+);?$/);
  if (!match) return null;
  const body = (match[1] ?? "").trim();
  const brace = body.match(/^([A-Za-z_][A-Za-z0-9_]*)::\{([^}]+)\}$/);
  if (brace) {
    const names = (brace[2] ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .map((part) => part.split(/\s+as\s+/)[0] ?? part);
    return { module: brace[1] ?? "", names };
  }
  const single = body.match(/^([A-Za-z_][A-Za-z0-9_]*)::([A-Za-z_][A-Za-z0-9_]*)$/);
  if (!single) return null;
  return { module: single[1] ?? "", names: [single[2] ?? ""] };
}
function parseMod(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*;$/);
  return match ? (match[1] ?? null) : null;
}
function parseModOpen(text) {
  const match = text.trim().match(/^(?:pub(?:\s*\([^)]*\))?\s+)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{$/);
  return match ? (match[1] ?? null) : null;
}
function markGlue(line) {
  line.used = true;
  line.kind = "glue";
}
function touchesMove(file, lines) {
  for (const line of lines) {
    if (line.kind !== "moved" || line.match === null) continue;
    if (line.file === file || line.match.file === file) return true;
  }
  return false;
}
function tsFile(file) {
  return /\.(?:tsx|ts|jsx|js|mjs|cjs|mts|cts)$/.test(file);
}

const RUST_IMPL_HEAD = /^impl(?:<[^>]*>)?\s+[A-Za-z_][\w:]*(?:<[^>]*>)?\s*\{$/;
const RUST_USE_LINE = /^(?:pub(?:\s*\([^)]*\))?\s+)?use\s/;
const RUST_ATTR = /^#\[.*\]$/;
const RUST_CFG = /^#\[cfg\(.*\)\]$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

function baseLinesOf(baseText, file) {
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
function acceptRustImpls(added, removed, created, baseText) {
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
function releaseTwins(added, removed, baseText) {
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
function acceptRustUses(added, removed, created, baseText, movedNames) {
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
function acceptCfgLines(added, removed, baseText) {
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
function acceptRustMods(added, removed, created, keep) {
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

const EXPORT_ONE = /^export\s+(?:type\s+)?\{([^{}]*)\}\s*from\s+["']([^"']+)["']\s*;?$/;
const EXPORT_STAR = /^export\s+\*\s*from\s+["']([^"']+)["']\s*;?$/;
const EXPORT_OPEN = /^export\s+(?:type\s+)?\{$/;
const EXPORT_CLOSE = /^\}\s*from\s+["']([^"']+)["']\s*;?$/;
const NAME_LIST = /^[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*,?$/;
const namesOf = (text) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");

// The re-export statement that starts at `added[index]`, on one line or on
// consecutive added lines: its path, its `shell` lines (open and close, or the
// `export *` line) and its `rows` (a line and the names it holds), or null.
function exportStatement(added, index) {
  const head = added[index];
  const text = head.text.trim();
  const star = text.match(EXPORT_STAR);
  if (star) return { spec: star[1] ?? "", star: true, shell: [head], rows: [] };
  const one = text.match(EXPORT_ONE);
  if (one) {
    const names = namesOf(one[1] ?? "");
    if (names.length === 0 || !names.every((name) => IDENT.test(name))) return null;
    return { spec: one[2] ?? "", star: false, shell: [], rows: [{ line: head, names }] };
  }
  if (!EXPORT_OPEN.test(text)) return null;
  const rows = [];
  let prev = head;
  for (const line of added.slice(index + 1)) {
    const item = line.text.trim();
    if (line.used || line.file !== head.file || line.line !== prev.line + 1) return null;
    const close = item.match(EXPORT_CLOSE);
    if (close) return rows.length === 0 ? null : { spec: close[1] ?? "", star: false, shell: [head, line], rows };
    if (!NAME_LIST.test(item)) return null;
    rows.push({ line, names: namesOf(item) });
    prev = line;
  }
  return null;
}

// Case 5, after the moves: a re-export at the old path of names that moved, exported at the base.
function acceptReexports(added, created) {
  const from = (home, old) => (line) => line.file === home && line.match !== null && line.match.file === old;
  added.forEach((head, index) => {
    if (head.used || !tsFile(head.file)) return;
    const statement = exportStatement(added, index);
    if (statement === null) return;
    const home = specifierFiles(head.file, statement.spec).find((file) =>
      added.some((line) => line.kind === "moved" && from(file, head.file)(line)),
    );
    if (home === undefined) return;
    if (statement.star) {
      const own = added.filter((line) => line.file === home && line.text.trim() !== "");
      const only = own.every((line) => line.kind === "moved" && line.match.file === head.file);
      if (!created.has(home) || !only) return;
    }
    const moved = (name) =>
      added.some(
        (line) =>
          line.kind === "moved" &&
          from(home, head.file)(line) &&
          declaredName(line.text) === name &&
          visRank(line.match.text) === 5,
      );
    for (const line of statement.shell) markGlue(line);
    for (const row of statement.rows) if (row.names.every(moved)) markGlue(row.line);
  });
}

// Case 6, after the moves: an import or `use` whose only change is its path, in a file
// with no moved line. The old path lost moved lines to the new one, and each name is
// declared by one of them; with the old file deleted, a name in the text of one is enough.
function acceptImportSwaps(added, removed, parsed) {
  const deleted = (file) => parsed.touched.includes(file) && !parsed.files.includes(file);
  const moves = (from, to) => added.filter((line) => line.kind === "moved" && line.file === to && line.match.file === from);
  const rustFiles = (file, name) => [
    ...moduleFiles(file, name),
    joinPath(parentDir(file), `${name}.rs`),
    joinPath(parentDir(file), `${name}/mod.rs`),
  ];
  const read = (text, file) => {
    if (tsFile(file)) {
      const found = parseTsImport(text);
      return found && { names: found.names, files: specifierFiles(file, found.spec) };
    }
    const found = file.endsWith(".rs") ? parseRustUse(text) : null;
    return found && { names: found.names, files: rustFiles(file, found.module) };
  };
  const swaps = (line, old) => {
    const next = read(line.text, line.file);
    const prev = read(old.text, line.file);
    if (next === null || prev === null || next.names.length === 0) return false;
    return prev.files.some((from) =>
      next.files.some((to) => {
        const lines = moves(from, to);
        const named = (name) =>
          lines.some((item) => declaredName(item.text) === name || (deleted(from) && new RegExp(`\\b${name}\\b`).test(item.text)));
        return lines.length > 0 && next.names.every(named);
      }),
    );
  };
  for (const line of added) {
    const masked = line.used || line.text.trim() === "" ? null : maskModulePath(line.text);
    if (masked === null) continue;
    const hit = removed.find((old) => {
      if (old.used || old.file !== line.file || old.text.trim() === "") return false;
      const other = maskModulePath(old.text);
      return other !== null && normalize(other) === normalize(masked) && swaps(line, old);
    });
    if (!hit) continue;
    hit.used = true;
    markGlue(line);
  }
}

function parseDiff(diffText) {
    const files = [];
    const added = [];
    const removed = [];
  const created = new Set();
  const touched = [];
  let oldPath = "";
  let headPath = "";
  let sawHead = false;
  let deleted = false;
  let isNew = false;
  let binary = false;
  let inHunk = false;
  let newLine = 1;
  let oldLine = 1;
  let hunk = 0;
  const finish = () => {
    if (sawHead && headPath && !deleted) files.push(headPath);
    const path = deleted ? oldPath : headPath;
    if (sawHead && path && !touched.includes(path)) touched.push(path);
    if (isNew && headPath && !deleted) created.add(headPath);
    oldPath = "";
    headPath = "";
    sawHead = false;
    deleted = false;
    isNew = false;
    binary = false;
    inHunk = false;
  };
  for (const line of String(diffText).split("\n")) {
    if (line.startsWith("diff --git ")) {
      finish();
      const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (match) {
        oldPath = match[1] ?? "";
        headPath = match[2] ?? "";
        sawHead = true;
      }
      continue;
    }
    if (line.startsWith("deleted file mode")) {
      deleted = true;
      continue;
    }
    if (line.startsWith("new file mode")) {
      isNew = true;
      continue;
    }
    if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) {
      binary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const next = line.slice(4).trim();
      if (next === "/dev/null") isNew = true;
      else oldPath = next.replace(/^a\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const next = line.slice(4).trim();
      if (next === "/dev/null") deleted = true;
      else {
        headPath = next.replace(/^b\//, "");
        sawHead = true;
        deleted = false;
      }
      continue;
    }
    if (line.startsWith("@@")) {
      const match = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)/);
      oldLine = match ? Number(match[1]) : 1;
      newLine = match ? Number(match[2]) : 1;
      hunk += 1;
      inHunk = true;
      continue;
    }
    if (binary || !inHunk || line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      if (headPath) {
        added.push({
          text: line.slice(1),
          file: headPath,
          line: newLine,
          used: false,
          kind: "",
          match: null,
          hunk,
        });
      }
      newLine += 1;
      continue;
    }
    if (line.startsWith("-")) {
      if (oldPath) {
        removed.push({
          text: line.slice(1),
          file: oldPath,
          line: oldLine,
          used: false,
          kind: "",
          match: null,
          hunk,
        });
      }
      oldLine += 1;
      continue;
    }
    if (line.startsWith(" ")) {
      oldLine += 1;
      newLine += 1;
    }
  }
  finish();
  return { files, added, removed, created, touched };
}
function pairBlocks(added, removed, failures) {
  const groups = new Map();
  for (const line of added) {
    if (line.kind !== "moved" || !line.match) continue;
    const key = `${line.match.file}\0${line.file}`;
    const list = groups.get(key) ?? [];
    list.push(line);
    groups.set(key, list);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.match.line - b.match.line);
    for (let i = 0; i < group.length - 1; i += 1) {
      const left = group[i];
      const right = group[i + 1];
      const rem = removed.filter((line) => !line.used && line.file === left.match.file && line.text.trim() !== "" && line.line > left.match.line && line.line < right.match.line);
      const lo = Math.min(left.line, right.line);
      const hi = Math.max(left.line, right.line);
      const add = added.filter((line) => !line.used && line.file === left.file && line.text.trim() !== "" && line.line > lo && line.line < hi);
      const count = Math.min(rem.length, add.length);
      for (let k = 0; k < count; k += 1) {
        const line = add[k];
        const partner = rem[k];
        if (!line || !partner) continue;
        partner.used = true;
        line.used = true;
        line.kind = "fail";
        line.match = partner;
        failures.push({ file: line.file, side: "added", line: line.line, text: line.text, reason: pairReason(partner, line) });
      }
    }
  }
}
function pairReason(oldLine, newLine) {
  if (codeTokens(oldLine.text) !== codeTokens(newLine.text)) return "different-symbol";
  return "changed";
}
function pairSameHunk(added, removed, failures) {
    const ids = new Set();
  for (const line of added) if (!line.used && line.text.trim() !== "") ids.add(line.hunk);
  for (const line of removed) if (!line.used && line.text.trim() !== "") ids.add(line.hunk);
  for (const id of ids) {
    const nextAdded = added.filter((line) => !line.used && line.hunk === id && line.text.trim() !== "");
    const nextRemoved = removed.filter((line) => !line.used && line.hunk === id && line.text.trim() !== "");
    const count = Math.min(nextAdded.length, nextRemoved.length);
    for (let index = 0; index < count; index += 1) {
      const line = nextAdded[index];
      const partner = nextRemoved[index];
      if (!line || !partner) continue;
      partner.used = true;
      line.used = true;
      line.kind = "fail";
      line.match = partner;
      failures.push({
        file: line.file,
        side: "added",
        line: line.line,
        text: line.text,
        reason: pairReason(partner, line),
      });
    }
  }
}
function judgeClass(parsed, keep, baseText = null) {
  const added = parsed.added.filter((line) => keep(line.file));
  const removed = parsed.removed.filter((line) => keep(line.file));
  const created = parsed.created;
    const failures = [];
  acceptRustImpls(added, removed, created, baseText);
  acceptRustMods(added, removed, created, keep);
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const hit = removed.find(
      (old) => !old.used && old.text.trim() !== "" && normalize(old.text) === normalize(line.text),
    );
    if (!hit) continue;
    hit.used = true;
    line.used = true;
    line.kind = "moved";
    line.match = hit;
  }
  releaseTwins(added, removed, baseText);
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const masked = maskModulePath(line.text);
    if (masked === null) continue;
    const key = normalize(masked);
    const hit = removed.find((old) => {
      if (old.used || old.text.trim() === "") return false;
      const other = maskModulePath(old.text);
      return other !== null && normalize(other) === key;
    });
    if (!hit || !touchesMove(line.file, added)) continue;
    hit.used = true;
    markGlue(line);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const parsedImport = parseTsImport(line.text);
    if (!parsedImport || parsedImport.names.length === 0) continue;
    const key = nameKey(parsedImport.names);
    const hit = removed.find((old) => {
      if (old.used || old.text.trim() === "") return false;
      const other = parseTsImport(old.text);
      return (
        other !== null &&
        other.names.length > 0 &&
        nameKey(other.names) === key &&
        aliasKey(old.text) === aliasKey(line.text)
      );
    });
    if (!hit) continue;
    if (!touchesMove(line.file, added)) continue;
    hit.used = true;
    markGlue(line);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const name = parseMod(line.text);
    if (!name) continue;
    if (!moduleFiles(line.file, name).some((target) => created.has(target))) continue;
    markGlue(line);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const key = declKey(line.text);
    if (!key) continue;
    const hit = removed.find((old) => !old.used && old.file !== line.file && declKey(old.text) === key);
    if (!hit) continue;
    const oldRank = visRank(hit.text);
    const newRank = visRank(line.text);
    const name = declaredName(line.text);
    let pass = newRank <= oldRank;
    if (!pass && !tsFile(line.file)) {
      const sibling = parentDir(hit.file) === parentDir(line.file) && !isModRoot(hit.file);
      const needed = isChildModule(hit.file, line.file) || sibling ? 3 : 4;
      pass = newRank === needed;
    }
    if (!pass && tsFile(line.file)) {
      const evidence = added.find((item) => {
        if (item.used || item.file !== hit.file) return false;
        const imported = parseTsImport(item.text);
        if (!imported || !imported.names.includes(name ?? "")) return false;
        return specifierFiles(item.file, imported.spec).includes(line.file);
      });
      if (evidence) {
        markGlue(evidence);
        pass = true;
      }
    }
    hit.used = true;
    line.used = true;
    line.match = hit;
    if (pass) {
      line.kind = "moved";
      continue;
    }
    line.kind = "fail";
    failures.push({
      file: line.file,
      side: "added",
      line: line.line,
      text: line.text,
      reason: "visibility-widened",
    });
  }
  acceptReexports(added, created);
  const movedNames = new Map();
  for (const line of added) {
    if (line.kind !== "moved") continue;
    const name = declaredName(line.text);
    if (!name) continue;
    const homes = movedNames.get(name) ?? [];
    homes.push(line.file);
    movedNames.set(name, homes);
  }
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    const use = parseRustUse(line.text);
    if (!use || use.names.length === 0) continue;
    const targets = moduleFiles(line.file, use.module);
    const ok = use.names.every((name) => (movedNames.get(name) ?? []).some((home) => targets.includes(home)));
    if (!ok) continue;
    markGlue(line);
  }
  acceptImportSwaps(added, removed, parsed);
  acceptRustUses(added, removed, created, baseText, movedNames);
  acceptCfgLines(added, removed, baseText);
  pairSameHunk(added, removed, failures);
  pairBlocks(added, removed, failures);
  for (const line of added) {
    if (line.used || line.text.trim() === "") continue;
    line.used = true;
    line.kind = "fail";
    failures.push({
      file: line.file,
      side: "added",
      line: line.line,
      text: line.text,
      reason: "changed",
    });
  }
  for (const line of removed) {
    if ((line.used && line.kind !== "held") || line.text.trim() === "") continue;
    failures.push({
      file: line.file,
      side: "removed",
      line: line.line,
      text: line.text,
      reason: "changed",
    });
  }
  return { added, failures };
}
export function moveProof(diffText, baseText) {
  const parsed = parseDiff(diffText);
  const files = parsed.files.filter((file) => isProductionPath(file));
  const prod = judgeClass(parsed, isProductionPath, baseText ?? null);
  const test = judgeClass(parsed, isTestPath);
  const { failures } = prod;
  const counted = prod.added.filter((line) => line.text.trim() !== "");
  const tests = parsed.touched
    .filter((file) => isTestPath(file))
    .map((file) => ({
      file,
      moved: test.added.filter(
        (line) => line.file === file && line.kind === "moved" && line.text.trim() !== "",
      ).length,
      failures: test.failures.filter((failure) => failure.file === file),
    }));
  const moved = counted.filter((line) => line.kind === "moved").length;
  const glue = counted.filter((line) => line.kind === "glue").length;
  return {
    pass: failures.length === 0,
    moved,
    glue,
    edited: failures.length,
    failures,
    exempt: counted
      .filter(
        (line) => line.kind === "moved" && line.match !== null && line.match.file !== line.file,
      )
      .map((line) => ({ file: line.file, line: line.line })),
    files,
    tests,
  };
}
export function formatMoveSummary(proof) {
  const head = `moved ${proof.moved} glue ${proof.glue} edited ${proof.edited}`;
  const rows = proof.failures.map(
    (failure) =>
      `${failure.file} ${failure.side} ${failure.line} ${failure.reason} ${failure.text}`,
  );
  return [head, ...rows].join("\n");
}

/** The base text of the `.rs` files a diff names, from `read(path)`. A path it cannot read gives no entry. */
export function baseTextOf(diffText, read) {
  const out = {};
  for (const line of String(diffText).split("\n")) {
    const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    const file = match ? (match[1] ?? "") : "";
    if (!file.endsWith(".rs") || Object.hasOwn(out, file)) continue;
    let text = null;
    try {
      text = read(file);
    } catch {
      text = null;
    }
    if (typeof text === "string") out[file] = text;
  }
  return out;
}
