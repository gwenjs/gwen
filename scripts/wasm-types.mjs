#!/usr/bin/env node
/**
 * node scripts/wasm-types.mjs --write|--check [--root <dir>]
 *
 * Reads the three built packages/core/wasm/<build>/gwen_core.d.ts and writes one
 * generated interface per file: WasmEngineBase (the members of the light Engine, in
 * packages/schema), Physics2DWasmBridge and Physics3DWasmBridge (the Engine members
 * absent from light). Param names, types, return types and member docs stay as the
 * glue declares them. `constructor` and `[Symbol.dispose]` are never emitted. Every
 * glue class a kept member names is declared as an interface in the same file.
 * Each output goes through the repo oxfmt (`--stdin-filepath`, repo config, cwd = repo
 * root), so `oxfmt --check` keeps it. `--check` writes nothing: it compares each file
 * with what `--write` would write. Needs a wasm build, so it runs in job Glue shape,
 * not in `pnpm lint`. No dependency.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WRITE_LINE = "node scripts/wasm-types.mjs --write";
const USAGE = "[wasm-types] usage: node scripts/wasm-types.mjs --write|--check [--root <dir>]";

/** The light build gives the base; each physics build gives its own members. */
const TARGETS = [
  { build: "light", name: "WasmEngineBase", out: "packages/schema/src/wasm-exports.generated.ts" },
  {
    build: "physics2d",
    name: "Physics2DWasmBridge",
    out: "packages/physics2d/src/plugin/wasm-exports.generated.ts",
  },
  {
    build: "physics3d",
    name: "Physics3DWasmBridge",
    out: "packages/physics3d/src/plugin/wasm-exports.generated.ts",
  },
];

/** @param {string} message @returns {never} */
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** @param {string[]} argv @returns {{ mode: "write" | "check", root: string }} */
function parseArgs(argv) {
  let write = false;
  let check = false;
  let root = ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--write") write = true;
    else if (arg === "--check") check = true;
    else if (arg === "--root") {
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) fail("[wasm-types] --root needs a directory");
      index += 1;
      root = path.resolve(next);
    } else fail(`[wasm-types] unknown argument ${arg}`);
  }
  if (write === check) fail(USAGE);
  return { mode: write ? "write" : "check", root };
}

/**
 * @typedef {{ name: string, doc: string[], text: string }} Member
 * `doc` holds the glue doc lines without the 4-space class indent, `text` the member line.
 */

const SKIPPED = [
  /^private constructor\(.*\);$/,
  /^constructor\(.*\);$/,
  /^\[Symbol\.dispose\]\(\): void;$/,
];
const METHOD = /^([A-Za-z_]\w*)\(.*\): .+;$/;
const PROPERTY = /^readonly ([A-Za-z_]\w*): .+;$/;

/**
 * Members of one glue class body. An unknown line fails and is named.
 * @param {string[]} lines @param {number} from first body line @param {number} to closing brace line
 * @param {string} rel
 * @returns {Member[]}
 */
function parseBody(lines, from, to, rel) {
  /** @type {Member[]} */
  const members = [];
  /** @type {string[]} */
  let doc = [];
  let inDoc = false;
  for (let index = from; index < to; index += 1) {
    const line = lines[index] ?? "";
    if (inDoc) {
      doc.push(line.slice(4));
      if (line === "     */") inDoc = false;
      continue;
    }
    if (line === "    /**") {
      doc = [line.slice(4)];
      inDoc = true;
      continue;
    }
    const text = line.startsWith("    ") ? line.slice(4) : line;
    if (SKIPPED.some((pattern) => pattern.test(text))) {
      doc = [];
      continue;
    }
    const found = METHOD.exec(text) ?? PROPERTY.exec(text);
    if (!found?.[1] || !line.startsWith("    ")) {
      fail(`[wasm-types] ${rel}:${index + 1}: unknown line: ${line.trim()}`);
    }
    members.push({ name: found[1], doc, text });
    doc = [];
  }
  return members;
}

/**
 * Index of every `export class` of a d.ts, with its doc block.
 * @param {string[]} lines
 */
function indexClasses(lines) {
  /** @type {Map<string, { doc: string[], from: number, to: number }>} */
  const classes = new Map();
  for (let index = 0; index < lines.length; index += 1) {
    const found = /^export class (\w+) \{$/.exec(lines[index] ?? "");
    if (!found?.[1]) continue;
    let to = index + 1;
    while (to < lines.length && lines[to] !== "}") to += 1;
    /** @type {string[]} */
    const doc = [];
    if (lines[index - 1] === " */") {
      let start = index - 1;
      while (start > 0 && lines[start] !== "/**") start -= 1;
      doc.push(...lines.slice(start, index));
    }
    classes.set(found[1], { doc, from: index + 1, to });
  }
  return classes;
}

/** @param {string} root @param {string} build */
function readDts(root, build) {
  const rel = `packages/core/wasm/${build}/gwen_core.d.ts`;
  const abs = path.join(root, rel);
  if (!existsSync(abs)) fail(`[wasm-types] ${rel} missing: run scripts/build-wasm.sh`);
  const lines = readFileSync(abs, "utf8").split("\n");
  const classes = indexClasses(lines);
  const engine = classes.get("Engine");
  if (!engine) fail(`[wasm-types] ${rel} has no "export class Engine"`);
  return {
    rel,
    lines,
    classes,
    engine: parseBody(lines, engine.from, engine.to, rel),
  };
}

/** @param {string} text @param {string} rel */
function format(text, rel) {
  const bin = path.join(ROOT, "node_modules/.bin/oxfmt");
  if (!existsSync(bin)) fail("[wasm-types] node_modules/.bin/oxfmt missing: run pnpm install");
  const result = spawnSync(bin, ["--stdin-filepath", rel], {
    cwd: ROOT,
    input: text,
    encoding: "utf8",
  });
  if (result.status !== 0)
    fail(`[wasm-types] oxfmt failed on ${rel}:\n${result.stderr}${result.stdout}`);
  return result.stdout;
}

/** @param {Member[]} members */
function renderMembers(members) {
  return members.flatMap((member) => [...member.doc, member.text].map((line) => `  ${line}`));
}

/**
 * Glue classes the kept members name, found by name in the signatures.
 * @param {Member[]} members @param {ReturnType<typeof readDts>} dts
 */
function referencedClasses(members, dts) {
  /** @type {Map<string, Member[]>} */
  const found = new Map();
  const queue = members.map((member) => member.text);
  while (queue.length > 0) {
    for (const word of (queue.shift() ?? "").match(/\b[A-Z]\w*\b/g) ?? []) {
      const glue = dts.classes.get(word);
      if (word === "Engine" || !glue || found.has(word)) continue;
      const body = parseBody(dts.lines, glue.from, glue.to, dts.rel);
      found.set(word, body);
      queue.push(...body.map((member) => member.text));
    }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** @param {{ build: string, name: string }} target @param {Member[]} members @param {ReturnType<typeof readDts>} dts */
function render(target, members, dts) {
  const own =
    target.build === "light" ? "the Engine of" : "the Engine members absent from light in";
  const lines = [
    `// @generated by scripts/wasm-types.mjs from ${own} ${dts.rel}. Do not edit.`,
    `// Run "${WRITE_LINE}" after a wasm build.`,
    "",
    `export interface ${target.name} {`,
    ...renderMembers(members),
    "}",
  ];
  for (const [name, body] of referencedClasses(members, dts)) {
    const doc = dts.classes.get(name)?.doc ?? [];
    lines.push("", ...doc, `export interface ${name} {`, ...renderMembers(body), "}");
  }
  return format(`${lines.join("\n")}\n`, target.out);
}

/** @param {Member[]} members */
function sorted(members) {
  return [...members].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** @param {string} root @returns {{ out: string, text: string }[]} */
function build(root) {
  const light = readDts(root, "light");
  const base = new Set(light.engine.map((member) => member.name));
  return TARGETS.map((target) => {
    const dts = target.build === "light" ? light : readDts(root, target.build);
    const members =
      target.build === "light" ? dts.engine : dts.engine.filter((member) => !base.has(member.name));
    return { out: target.out, text: render(target, sorted(members), dts) };
  });
}

const { mode, root } = parseArgs(process.argv.slice(2));
const outputs = build(root);

if (mode === "write") {
  for (const { out, text } of outputs) {
    const abs = path.join(root, out);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
} else {
  let stale = false;
  for (const { out, text } of outputs) {
    const abs = path.join(root, out);
    if (!existsSync(abs)) {
      process.stderr.write(`${out} is missing: run "${WRITE_LINE}"\n`);
      stale = true;
    } else if (readFileSync(abs, "utf8") !== text) {
      process.stderr.write(`${out} is out of date: run "${WRITE_LINE}"\n`);
      stale = true;
    }
  }
  if (stale) process.exit(1);
}
