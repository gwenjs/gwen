import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const split = (text) => (Array.isArray(text) ? text : text.replace(/\n$/, "").split("\n"));
const hunk = (sign, lines) => split(lines).map((line) => `${sign}${line}`);

/** A diff that deletes `file`, whose content is a line array or a text. */
export function deleteFile(file, text) {
  const lines = split(text);
  const head = [`diff --git a/${file} b/${file}`, "deleted file mode 100644", `--- a/${file}`];
  return [...head, "+++ /dev/null", `@@ -1,${lines.length} +0,0 @@`, ...hunk("-", lines)].join("\n");
}

/** A diff that creates `file`, whose content is a line array or a text. */
export function addFile(file, text) {
  const lines = split(text);
  const head = [`diff --git a/${file} b/${file}`, "new file mode 100644", "--- /dev/null"];
  return [...head, `+++ b/${file}`, `@@ -0,0 +1,${lines.length} @@`, ...hunk("+", lines)].join("\n");
}

/** A delete and a create, the diff of a move with rename detection off. */
export function move(oldFile, oldText, newFile, newText) {
  return `${deleteFile(oldFile, oldText)}\n${addFile(newFile, newText)}\n`;
}

/**
 * A diff that edits `file` with one hunk. `rows` are the hunk lines, each
 * prefixed by a space (context), `+` (added) or `-` (removed). The hunk
 * header counts follow from the rows, the hunk starts at line 1.
 */
export function patchFile(file, rows) {
  const oldCount = rows.filter((row) => row[0] !== "+").length;
  const newCount = rows.filter((row) => row[0] !== "-").length;
  const head = [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`];
  return [...head, `@@ -1,${oldCount} +1,${newCount} @@`, ...rows].join("\n");
}

export const RUST_USE = "use std::fmt;";
export const RUST_ATTR = "#[wasm_bindgen]";
export const RUST_IMPL = "impl T {";
export const RUST_FNS = [
  "    pub fn a(&self) -> u32 {",
  "        1",
  "    }",
  "    pub fn b(&self) -> u32 {",
  "        2",
  "    }",
  "    pub fn c(&self) -> u32 {",
  "        3",
  "    }",
];
const RUST_KEEP = "    pub fn keep(&self) {}";
const RUST_HELPERS = ["fn one() {}", "fn two() {}"];

/**
 * A Rust file split: three methods leave `former` for the created child
 * `<former stem>/split.rs`, wrapped in the attribute, `impl T {` and `}` of
 * the base; `former` gains `mod split;`. With `helpers`, `one` and `two` also
 * move to `helpers.rs`. `mid` are the base lines above the methods, `child`
 * replaces the child lines, `fns` the moved methods.
 */
export function rustSplit({
  former = "src/engine.rs",
  mid = [RUST_ATTR, RUST_IMPL],
  child,
  fns = RUST_FNS,
  helpers = false,
} = {}) {
  const dir = former.replace(/\.rs$/, "");
  const top = [RUST_USE, "", "pub struct T;"];
  const base = [...top, ...(helpers ? RUST_HELPERS : []), "", ...mid, ...fns, RUST_KEEP, "}"];
  const mods = ["mod split;", ...(helpers ? ["mod helpers;"] : [])];
  const after = [...top, ...mods, "", ...mid, RUST_KEEP, "}"];
  const rows = [
    ...top.map((line) => ` ${line}`),
    ...(helpers ? RUST_HELPERS.map((line) => `-${line}`) : []),
    ...mods.map((line) => `+${line}`),
    " ",
    ...mid.map((line) => ` ${line}`),
    ...fns.map((line) => `-${line}`),
    ` ${RUST_KEEP}`,
    " }",
  ];
  const childLines = child ?? [RUST_USE, "", RUST_ATTR, RUST_IMPL, ...fns, "}"];
  const helperLines = RUST_HELPERS.map((line) => `pub(super) ${line}`);
  const parts = [patchFile(former, rows), addFile(`${dir}/split.rs`, childLines)];
  if (helpers) parts.push(addFile(`${dir}/helpers.rs`, helperLines));
  return {
    former,
    child: `${dir}/split.rs`,
    helpers: `${dir}/helpers.rs`,
    baseLines: base,
    afterLines: after,
    childLines,
    diff: `${parts.join("\n")}\n`,
    baseText: { [former]: `${base.join("\n")}\n` },
  };
}

/** The environment of a child process, without the GIT_* the hooks export. */
export function cleanEnv(extra = {}) {
  const env = Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"));
  return { ...Object.fromEntries(env), ...extra };
}

/** Run git in `cwd` with its own identity; returns stdout, throws on failure. */
export function git(cwd, args) {
  const pre = ["user.name=t", "user.email=t@t", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  const config = pre.flatMap((entry) => ["-c", entry]);
  const result = spawnSync("git", [...config, ...args], { cwd, env: cleanEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}\n${result.stderr}`);
  return result.stdout.trim();
}

/** A new git repository on `main` in a temp dir; the caller removes it. */
export function initRepo(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  git(dir, ["init", "-b", "main"]);
  return dir;
}

/** Write `lines` to `dir/rel`, then commit every change as `message`. */
export function commitFiles(dir, files, message) {
  for (const [rel, lines] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), `${lines.join("\n")}\n`);
  }
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", message]);
}
