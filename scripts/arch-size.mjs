import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generatedPaths } from "./generated-files.mjs";
import { isProductionPath } from "./move-proof-paths.mjs";

const LANGUAGES = {
  "size:rust": { pattern: /^crates\/[^/]+\/src\/.+\.rs$/, rust: true },
  "size:ts": { pattern: /^packages\/[^/]+\/src\/.+\.(?:ts|tsx|mts|cts)$/, rust: false },
};

function gitEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function tracked(root) {
  const result = spawnSync("git", ["ls-files", "-z"], {
    cwd: root,
    env: gitEnv(),
    encoding: "buffer",
  });
  if (result.error || (result.status ?? 1) !== 0) throw new Error(`not a git work tree: ${root}`);
  const files = result.stdout.toString("utf8").split("\0");
  return files.map((rel) => rel.replaceAll("\\", "/")).filter((rel) => rel !== "");
}

/** Rules of kind `size` the checker knows, with their language. */
export function sizeRules(map) {
  const found = [];
  for (const rule of map.rules ?? []) {
    const language = rule.kind === "size" ? LANGUAGES[rule.id] : undefined;
    if (language) found.push({ id: rule.id, max: rule.max, fix: rule.fix, ...language });
  }
  return found;
}

/**
 * Each line of `text` without comments and without the content of string and char
 * literals. A literal or a `//` stays inside its line; a block comment may span lines.
 * @param {string} text
 * @param {boolean} rust
 * @returns {string[]}
 */
function codeViews(text, rust) {
  const views = [];
  let depth = 0;
  for (const line of text.split("\n")) {
    let view = "";
    let at = 0;
    while (at < line.length) {
      const ch = line[at];
      const next = line[at + 1];
      if (depth > 0) {
        if (ch === "*" && next === "/") {
          depth -= 1;
          at += 2;
        } else if (rust && ch === "/" && next === "*") {
          depth += 1;
          at += 2;
        } else at += 1;
        continue;
      }
      if (ch === "/" && next === "/") break;
      if (ch === "/" && next === "*") {
        depth = 1;
        at += 2;
        continue;
      }
      if (ch === "'" && rust) {
        if (next === "\\") {
          const close = line.indexOf("'", at + 3);
          at = close < 0 ? line.length : close + 1;
          view += "''";
        } else if (line[at + 2] === "'") {
          at += 3;
          view += "''";
        } else {
          view += ch;
          at += 1;
        }
        continue;
      }
      if (ch === '"' || (!rust && (ch === "'" || ch === "`"))) {
        at += 1;
        while (at < line.length && line[at] !== ch) at += line[at] === "\\" ? 2 : 1;
        at += 1;
        view += ch + ch;
        continue;
      }
      view += ch;
      at += 1;
    }
    views.push(view);
  }
  return views;
}

/** True when the `cfg` expression holds only if `test` is on: `test`, `all(test, ..)`. */
function requiresTest(expr) {
  const text = expr.trim();
  if (text === "test") return true;
  if (!text.startsWith("all(") || !text.endsWith(")")) return false;
  let level = 0;
  let part = "";
  const parts = [];
  for (const ch of text.slice(4, -1)) {
    if (ch === "(") level += 1;
    else if (ch === ")") level -= 1;
    else if (ch === "," && level === 0) {
      parts.push(part);
      part = "";
      continue;
    }
    part += ch;
  }
  parts.push(part);
  return parts.some(requiresTest);
}

/** Index of the line that ends the item starting at line `start`: its `;` or closing `}`. */
function itemEnd(views, start) {
  let depth = 0;
  for (let at = start; at < views.length; at += 1) {
    for (const ch of views[at]) {
      if (ch === "(" || ch === "[" || ch === "{") depth += 1;
      else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
      else if (ch === "}") {
        depth = Math.max(0, depth - 1);
        if (depth === 0) return at;
      } else if (ch === ";" && depth === 0) return at;
    }
  }
  return views.length - 1;
}

/**
 * Code lines of a source text: not blank, not comment-only. In Rust, an item under a
 * `#[cfg(..)]` that requires `test` is not counted, from its attribute to its end.
 * @param {string} text
 * @param {boolean} rust
 * @returns {number}
 */
export function codeLines(text, rust) {
  const views = codeViews(text, rust);
  let count = 0;
  let at = 0;
  while (at < views.length) {
    const view = views[at].trim();
    if (view === "") {
      at += 1;
      continue;
    }
    const cfg = rust ? /^#\[cfg\((.*)\)\]$/.exec(view) : null;
    if (cfg && requiresTest(cfg[1])) {
      at = itemEnd(views, at) + 1;
      continue;
    }
    count += 1;
    at += 1;
  }
  return count;
}

/** Checked files of a rule: tracked, hand-written, not a test. */
function checkedFiles(root, files, rule) {
  const wanted = files.filter(
    (file) => rule.pattern.test(file) && isProductionPath(file) && !file.endsWith("_tests.rs"),
  );
  const generated = new Set(generatedPaths(root, wanted));
  return wanted.filter((file) => !generated.has(file));
}

function sizeOf(root, file, rust) {
  try {
    return codeLines(readFileSync(join(root, file), "utf8"), rust);
  } catch (error) {
    if (error && error.code === "ENOENT") return 0;
    throw error;
  }
}

/** Baseline entries that this module judges, and the others. */
export function splitSizeEntries(map, entries) {
  const ids = new Set(sizeRules(map).map((rule) => rule.id));
  const sized = entries.filter((entry) => ids.has(entry.rule));
  return { sized, rest: entries.filter((entry) => !ids.has(entry.rule)) };
}

/**
 * One finding per file that breaks its rule: `over`, `grew`, `shrank` or `under`.
 * @returns {{file: string, size: number, max: number, recorded: number|null, verdict: string, fix: string}[]}
 */
export function sizeFindings(map, entries, root) {
  const files = tracked(root);
  const found = [];
  for (const rule of sizeRules(map)) {
    const recorded = new Map();
    for (const entry of entries) if (entry.rule === rule.id) recorded.set(entry.file, entry.count);
    const sizes = new Map();
    for (const file of checkedFiles(root, files, rule))
      sizes.set(file, sizeOf(root, file, rule.rust));
    for (const file of recorded.keys()) if (!sizes.has(file)) sizes.set(file, 0);
    for (const [file, size] of sizes) {
      const count = recorded.get(file) ?? null;
      let verdict = null;
      if (count === null) verdict = size > rule.max ? "over" : null;
      else if (size <= rule.max) verdict = "under";
      else if (size > count) verdict = "grew";
      else if (size < count) verdict = "shrank";
      if (verdict)
        found.push({ file, size, max: rule.max, recorded: count, verdict, fix: rule.fix });
    }
  }
  found.sort((a, b) => a.file.localeCompare(b.file));
  return found;
}

function describe(item) {
  const head = `${item.file}: ${item.size} code lines, ceiling ${item.max}: `;
  if (item.verdict === "over") return `${head}no record: ${item.fix}`;
  if (item.verdict === "grew") return `${head}grew past the record ${item.recorded}`;
  if (item.verdict === "shrank") return `${head}lower the record to ${item.size}`;
  return `${head}remove the record`;
}

/** The report of the size check: one line per finding, or "" when every file is in order. */
export function sizeReport(map, entries, root) {
  const found = sizeFindings(map, entries, root);
  return found.length === 0 ? "" : `${found.map(describe).join("\n")}\n`;
}
