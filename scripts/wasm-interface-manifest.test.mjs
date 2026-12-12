import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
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
const NO_LOCK_ROW = "[wasm-interface] no build has lock: true in wasm-size.json builds\n";

/** @type {string[]} */
const temps = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/** @param {string} name @param {{ dev?: boolean, lock?: boolean }} [flags] */
function row(name, flags = {}) {
  return {
    name,
    outDir: `packages/core/wasm/${name}`,
    dev: flags.dev ?? true,
    factory: true,
    lock: flags.lock ?? true,
  };
}

/** @param {string[]} extraBuilds a copy of the light folder is made for each */
function copyFixture(extraBuilds = []) {
  const dir = mkdtempSync(join(tmpdir(), "wasm-interface-manifest-"));
  temps.push(dir);
  cpSync(fixtureRoot, dir, { recursive: true });
  const light = join(dir, "packages/core/wasm/light");
  for (const build of ["physics2d", "physics3d", ...extraBuilds]) {
    cpSync(light, join(dir, "packages/core/wasm", build), { recursive: true });
  }
  return dir;
}

/** @param {string} dir @param {(manifest: Record<string, unknown>) => void} change */
function editManifest(dir, change) {
  const file = join(dir, "wasm-size.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  change(manifest);
  writeFileSync(file, `${JSON.stringify(manifest)}\n`);
}

/** @param {string} dir @param {unknown[]} builds */
function setBuilds(dir, builds) {
  editManifest(dir, (manifest) => {
    manifest.builds = builds;
  });
}

function pinnedBin() {
  const parsed = JSON.parse(readFileSync(join(fixtureRoot, "wasm-size.json"), "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "wasm-interface-manifest-bin-"));
  temps.push(dir);
  writeFileSync(
    join(dir, "rustc"),
    `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(`rustc ${parsed.toolchain.rust} (x 2026-01-01)`)}\n`,
  );
  writeFileSync(
    join(dir, "wasm-pack"),
    `#!/bin/sh\nprintf '%s\\n' ${JSON.stringify(`wasm-pack ${parsed.toolchain.wasmPack}`)}\n`,
  );
  chmodSync(join(dir, "rustc"), 0o755);
  chmodSync(join(dir, "wasm-pack"), 0o755);
  return dir;
}

/** @param {string} dir @param {"--write" | "--check"} flag */
function run(dir, flag) {
  return spawnSync(process.execPath, [scriptPath, flag, "--root", dir], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, PATH: `${pinnedBin()}${delimiter}${process.env.PATH ?? ""}` },
  });
}

/** @param {string} dir @returns {string[]} */
function lockFiles(dir) {
  const folder = join(dir, "scripts/wasm-interface");
  return existsSync(folder) ? readdirSync(folder).sort() : [];
}

/** A written tree: the three fixture builds, their -dev copies, three locks. */
function writtenTree() {
  const dir = copyFixture();
  for (const build of ["light", "physics2d", "physics3d"]) {
    cpSync(
      join(dir, "packages/core/wasm", build),
      join(dir, "packages/core/wasm", `${build}-dev`),
      {
        recursive: true,
      },
    );
  }
  const result = run(dir, "--write");
  assert.equal(result.status, 0, result.stderr);
  return dir;
}

test("write gives one lock file per lock row", () => {
  const dir = copyFixture();
  setBuilds(dir, [row("light"), row("physics2d"), row("physics3d", { lock: false })]);
  const result = run(dir, "--write");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lockFiles(dir), ["light.lock.json", "physics2d.lock.json"]);
});

test("write with a fourth lock row writes its lock file", () => {
  const dir = copyFixture(["extra"]);
  setBuilds(dir, [row("light"), row("physics2d"), row("physics3d"), row("extra")]);
  const result = run(dir, "--write");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lockFiles(dir), [
    "extra.lock.json",
    "light.lock.json",
    "physics2d.lock.json",
    "physics3d.lock.json",
  ]);
  const extra = JSON.parse(
    readFileSync(join(dir, "scripts/wasm-interface/extra.lock.json"), "utf8"),
  );
  assert.equal(extra.build, "extra");
});

test("write and check with no lock row exit 1 and write nothing", () => {
  const dir = copyFixture();
  setBuilds(dir, [row("light", { lock: false }), row("physics2d", { lock: false })]);
  for (const flag of /** @type {const} */ (["--write", "--check"])) {
    const result = run(dir, flag);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, NO_LOCK_ROW);
    assert.deepEqual(lockFiles(dir), []);
  }
});

test("check skips the dev compare of a row with dev false", () => {
  const dir = writtenTree();
  setBuilds(dir, [row("light", { dev: false }), row("physics2d"), row("physics3d")]);
  rmSync(join(dir, "packages/core/wasm/light-dev"), { recursive: true });
  const result = run(dir, "--check");
  assert.equal(result.status, 0, result.stderr);
});

test("check needs no lock file for a lock false row", () => {
  const dir = writtenTree();
  setBuilds(dir, [row("light"), row("physics2d"), row("physics3d", { lock: false })]);
  rmSync(join(dir, "scripts/wasm-interface/physics3d.lock.json"));
  const result = run(dir, "--check");
  assert.equal(result.status, 0, result.stderr);
});

test("write and check with no builds key exit 1 naming builds", () => {
  const dir = copyFixture();
  editManifest(dir, (manifest) => {
    delete manifest.builds;
  });
  for (const flag of /** @type {const} */ (["--write", "--check"])) {
    const result = run(dir, flag);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /builds/);
    assert.deepEqual(lockFiles(dir), []);
  }
});

const ORPHAN = (build) =>
  `[wasm-interface] ${build}.lock.json has no lock row: set lock: true or delete the file\n`;

test("check fails when a row with a lock file is flipped to lock false", () => {
  const dir = writtenTree();
  setBuilds(dir, [row("light"), row("physics2d"), row("physics3d", { lock: false })]);
  const result = run(dir, "--check");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, ORPHAN("physics3d"));
  assert.ok(lockFiles(dir).includes("physics3d.lock.json"), "the lock file stays");
});

test("check lists orphan lock files sorted", () => {
  const dir = writtenTree();
  const folder = join(dir, "scripts/wasm-interface");
  cpSync(join(folder, "light.lock.json"), join(folder, "ghost.lock.json"));
  writeFileSync(join(folder, "notes.txt"), "not a lock\n");
  setBuilds(dir, [row("light"), row("physics2d"), row("physics3d", { lock: false })]);
  const result = run(dir, "--check");
  assert.equal(result.status, 1);
  assert.equal(result.stderr, `${ORPHAN("ghost")}${ORPHAN("physics3d")}`);
});
