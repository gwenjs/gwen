import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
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
const KEYS = ["build", "wasmBindgen", "names", "rawExports", "imports"];
const SENTINEL = '{"wasmBindgen":"do-not-touch"}\n';
const LIGHT_LOCK =
  '{"build":"light","wasmBindgen":"0.2.200","names":["Engine","Zebra"],"rawExports":["engine_free","engine_new"],"imports":["__wbg_a","__wbindgen_throw"]}\n';
const SORTED_NAMES = ["Engine", "Zebra"];

/** @type {string[]} */
const temps = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * @param {string} rootDir
 * @param {string} binDir
 */
function runWrite(rootDir, binDir) {
  return spawnSync(process.execPath, [scriptPath, "--write", "--root", rootDir], {
    cwd: rootDir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}` },
  });
}

function copyFixture() {
  const dir = mkdtempSync(join(tmpdir(), "wasm-interface-"));
  temps.push(dir);
  cpSync(fixtureRoot, dir, { recursive: true });
  const light = join(dir, "packages/core/wasm/light");
  for (const build of ["physics2d", "physics3d"]) {
    cpSync(light, join(dir, "packages/core/wasm", build), { recursive: true });
  }
  return dir;
}

/**
 * @param {string} rustLine
 * @param {string} packLine
 */
function writeShims(rustLine, packLine) {
  const dir = mkdtempSync(join(tmpdir(), "wasm-interface-bin-"));
  temps.push(dir);
  writeFileSync(join(dir, "rustc"), `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(rustLine)}\n`);
  writeFileSync(join(dir, "wasm-pack"), `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(packLine)}\n`);
  chmodSync(join(dir, "rustc"), 0o755);
  chmodSync(join(dir, "wasm-pack"), 0o755);
  return dir;
}

function fixturePins() {
  const parsed = JSON.parse(readFileSync(join(fixtureRoot, "wasm-size.json"), "utf8"));
  const toolchain = parsed.toolchain;
  return { rust: String(toolchain.rust), wasmPack: String(toolchain.wasmPack) };
}

function pinnedBin() {
  const pins = fixturePins();
  return writeShims(`rustc ${pins.rust} (x 2026-01-01)`, `wasm-pack ${pins.wasmPack}`);
}

/**
 * @param {string} dir
 * @param {string} build
 */
function readLock(dir, build) {
  const file = join(dir, "scripts/wasm-interface", `${build}.lock.json`);
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

/**
 * @param {string} dir
 */
function seed(dir) {
  const folder = join(dir, "scripts/wasm-interface");
  mkdirSync(folder, { recursive: true });
  for (const build of BUILDS) writeFileSync(join(folder, `${build}.lock.json`), SENTINEL);
}

/**
 * @param {string} dir
 * @param {string} build
 */
function namesOf(dir, build) {
  const text = readLock(dir, build);
  const parsed = text.startsWith("{") ? JSON.parse(text) : {};
  return Array.isArray(parsed.names) ? parsed.names : [];
}

test("write gives the exact lock of the light fixture build", () => {
  const dir = copyFixture();
  const result = runWrite(dir, pinnedBin());
  assert.equal(readLock(dir, "light"), LIGHT_LOCK);
  assert.equal(result.status, 0, result.stderr);
});

test("write gives three locks named after their build", () => {
  const dir = copyFixture();
  runWrite(dir, pinnedBin());
  for (const build of BUILDS) {
    const text = readLock(dir, build);
    const parsed = text.startsWith("{") ? JSON.parse(text) : {};
    assert.equal(parsed.build, build);
    assert.deepEqual(Object.keys(parsed), KEYS);
  }
});

test("a second write changes no byte", () => {
  const dir = copyFixture();
  const bin = pinnedBin();
  runWrite(dir, bin);
  const first = readLock(dir, "light");
  runWrite(dir, bin);
  assert.equal(readLock(dir, "light"), first);
  assert.equal(first, LIGHT_LOCK);
});

test("write with one build missing names the path and leaves the locks", () => {
  const dir = copyFixture();
  const rel = "packages/core/wasm/physics2d/gwen_core_factory.js";
  rmSync(join(dir, rel));
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} missing: run scripts/build-wasm.sh\n`);
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write refuses an unpinned rustc and leaves the locks", () => {
  const dir = copyFixture();
  const pins = fixturePins();
  const foundRust = "9.9.9";
  seed(dir);
  const result = runWrite(
    dir,
    writeShims(`rustc ${foundRust} (x 2026-01-01)`, `wasm-pack ${pins.wasmPack}`),
  );
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    `[wasm-interface] --write needs rustc ${pins.rust} and wasm-pack ${pins.wasmPack} (found rustc ${foundRust}, wasm-pack ${pins.wasmPack}): the lock is generated with the pinned toolchain, never by hand\n`,
  );
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write refuses an unpinned wasm-pack and leaves the locks", () => {
  const dir = copyFixture();
  const pins = fixturePins();
  const foundPack = "9.9.9";
  seed(dir);
  const result = runWrite(
    dir,
    writeShims(`rustc ${pins.rust} (x 2026-01-01)`, `wasm-pack ${foundPack}`),
  );
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    `[wasm-interface] --write needs rustc ${pins.rust} and wasm-pack ${pins.wasmPack} (found rustc ${pins.rust}, wasm-pack ${foundPack}): the lock is generated with the pinned toolchain, never by hand\n`,
  );
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("an export added to physics3d only lands in the physics3d lock", () => {
  const dir = copyFixture();
  const factory = join(dir, "packages/core/wasm/physics3d/gwen_core_factory.js");
  const source = readFileSync(factory, "utf8");
  const next = source.replace('["Zebra","Engine"]', '["Zebra","Engine","physics3d_only"]');
  assert.notEqual(next, source);
  writeFileSync(factory, next);
  runWrite(dir, pinnedBin());
  assert.deepEqual(namesOf(dir, "physics3d"), ["Engine", "Zebra", "physics3d_only"]);
  assert.deepEqual(namesOf(dir, "light"), SORTED_NAMES);
  assert.deepEqual(namesOf(dir, "physics2d"), SORTED_NAMES);
});
