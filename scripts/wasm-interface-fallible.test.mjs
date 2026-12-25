import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureRoot = join(repoRoot, "scripts/fixtures/wasm-interface");
const scriptPath = join(repoRoot, "scripts/wasm-interface.mjs");
const BUILDS = ["light", "physics2d", "physics3d"];
const SAFE_BODY = "return a + b;";
const THROW_BODY = "throw takeObject(a);";

/** @type {string[]} */
const temps = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/** @param {string} dir @param {string} build @param {string} [file] */
function glueFile(dir, build, file = "gwen_core.js") {
  return join(dir, "packages/core/wasm", build, file);
}

/** A fixture tree: light, physics2d and physics3d release builds. */
function copyFixture() {
  const dir = mkdtempSync(join(tmpdir(), "wasm-fallible-"));
  temps.push(dir);
  cpSync(fixtureRoot, dir, { recursive: true });
  const light = join(dir, "packages/core/wasm/light");
  for (const build of ["physics2d", "physics3d"]) {
    cpSync(light, join(dir, "packages/core/wasm", build), { recursive: true });
  }
  return dir;
}

function pinnedBin() {
  const parsed = JSON.parse(readFileSync(join(fixtureRoot, "wasm-size.json"), "utf8"));
  const { rust, wasmPack } = parsed.toolchain;
  const dir = mkdtempSync(join(tmpdir(), "wasm-fallible-bin-"));
  temps.push(dir);
  writeFileSync(
    join(dir, "rustc"),
    `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(`rustc ${rust} (x 2026-01-01)`)}\n`,
  );
  writeFileSync(
    join(dir, "wasm-pack"),
    `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(`wasm-pack ${wasmPack}`)}\n`,
  );
  chmodSync(join(dir, "rustc"), 0o755);
  chmodSync(join(dir, "wasm-pack"), 0o755);
  return dir;
}

/** @param {string} dir @param {string} flag */
function run(dir, flag) {
  return spawnSync(process.execPath, [scriptPath, flag, "--root", dir], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${pinnedBin()}${delimiter}${process.env.PATH ?? ""}` },
  });
}

/** @param {string} dir */
function runWrite(dir) {
  const result = run(dir, "--write");
  assert.equal(result.status, 0, result.stderr);
}

/** @param {string} dir */
function runCheck(dir) {
  return run(dir, "--check");
}

/** @param {string} dir @param {string} build */
function lockText(dir, build) {
  const file = join(dir, "scripts/wasm-interface", `${build}.lock.json`);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

/** @param {string} dir @param {string} build */
function parsedLock(dir, build) {
  const text = lockText(dir, build);
  return text.startsWith("{") ? JSON.parse(text) : {};
}

/** @param {string} file @param {string} from @param {string} to */
function edit(file, from, to) {
  const source = readFileSync(file, "utf8");
  const next = source.replace(from, to);
  assert.notEqual(next, source, `${file} has no ${from}`);
  writeFileSync(file, next);
}

/** Writes the js and d.ts of one build and makes both views agree with each other. */
function setGlue(dir, build, js, dts) {
  writeFileSync(glueFile(dir, build), js);
  writeFileSync(
    glueFile(dir, build, "gwen_core.d.ts"),
    `${dts}\nexport type InitInput = number;\n`,
  );
}

/** A written tree: three release builds, three dev builds, three locks. */
function writtenTree() {
  const dir = copyFixture();
  for (const build of BUILDS) {
    cpSync(
      join(dir, "packages/core/wasm", build),
      join(dir, "packages/core/wasm", `${build}-dev`),
      {
        recursive: true,
      },
    );
  }
  runWrite(dir);
  return dir;
}

/** @param {string} dir @param {string} build */
function makeCreateEntityThrow(dir, build) {
  edit(glueFile(dir, build), SAFE_BODY, THROW_BODY);
}

test("write lists the throwing member only", () => {
  const dir = copyFixture();
  makeCreateEntityThrow(dir, "light");
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, ["Engine.create_entity"]);
});

test("write gives an empty fallible", () => {
  const dir = copyFixture();
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, []);
  assert.match(lockText(dir, "light"), /"fallible":\[\]\}\n$/);
});

test("write lists all members, sorted", () => {
  const dir = copyFixture();
  setGlue(
    dir,
    "light",
    [
      "export class Engine {",
      "  constructor(max) { throw takeObject(max); }",
      "  zeta(a) { throw takeObject(a); }",
      "  create_entity(a) { throw takeObject(a); }",
      "}",
      "export class JsEntityId {",
      "  beta(a) { throw takeObject(a); }",
      "}",
      "export function gwen_abi_fingerprint() { throw takeObject(1); }",
      "export function aaa_fn() { throw takeObject(1); }",
      "",
    ].join("\n"),
    [
      "export class Engine {",
      "  constructor(max: number);",
      "  zeta(a: number): void;",
      "  create_entity(a: number): void;",
      "}",
      "export class JsEntityId {",
      "  beta(a: number): void;",
      "}",
      "export function gwen_abi_fingerprint(): number;",
      "export function aaa_fn(): number;",
    ].join("\n"),
  );
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, [
    "Engine.constructor",
    "Engine.create_entity",
    "Engine.zeta",
    "JsEntityId.beta",
    "aaa_fn",
    "gwen_abi_fingerprint",
  ]);
});

test("write keeps Engine only for a shared member name", () => {
  const dir = copyFixture();
  makeCreateEntityThrow(dir, "light");
  edit(
    glueFile(dir, "light"),
    "export class JsEntityId {}",
    "export class JsEntityId {\n  create_entity(a, b) {\n    return 1;\n  }\n}",
  );
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, ["Engine.create_entity"]);
});

test("write lists a throwing constructor", () => {
  const dir = copyFixture();
  edit(
    glueFile(dir, "light"),
    "export class Engine {",
    "export class Engine {\n  constructor(max) {\n    throw takeObject(max);\n  }",
  );
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, ["Engine.constructor"]);
  const other = copyFixture();
  edit(
    glueFile(other, "light"),
    "export class Engine {",
    "export class Engine {\n  constructor(max) {\n    this.max = max;\n  }",
  );
  makeCreateEntityThrow(other, "light");
  runWrite(other);
  assert.deepEqual(parsedLock(other, "light").fallible, ["Engine.create_entity"]);
});

test("write lists a throwing module function", () => {
  const dir = copyFixture();
  writeFileSync(
    glueFile(dir, "light"),
    `${readFileSync(glueFile(dir, "light"), "utf8")}\nexport function boom() {\n  throw takeObject(1);\n}\n`,
  );
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, ["boom"]);
});

test("write lists a throwing getter by its name", () => {
  const dir = copyFixture();
  edit(glueFile(dir, "light"), "return 0;", "throw takeObject(0);");
  runWrite(dir);
  assert.deepEqual(parsedLock(dir, "light").fallible, ["Engine.ptr"]);
});

/** @param {string} entry @param {string[]} dts */
function hasDtsLine(entry, dts) {
  const dot = entry.indexOf(".");
  if (dot === -1) return dts.some((line) => line.startsWith(`${entry}(`));
  const owner = entry.slice(0, dot);
  const member = entry.slice(dot + 1);
  return dts.some(
    (line) =>
      line.startsWith(`${owner}.${member}(`) ||
      line.startsWith(`${owner}.${member}:`) ||
      line.startsWith(`${owner}.readonly ${member}:`),
  );
}

test("every fallible entry has a dts line", () => {
  const dir = copyFixture();
  setGlue(
    dir,
    "light",
    [
      "export class Engine {",
      "  constructor(max) { throw takeObject(max); }",
      "  get ptr() { throw takeObject(0); }",
      "  create_entity(a) { throw takeObject(a); }",
      "}",
      "export class JsEntityId {}",
      "export function boom() { throw takeObject(1); }",
      "",
    ].join("\n"),
    [
      "export class Engine {",
      "  constructor(max: number);",
      "  readonly ptr: number;",
      "  create_entity(a: number): void;",
      "}",
      "export function boom(): void;",
    ].join("\n"),
  );
  runWrite(dir);
  const lock = parsedLock(dir, "light");
  assert.deepEqual(lock.fallible, [
    "Engine.constructor",
    "Engine.create_entity",
    "Engine.ptr",
    "boom",
  ]);
  for (const entry of lock.fallible) assert.equal(hasDtsLine(entry, lock.dts), true, entry);
});

test("fallible is last and a second write is identical", () => {
  const dir = copyFixture();
  makeCreateEntityThrow(dir, "light");
  runWrite(dir);
  const first = lockText(dir, "light");
  const keys = Object.keys(JSON.parse(first));
  assert.deepEqual(keys.slice(-2), ["dts", "fallible"]);
  runWrite(dir);
  assert.equal(lockText(dir, "light"), first);
});

test("check fails when a member starts to throw", () => {
  const dir = writtenTree();
  const before = lockText(dir, "light");
  makeCreateEntityThrow(dir, "light");
  const stale = runCheck(dir);
  assert.equal(stale.status, 1);
  assert.equal(
    stale.stderr,
    "[wasm-interface] light.fallible differs: +[Engine.create_entity] -[]\n",
  );
  assert.equal(lockText(dir, "light"), before);
  makeCreateEntityThrow(dir, "light-dev");
  runWrite(dir);
  const fresh = runCheck(dir);
  assert.equal(fresh.status, 0, fresh.stderr);
});

test("check fails when a member stops throwing", () => {
  const dir = writtenTree();
  makeCreateEntityThrow(dir, "light");
  makeCreateEntityThrow(dir, "light-dev");
  runWrite(dir);
  edit(glueFile(dir, "light"), THROW_BODY, SAFE_BODY);
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] light.fallible differs: +[] -[Engine.create_entity]\n",
  );
});

test("check names both changed builds", () => {
  const dir = writtenTree();
  makeCreateEntityThrow(dir, "light");
  makeCreateEntityThrow(dir, "physics3d");
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    [
      "[wasm-interface] light.fallible differs: +[Engine.create_entity] -[]",
      "[wasm-interface] physics3d.fallible differs: +[Engine.create_entity] -[]",
      "",
    ].join("\n"),
  );
});

test("check fails a lock without fallible", () => {
  const dir = writtenTree();
  const file = join(dir, "scripts/wasm-interface/light.lock.json");
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  delete parsed.fallible;
  writeFileSync(file, `${JSON.stringify(parsed)}\n`);
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] scripts/wasm-interface/light.lock.json is incomplete: run --write\n",
  );
});

test("check fails a dev glue that differs on fallible", () => {
  const dir = writtenTree();
  makeCreateEntityThrow(dir, "light-dev");
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] light-dev.fallible differs: +[Engine.create_entity] -[]\n",
  );
});

test("check fails when the dev glue is missing", () => {
  const dir = writtenTree();
  rmSync(glueFile(dir, "light-dev"));
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] packages/core/wasm/light-dev/gwen_core.js missing: run scripts/build-wasm.sh\n",
  );
});

test("committed locks hold 32, 66, 103 fallible entries", () => {
  const expected = { light: 32, physics2d: 66, physics3d: 103 };
  for (const build of BUILDS) {
    const parsed = JSON.parse(
      readFileSync(join(repoRoot, "scripts/wasm-interface", `${build}.lock.json`), "utf8"),
    );
    const fallible = Array.isArray(parsed.fallible) ? parsed.fallible : [];
    assert.equal(fallible.length, expected[build], build);
    assert.deepEqual(fallible, [...new Set(fallible)].sort(), build);
    for (const entry of fallible) assert.equal(hasDtsLine(entry, parsed.dts), true, entry);
  }
});
