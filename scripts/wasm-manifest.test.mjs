import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = join(repoRoot, "scripts/wasm-manifest.mjs");

/** @type {string[]} */
const temps = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/** @param {string} name @param {{ dev?: boolean, factory?: boolean, lock?: boolean }} [flags] */
function row(name, flags = {}) {
  return {
    name,
    dev: flags.dev ?? true,
    factory: flags.factory ?? true,
    lock: flags.lock ?? true,
  };
}

/** @param {string[]} keys @returns {Record<string, { path: string }>} */
function sizeRows(keys) {
  return Object.fromEntries(keys.map((key) => [key, { path: `out/${key}.wasm` }]));
}

/**
 * A temp tree: wasm-size.json plus one empty lock file per name of `locks`.
 * @param {{ builds?: unknown[], variants?: string[], reportOnly?: string[], locks?: string[] }} spec
 */
function tree(spec) {
  const dir = mkdtempSync(join(tmpdir(), "wasm-manifest-"));
  temps.push(dir);
  /** @type {Record<string, unknown>} */
  const manifest = {
    variants: sizeRows(spec.variants ?? []),
    reportOnly: sizeRows(spec.reportOnly ?? []),
  };
  if (spec.builds) manifest.builds = spec.builds;
  writeFileSync(join(dir, "wasm-size.json"), `${JSON.stringify(manifest)}\n`);
  mkdirSync(join(dir, "scripts/wasm-interface"), { recursive: true });
  for (const name of spec.locks ?? []) {
    writeFileSync(join(dir, `scripts/wasm-interface/${name}.lock.json`), "{}\n");
  }
  return dir;
}

/** The tree of a complete `light` row: lock, factory and dev. */
function lightTree() {
  return tree({
    builds: [row("light")],
    variants: ["light", "light-factory"],
    reportOnly: ["light-dev"],
    locks: ["light"],
  });
}

/** @param {string} dir */
function run(dir) {
  return spawnSync(process.execPath, [scriptPath, "--root", dir], {
    cwd: dir,
    encoding: "utf8",
  });
}

/** @param {string} dir @param {string[]} lines */
function assertFindings(dir, lines) {
  const result = run(dir);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, lines.map((line) => `${line}\n`).join(""));
}

test("a complete tree exits 0 with empty stderr", () => {
  const result = run(lightTree());
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
});

test("empty builds and no size row exits 0", () => {
  const result = run(tree({ builds: [] }));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
});

test("a row with no size row is reported", () => {
  const dir = tree({
    builds: [row("light", { dev: false, factory: false, lock: false })],
  });
  assertFindings(dir, ["[wasm-manifest] light: missing size-row, edit wasm-size.json"]);
});

test("a dev row with no dev size row is reported", () => {
  const dir = tree({
    builds: [row("light", { factory: false, lock: false })],
    variants: ["light"],
  });
  assertFindings(dir, ["[wasm-manifest] light-dev: missing size-row, edit wasm-size.json"]);
});

test("a factory row with no factory size row is reported", () => {
  const dir = tree({
    builds: [row("light", { dev: false, lock: false })],
    variants: ["light"],
  });
  assertFindings(dir, ["[wasm-manifest] light: missing factory-size-row, edit wasm-size.json"]);
});

test("a lock row with no lock file is reported, a lock false row is not", () => {
  const sizes = { variants: ["light", "light-factory", "extra", "extra-factory"] };
  const builds = [row("light", { dev: false }), row("extra", { dev: false, lock: false })];
  assertFindings(tree({ builds, ...sizes }), [
    "[wasm-manifest] light: missing lock-file, edit scripts/wasm-interface/light.lock.json",
  ]);
  assert.equal(run(tree({ builds, ...sizes, locks: ["light"] })).status, 0);
});

test("a size row of `variants`/`reportOnly` with no manifest row is reported", () => {
  const dir = tree({
    builds: [row("light", { dev: false, factory: false, lock: false })],
    variants: ["light", "orphan-factory", "orphan"],
    reportOnly: ["light-dev", "stray"],
  });
  assertFindings(dir, [
    "[wasm-manifest] orphan-factory: missing manifest-row, edit wasm-size.json",
    "[wasm-manifest] orphan: missing manifest-row, edit wasm-size.json",
    "[wasm-manifest] light-dev: missing manifest-row, edit wasm-size.json",
    "[wasm-manifest] stray: missing manifest-row, edit wasm-size.json",
  ]);
});

test("two findings are both listed in order", () => {
  const dir = tree({
    builds: [row("light", { dev: false, factory: false, lock: false })],
    variants: ["orphan"],
  });
  assertFindings(dir, [
    "[wasm-manifest] light: missing size-row, edit wasm-size.json",
    "[wasm-manifest] orphan: missing manifest-row, edit wasm-size.json",
  ]);
});

test("a manifest with no builds key exits 1 naming builds", () => {
  const result = run(tree({}));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /builds/);
});

test("the real repository exits 0", () => {
  const result = spawnSync(process.execPath, [scriptPath, "--root", repoRoot], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
});
