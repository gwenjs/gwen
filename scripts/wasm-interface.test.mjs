import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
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
const KEYS = [
  "build",
  "wasmBindgen",
  "names",
  "rawExports",
  "imports",
  "js",
  "wasm",
  "dts",
  "fallible",
];
const SENTINEL = '{"wasmBindgen":"do-not-touch"}\n';
const JS_VIEW = ["create_entity(a, b)", "get ptr()", "gwen_abi_fingerprint()"];
const WASM_VIEW = ["engine_new ()->(f64)", "gwen_abi_fingerprint (i32)->(i32)"];
const DTS_VIEW = [
  "Engine.create_entity(a: number, b: number): number;",
  "Engine.readonly ptr: number;",
  "gwen_abi_fingerprint(): number;",
];
const LIGHT_LOCK = `${JSON.stringify({
  build: "light",
  wasmBindgen: "0.2.200",
  names: ["Engine", "Zebra"],
  rawExports: ["engine_free", "engine_new"],
  imports: ["__wbg_a", "__wbindgen_throw"],
  js: JS_VIEW,
  wasm: WASM_VIEW,
  dts: DTS_VIEW,
  fallible: [],
})}\n`;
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

/**
 * @param {string} dir
 * @param {string} build
 */
function parsedLock(dir, build) {
  const text = readLock(dir, build);
  return text.startsWith("{") ? JSON.parse(text) : {};
}

/** @param {string | undefined} extra */
function wasmModule(extra) {
  /** @param {number} value */
  const leb = (value) => {
    /** @type {number[]} */
    const bytes = [];
    let rest = value;
    do {
      let byte = rest & 0x7f;
      rest >>>= 7;
      if (rest !== 0) byte |= 0x80;
      bytes.push(byte);
    } while (rest !== 0);
    return Buffer.from(bytes);
  };
  /** @param {string} text */
  const named = (text) => Buffer.concat([leb(Buffer.byteLength(text)), Buffer.from(text)]);
  const types = Buffer.from([0x02, 0x60, 0x01, 0x7f, 0x01, 0x7f, 0x60, 0x00, 0x01, 0x7c]);
  const imports = Buffer.concat([
    Buffer.from([0x01]),
    named("env"),
    named("imp"),
    Buffer.from([0x00, 0x00]),
  ]);
  const funcTypes = extra === undefined ? [0x01, 0x00, 0x01] : [0x01, 0x00, 0x01, 0x01];
  /** @type {Array<[string, number, number]>} */
  const rows = [
    ["__wbindgen_malloc", 0, extra === undefined ? 3 : 4],
    ["memory", 2, 0],
    ["engine_new", 0, 1],
    ["gwen_abi_fingerprint", 0, 2],
  ];
  if (extra !== undefined) rows.push([extra, 0, 3]);
  const exportBody = [Buffer.from([rows.length])];
  for (const [text, kind, index] of rows) {
    exportBody.push(named(text), Buffer.from([kind, index]));
  }
  /** @param {number} id @param {Buffer} body */
  const section = (id, body) => Buffer.concat([Buffer.from([id]), leb(body.length), body]);
  return Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    section(1, types),
    section(2, imports),
    section(3, Buffer.from([funcTypes.length, ...funcTypes])),
    section(7, Buffer.concat(exportBody)),
  ]);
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

test("write gives the exact js list", () => {
  const dir = copyFixture();
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(parsedLock(dir, "light").js, JS_VIEW);
});

test("write gives the exact wasm list", () => {
  const dir = copyFixture();
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(parsedLock(dir, "light").wasm, WASM_VIEW);
});

test("write gives the exact dts list", () => {
  const dir = copyFixture();
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(parsedLock(dir, "light").dts, DTS_VIEW);
});

test("a second write keeps the three views", () => {
  const dir = copyFixture();
  const bin = pinnedBin();
  runWrite(dir, bin);
  const first = parsedLock(dir, "light");
  runWrite(dir, bin);
  const second = parsedLock(dir, "light");
  assert.deepEqual(second.js, JS_VIEW);
  assert.deepEqual(second.wasm, WASM_VIEW);
  assert.deepEqual(second.dts, DTS_VIEW);
  assert.deepEqual(second.js, first.js);
  assert.deepEqual(second.wasm, first.wasm);
  assert.deepEqual(second.dts, first.dts);
});

test("an export added to physics3d lands in its views only", () => {
  const dir = copyFixture();
  const build = "physics3d";
  const folder = join(dir, "packages/core/wasm", build);
  writeFileSync(
    join(folder, "gwen_core.js"),
    `${readFileSync(join(folder, "gwen_core.js"), "utf8")}\nexport function physics3d_only() {}\n`,
  );
  const dts = readFileSync(join(folder, "gwen_core.d.ts"), "utf8");
  const marked = dts.replace(
    "export type InitInput",
    "export function physics3d_only(): void;\nexport type InitInput",
  );
  assert.notEqual(marked, dts);
  writeFileSync(join(folder, "gwen_core.d.ts"), marked);
  writeFileSync(join(folder, "gwen_core_bg.wasm"), wasmModule("physics3d_only"));
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 0, result.stderr);
  const physics = parsedLock(dir, build);
  assert.deepEqual(physics.js, [...JS_VIEW, "physics3d_only()"]);
  assert.deepEqual(physics.wasm, [...WASM_VIEW, "physics3d_only ()->(f64)"]);
  assert.deepEqual(physics.dts, [...DTS_VIEW, "physics3d_only(): void;"]);
  for (const other of ["light", "physics2d"]) {
    const lock = parsedLock(dir, other);
    assert.deepEqual(lock.js, JS_VIEW);
    assert.deepEqual(lock.wasm, WASM_VIEW);
    assert.deepEqual(lock.dts, DTS_VIEW);
  }
});

test("write with a missing d.ts names the path", () => {
  const dir = copyFixture();
  const rel = "packages/core/wasm/light/gwen_core.d.ts";
  rmSync(join(dir, rel));
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} missing: run scripts/build-wasm.sh\n`);
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write with a missing wasm names the path", () => {
  const dir = copyFixture();
  const rel = "packages/core/wasm/light/gwen_core_bg.wasm";
  rmSync(join(dir, rel));
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} missing: run scripts/build-wasm.sh\n`);
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write with a missing glue js names the path", () => {
  const dir = copyFixture();
  const rel = "packages/core/wasm/light/gwen_core.js";
  rmSync(join(dir, rel));
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} missing: run scripts/build-wasm.sh\n`);
  assert.equal(result.stderr.includes("failed to load"), false);
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write names an unexpected d.ts line", () => {
  const dir = copyFixture();
  const rel = "packages/core/wasm/light/gwen_core.d.ts";
  const file = join(dir, rel);
  const source = readFileSync(file, "utf8");
  const next = source.replace(
    "export type InitInput",
    "export const nope = 1;\nexport type InitInput",
  );
  assert.notEqual(next, source);
  writeFileSync(file, next);
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    `[wasm-interface] ${rel} has an unexpected line: export const nope = 1;\n`,
  );
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write refuses a d.ts without InitInput", () => {
  const dir = copyFixture();
  const rel = "packages/core/wasm/light/gwen_core.d.ts";
  const file = join(dir, rel);
  const source = readFileSync(file, "utf8");
  const next = source.replace("export type InitInput = number;\n", "");
  assert.notEqual(next, source);
  writeFileSync(file, next);
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} has no InitInput type\n`);
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("write refuses a wasm type not a functype", () => {
  const dir = copyFixture();
  const file = join(dir, "packages/core/wasm/light/gwen_core_bg.wasm");
  const bytes = readFileSync(file);
  const form = bytes.indexOf(0x60);
  assert.ok(form > 0);
  const broken = Buffer.from(bytes);
  broken[form] = 0x00;
  writeFileSync(file, broken);
  seed(dir);
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "wasm type section is not a functype\n");
  for (const build of BUILDS) assert.equal(readLock(dir, build), SENTINEL);
});

test("the committed locks match rawExports", () => {
  /** @param {string} name */
  const passes = (name) =>
    name.startsWith("engine_") ||
    name.startsWith("physics") ||
    name.startsWith("jsentityid_") ||
    name === "gwen_abi_fingerprint";
  for (const build of BUILDS) {
    const parsed = JSON.parse(
      readFileSync(join(repoRoot, "scripts/wasm-interface", `${build}.lock.json`), "utf8"),
    );
    const js = Array.isArray(parsed.js) ? parsed.js : [];
    const wasm = Array.isArray(parsed.wasm) ? parsed.wasm : [];
    const dts = Array.isArray(parsed.dts) ? parsed.dts : [];
    assert.ok(js.length > 0, `${build} js`);
    assert.ok(wasm.length > 0, `${build} wasm`);
    assert.ok(dts.length > 0, `${build} dts`);
    assert.deepEqual(js, [...js].sort(), `${build} js`);
    assert.deepEqual(wasm, [...wasm].sort(), `${build} wasm`);
    assert.deepEqual(dts, [...dts].sort(), `${build} dts`);
    const filtered = parsed.rawExports.filter(passes);
    const names = wasm.map((line) => line.split(" ")[0]);
    assert.equal(new Set(names).size, names.length, `${build} wasm`);
    assert.deepEqual([...names].sort(), [...filtered].sort(), `${build} wasm`);
    for (const name of names) assert.ok(parsed.rawExports.includes(name), `${build} ${name}`);
  }
});

const CHECK_BUILDS = ["light", "physics2d", "physics3d"];
const USAGE =
  "[wasm-interface] usage: node scripts/wasm-interface.mjs --write|--check [--root <dir>]\n";

/**
 * @param {string} rootDir
 * @param {string[]} flags
 * @param {string} [binDir]
 */
function runWith(rootDir, flags, binDir) {
  const prefix = binDir === undefined ? "" : `${binDir}${delimiter}`;
  return spawnSync(process.execPath, [scriptPath, ...flags, "--root", rootDir], {
    cwd: rootDir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${prefix}${process.env.PATH ?? ""}` },
  });
}

/** @param {string} rootDir */
function runCheck(rootDir) {
  return runWith(rootDir, ["--check"]);
}

/** A written tree: three release builds, three dev builds, three locks. */
function writtenTree() {
  const dir = copyFixture();
  for (const build of CHECK_BUILDS) {
    cpSync(
      join(dir, "packages/core/wasm", build),
      join(dir, "packages/core/wasm", `${build}-dev`),
      { recursive: true },
    );
  }
  const result = runWrite(dir, pinnedBin());
  assert.equal(result.status, 0, result.stderr);
  return dir;
}

/** @param {string} dir @returns {Record<string, string>} */
function snapshot(dir) {
  /** @type {Record<string, string>} */
  const files = {};
  for (const rel of readdirSync(dir, { recursive: true })) {
    const name = String(rel);
    if (statSync(join(dir, name)).isFile()) {
      files[name] = readFileSync(join(dir, name)).toString("base64");
    }
  }
  return files;
}

/**
 * @param {string} dir
 * @param {string} rel
 * @param {string} from
 * @param {string} to
 */
function edit(dir, rel, from, to) {
  const file = join(dir, rel);
  const source = readFileSync(file, "utf8");
  const next = source.replace(from, to);
  assert.notEqual(next, source);
  writeFileSync(file, next);
}

/** @param {string} dir @param {string} build @param {string} file */
function glueFile(dir, build, file) {
  return join(dir, "packages/core/wasm", build, file);
}

/**
 * The tree is stale: check fails with this exact stderr, then --write makes it pass.
 * @param {string} dir
 * @param {string} stderr
 * @param {() => void} [mendDev] copies the change to the -dev build, which must follow the lock
 */
function assertStaleThenWritten(dir, stderr, mendDev) {
  const stale = runCheck(dir);
  assert.equal(stale.status, 1);
  assert.equal(stale.stderr, stderr);
  if (mendDev) mendDev();
  const written = runWrite(dir, pinnedBin());
  assert.equal(written.status, 0, written.stderr);
  const fresh = runCheck(dir);
  assert.equal(fresh.status, 0, fresh.stderr);
}

test("check on an untouched tree exits 0 and changes no file", () => {
  const dir = writtenTree();
  const before = snapshot(dir);
  const result = runCheck(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(snapshot(dir), before);
});

test("check names a name added", () => {
  const dir = writtenTree();
  edit(
    dir,
    "packages/core/wasm/light/gwen_core_factory.js",
    '["Zebra","Engine"]',
    '["Zebra","Engine","added"]',
  );
  assertStaleThenWritten(dir, "[wasm-interface] light.names differs: +[added] -[]\n", () =>
    edit(
      dir,
      "packages/core/wasm/light-dev/gwen_core_factory.js",
      '["Zebra","Engine"]',
      '["Zebra","Engine","added"]',
    ),
  );
});

test("check names a name removed", () => {
  const dir = writtenTree();
  edit(dir, "packages/core/wasm/light/gwen_core_factory.js", '["Zebra","Engine"]', '["Zebra"]');
  assertStaleThenWritten(dir, "[wasm-interface] light.names differs: +[] -[Engine]\n", () =>
    edit(
      dir,
      "packages/core/wasm/light-dev/gwen_core_factory.js",
      '["Zebra","Engine"]',
      '["Zebra"]',
    ),
  );
});

test("check names a changed js parameter list", () => {
  const dir = writtenTree();
  edit(
    dir,
    "packages/core/wasm/light/gwen_core.js",
    "create_entity(a, b)",
    "create_entity(a, b, c)",
  );
  assertStaleThenWritten(
    dir,
    "[wasm-interface] light.js differs: +[create_entity(a, b, c)] -[create_entity(a, b)]\n",
  );
});

test("check names a changed wasm signature", () => {
  const dir = writtenTree();
  const file = glueFile(dir, "light", "gwen_core_bg.wasm");
  const bytes = readFileSync(file);
  const at = bytes.indexOf(Buffer.from([0x60, 0x01, 0x7f, 0x01, 0x7f]));
  assert.ok(at > 0);
  const changed = Buffer.from(bytes);
  changed[at + 2] = 0x7e;
  writeFileSync(file, changed);
  assertStaleThenWritten(
    dir,
    "[wasm-interface] light.wasm differs: +[gwen_abi_fingerprint (i64)->(i32)] -[gwen_abi_fingerprint (i32)->(i32)]\n",
  );
});

test("check names a changed dts type", () => {
  const dir = writtenTree();
  edit(
    dir,
    "packages/core/wasm/light/gwen_core.d.ts",
    "b: number): number;",
    "b: string): number;",
  );
  assertStaleThenWritten(
    dir,
    "[wasm-interface] light.dts differs: +[Engine.create_entity(a: number, b: string): number;] -[Engine.create_entity(a: number, b: number): number;]\n",
  );
});

test("check names two stale builds", () => {
  const dir = writtenTree();
  for (const build of ["light", "physics3d"]) {
    edit(
      dir,
      `packages/core/wasm/${build}/gwen_core_factory.js`,
      '["Zebra","Engine"]',
      '["Zebra"]',
    );
  }
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] light.names differs: +[] -[Engine]\n[wasm-interface] physics3d.names differs: +[] -[Engine]\n",
  );
});

test("check with a missing lock names its path", () => {
  const dir = writtenTree();
  rmSync(join(dir, "scripts/wasm-interface/light.lock.json"));
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] scripts/wasm-interface/light.lock.json missing: run --write\n",
  );
});

test("check with a missing build file names its path", () => {
  const dir = writtenTree();
  const rel = "packages/core/wasm/light/gwen_core_bg.wasm";
  rmSync(join(dir, rel));
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} missing: run scripts/build-wasm.sh\n`);
});

test("check lets a dev build have an extra import", () => {
  const dir = writtenTree();
  edit(
    dir,
    "packages/core/wasm/light-dev/gwen_core_factory.js",
    '"__wbg_a"]',
    '"__wbg_a","__wbg_dev_only"]',
  );
  const result = runCheck(dir);
  assert.equal(result.status, 0, result.stderr);
});

test("check fails a dev build with a missing name", () => {
  const dir = writtenTree();
  edit(dir, "packages/core/wasm/light-dev/gwen_core_factory.js", '["Zebra","Engine"]', '["Zebra"]');
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "[wasm-interface] light-dev.names differs: +[] -[Engine]\n");
});

test("check fails a dev build with an extra name", () => {
  const dir = writtenTree();
  edit(
    dir,
    "packages/core/wasm/light-dev/gwen_core_factory.js",
    '["Zebra","Engine"]',
    '["Zebra","Engine","extra"]',
  );
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "[wasm-interface] light-dev.names differs: +[extra] -[]\n");
});

test("check names a changed release rawExports and imports entry", () => {
  const dir = writtenTree();
  const file = "packages/core/wasm/light/gwen_core_factory.js";
  edit(dir, file, '"engine_free"', '"engine_drop"');
  edit(dir, file, '"__wbg_a"', '"__wbg_b"');
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] light.rawExports differs: +[engine_drop] -[engine_free]\n[wasm-interface] light.imports differs: +[__wbg_b] -[__wbg_a]\n",
  );
});

test("check fails a dev build lacking a release import", () => {
  const dir = writtenTree();
  edit(
    dir,
    "packages/core/wasm/light-dev/gwen_core_factory.js",
    '["__wbindgen_throw","__wbg_a"]',
    '["__wbindgen_throw"]',
  );
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "[wasm-interface] light-dev.imports differs: +[] -[__wbg_a]\n");
});

test("check fails a dev build with a changed rawExports entry", () => {
  const dir = writtenTree();
  edit(dir, "packages/core/wasm/light-dev/gwen_core_factory.js", '"engine_free"', '"engine_drop"');
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    "[wasm-interface] light-dev.rawExports differs: +[engine_drop] -[engine_free]\n",
  );
});

test("check with a missing dev build names its path", () => {
  const dir = writtenTree();
  const rel = "packages/core/wasm/physics2d-dev/gwen_core_factory.js";
  rmSync(join(dir, rel));
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `[wasm-interface] ${rel} missing: run scripts/build-wasm.sh\n`);
});

test("neither --write nor --check exits 1 with the usage", () => {
  const dir = writtenTree();
  const result = runWith(dir, []);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, USAGE);
});

test("both --write and --check exit 1 with the usage", () => {
  const dir = writtenTree();
  const before = snapshot(dir);
  const result = runWith(dir, ["--write", "--check"], pinnedBin());
  assert.equal(result.status, 1);
  assert.equal(result.stderr, USAGE);
  assert.deepEqual(snapshot(dir), before);
});

test("check needs no pinned toolchain", () => {
  const dir = writtenTree();
  const result = runWith(
    dir,
    ["--check"],
    writeShims("rustc 9.9.9 (x 2026-01-01)", "wasm-pack 9.9.9"),
  );
  assert.equal(result.status, 0, result.stderr);
});

test("check names a changed wasmBindgen version", () => {
  const dir = writtenTree();
  edit(dir, "Cargo.lock", 'version = "0.2.200"', 'version = "0.2.201"');
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(
    result.stderr,
    CHECK_BUILDS.map(
      (build) =>
        `[wasm-interface] ${build}.wasmBindgen differs: Cargo.lock 0.2.201 != lock 0.2.200\n`,
    ).join(""),
  );
});

test("check names a free() dropped from one of two classes", () => {
  const dir = writtenTree();
  const rel = "packages/core/wasm/light/gwen_core.js";
  edit(dir, rel, "export class Engine {", "export class Engine {\n  free() {}");
  edit(dir, rel, "export class JsEntityId {}", "export class JsEntityId {\n  free() {}\n}");
  const written = runWrite(dir, pinnedBin());
  assert.equal(written.status, 0, written.stderr);
  assert.equal(runCheck(dir).status, 0);
  edit(dir, rel, "export class JsEntityId {\n  free() {}\n}", "export class JsEntityId {}");
  const result = runCheck(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, "[wasm-interface] light.js differs: +[] -[free()]\n");
});
