/**
 * Every infallible wasm export carries one `Cannot fail: <reason>.` doc line in the
 * generated interface of its build, and no fallible export carries one.
 *
 * The three locks `scripts/wasm-interface/<build>.lock.json` say which members exist
 * (`dts`), which of them can refuse (`fallible`) and which have a Rust export
 * (`rawExports`): glue internals (`free`, `[Symbol.dispose]`, constructors) have none,
 * so the locks leave them out and no list is written here. The module function
 * `gwen_abi_fingerprint` is in no generated file, so only its lock entry is read.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The light build gives the base; each physics build gives the members it adds. */
const BUILDS = [
  {
    build: "light",
    out: "packages/schema/src/wasm-exports.generated.ts",
    engine: "WasmEngineBase",
  },
  {
    build: "physics2d",
    out: "packages/physics2d/src/plugin/wasm-exports.generated.ts",
    engine: "Physics2DWasmBridge",
  },
  {
    build: "physics3d",
    out: "packages/physics3d/src/plugin/wasm-exports.generated.ts",
    engine: "Physics3DWasmBridge",
  },
];

const CANNOT_FAIL = /^\s*\* Cannot fail: \S/;

/** @param {string} file */
function read(file) {
  return readFileSync(join(ROOT, file), "utf8");
}

/** @param {string} build */
function readLock(build) {
  return JSON.parse(read(`scripts/wasm-interface/${build}.lock.json`));
}

/**
 * One `dts` entry: `Engine.add_component(...)`, `JsEntityId.readonly index: number;`,
 * `gwen_abi_fingerprint(): number;`.
 * @param {string} entry
 * @returns {{ cls: string | null, name: string, key: string }}
 */
function parseMember(entry) {
  const match = /^(?:(\w+)\.)?(?:(?:readonly|private) )?(\[[^\]]+\]|\w+)/.exec(entry);
  assert.ok(match, `unreadable dts entry: ${entry}`);
  const cls = match[1] ?? null;
  const name = match[2] ?? "";
  return { cls, name, key: cls === null ? name : `${cls}.${name}` };
}

/**
 * The members of a generated file with their doc block: `Class.member` to the line
 * range of its `/** ... *\/` and its text. The interface of the Engine members stands
 * for the class `Engine`.
 * @param {string} text
 * @param {string} engineInterface
 * @returns {Map<string, { start: number, end: number, lines: string[] } | null>}
 */
function parseGenerated(text, engineInterface) {
  const lines = text.split("\n");
  /** @type {Map<string, { start: number, end: number, lines: string[] } | null>} */
  const members = new Map();
  let cls = null;
  let doc = null;
  let open = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const header = /^export interface (\w+) \{$/.exec(line);
    if (header) {
      cls = header[1] === engineInterface ? "Engine" : (header[1] ?? null);
      doc = null;
      continue;
    }
    if (line === "}") {
      cls = null;
      doc = null;
      continue;
    }
    if (cls === null) continue;
    if (open !== null) {
      if (line.trim() === "*/") {
        doc = { start: open, end: index, lines: lines.slice(open, index + 1) };
        open = null;
      }
      continue;
    }
    if (line.trim() === "/**" && line.startsWith("  /**")) {
      open = index;
      continue;
    }
    const member = /^ {2}(?:readonly )?(\[[^\]]+\]|\w+)\s*[(:?]/.exec(line);
    if (member) {
      members.set(`${cls}.${member[1]}`, doc !== null && doc.end === index - 1 ? doc : null);
      doc = null;
    }
  }
  return members;
}

/** @param {{ lines: string[] } | null | undefined} entry */
function hasCannotFail(entry) {
  return (
    entry !== undefined && entry !== null && entry.lines.some((line) => CANNOT_FAIL.test(line))
  );
}

/**
 * The line before the closing `*\/` is the Cannot fail line: it is the last `///` line of
 * the Rust block.
 * @param {{ lines: string[] } | null | undefined} entry
 */
function endsWithCannotFail(entry) {
  return entry !== undefined && entry !== null && CANNOT_FAIL.test(entry.lines.at(-2) ?? "");
}

const RUST_ROOT = "crates/gwen-core/src";
const RUST_CANNOT_FAIL = /^\s*\/\/\/ Cannot fail: \S/;

/** @param {string} dir @returns {string[]} */
function rustFiles(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((item) =>
    item.isDirectory()
      ? rustFiles(`${dir}/${item.name}`)
      : item.name.endsWith(".rs")
        ? [`${dir}/${item.name}`]
        : [],
  );
}

/**
 * The last `///` line above `pub fn <name>` in the Rust source, attributes skipped, or
 * `null` when no Rust file declares it. Module functions are in no generated file, so
 * their doc line is read here.
 * @param {string} name
 * @returns {string | null | undefined} `undefined`: no `pub fn <name>`; `null`: no doc line
 */
function rustLastDocLine(name) {
  const declaration = new RegExp(`^\\s*pub fn ${name}\\(`);
  for (const file of rustFiles(RUST_ROOT)) {
    const lines = read(file).split("\n");
    const at = lines.findIndex((line) => declaration.test(line));
    if (at < 0) continue;
    let index = at - 1;
    while (index >= 0 && /^\s*#\[/.test(lines[index] ?? "")) index -= 1;
    const line = lines[index] ?? "";
    return /^\s*\/\/\//.test(line) ? line : null;
  }
  return undefined;
}

/**
 * The members this build puts in its generated file: all of them for light, the ones
 * light does not have for a physics build.
 * @param {string} build
 */
function ownMembers(build) {
  const members = readLock(build).dts.map(parseMember);
  if (build === "light") return members;
  const base = new Set(readLock("light").dts.map((entry) => parseMember(entry).key));
  return members.filter((member) => !base.has(member.key));
}

/**
 * What is wrong in the generated text of one build.
 * @param {{ build: string, engine: string }} target
 * @param {string} text
 * @returns {{ build: string, key: string, problem: string }[]}
 */
function check(target, text) {
  const lock = readLock(target.build);
  const raw = new Set(lock.rawExports);
  const fallible = new Set(lock.fallible);
  const docs = parseGenerated(text, target.engine);
  /** @type {{ build: string, key: string, problem: string }[]} */
  const found = [];
  for (const member of ownMembers(target.build)) {
    const { build } = target;
    const entry = docs.get(member.key);
    if (fallible.has(member.key)) {
      if (hasCannotFail(entry)) {
        found.push({ build, key: member.key, problem: "a fallible member has a Cannot fail line" });
      }
      continue;
    }
    const exported = raw.has(
      member.cls === null ? member.name : `${member.cls.toLowerCase()}_${member.name}`,
    );
    if (!exported) continue;
    if (member.cls === null) {
      const last = rustLastDocLine(member.name);
      if (last === undefined) {
        found.push({ build, key: member.key, problem: "is not in the Rust source" });
      } else if (last === null || !RUST_CANNOT_FAIL.test(last)) {
        found.push({ build, key: member.key, problem: "has no Cannot fail line" });
      }
      continue;
    }
    if (!docs.has(member.key)) {
      found.push({ build, key: member.key, problem: "is not in the generated file" });
    } else if (!endsWithCannotFail(entry)) {
      found.push({ build, key: member.key, problem: "has no Cannot fail line" });
    }
  }
  return found;
}

const LIGHT = BUILDS[0];

test("every non-fallible export of each build has a Cannot fail line and no fallible export has one", () => {
  const found = BUILDS.flatMap((target) => check(target, read(target.out)));
  assert.deepEqual(
    found.map((item) => `${item.build} ${item.key} ${item.problem}`),
    [],
  );
});

test("a member missing its Cannot fail line is the only one reported and is named", () => {
  assert.ok(LIGHT, "the light build is listed");
  const text = read(LIGHT.out);
  const docs = parseGenerated(text, LIGHT.engine);
  const fallible = new Set(readLock("light").fallible);
  const victim = ownMembers("light").find(
    (member) => !fallible.has(member.key) && endsWithCannotFail(docs.get(member.key)),
  );
  assert.ok(victim, "a non-fallible light member carries a Cannot fail line to remove");
  const entry = docs.get(victim.key);
  assert.ok(entry);
  const lines = text.split("\n");
  const at = lines.findIndex(
    (line, index) => index >= entry.start && index <= entry.end && CANNOT_FAIL.test(line),
  );
  lines.splice(at, 1);
  assert.deepEqual(check(LIGHT, lines.join("\n")), [
    { build: "light", key: victim.key, problem: "has no Cannot fail line" },
  ]);
});

test("a fallible member carrying a Cannot fail line is the only one reported and is named", () => {
  assert.ok(LIGHT, "the light build is listed");
  const text = read(LIGHT.out);
  const docs = parseGenerated(text, LIGHT.engine);
  const victim = readLock("light")
    .fallible.map((key) => ({ key, entry: docs.get(key) }))
    .find((item) => item.entry !== undefined && item.entry !== null);
  assert.ok(victim?.entry, "a fallible light member has a doc block");
  const lines = text.split("\n");
  lines.splice(victim.entry.end, 0, "   * Cannot fail: a line a fallible member must not carry.");
  assert.deepEqual(check(LIGHT, lines.join("\n")), [
    { build: "light", key: victim.key, problem: "a fallible member has a Cannot fail line" },
  ]);
});
