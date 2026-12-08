import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanPublicApiFixtures } from "./public-api-fixtures.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {string} dir
 * @param {string} root
 * @param {string[]} found
 */
function collectFixtures(dir, root, found) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectFixtures(full, root, found);
    else if (entry.isFile() && entry.name.endsWith(".fixture.ts")) {
      found.push(relative(root, full).split(sep).join("/"));
    }
  }
}

test("real checkout holds no public-api fixture", () => {
  const empty = mkdtempSync(join(tmpdir(), "public-api-fixtures-empty-"));
  const one = mkdtempSync(join(tmpdir(), "public-api-fixtures-one-"));
  const nested = mkdtempSync(join(tmpdir(), "public-api-fixtures-nested-"));
  try {
    assert.deepEqual(scanPublicApiFixtures(empty), []);

    const oneFile = join(one, "demo", "src", "public-api.fixture.ts");
    mkdirSync(dirname(oneFile), { recursive: true });
    writeFileSync(oneFile, "");
    assert.deepEqual(scanPublicApiFixtures(one), ["demo/src/public-api.fixture.ts"]);

    const nestedFile = join(nested, "demo", "src", "inner", "public-api.fixture.ts");
    mkdirSync(dirname(nestedFile), { recursive: true });
    writeFileSync(nestedFile, "");
    assert.deepEqual(scanPublicApiFixtures(nested), ["demo/src/inner/public-api.fixture.ts"]);

    assert.deepEqual(scanPublicApiFixtures(join(repoRoot, "packages")), []);
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(one, { recursive: true, force: true });
    rmSync(nested, { recursive: true, force: true });
  }
});

test("no package src holds a fixture file", () => {
  const temp = mkdtempSync(join(tmpdir(), "public-api-fixtures-any-"));
  try {
    writeFileSync(join(temp, "x.fixture.ts"), "");
    /** @type {string[]} */
    const sample = [];
    collectFixtures(temp, temp, sample);
    assert.deepEqual(sample, ["x.fixture.ts"]);

    /** @type {string[]} */
    const fixtures = [];
    const packagesDir = join(repoRoot, "packages");
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      collectFixtures(
        join(packagesDir, entry.name, "src"),
        join(packagesDir, entry.name, "src"),
        fixtures,
      );
    }
    assert.deepEqual(fixtures, []);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("no build config excludes fixture files", () => {
  const packagesDir = join(repoRoot, "packages");
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const vitePath = join(packagesDir, entry.name, "vite.config.ts");
    let vite;
    try {
      vite = readFileSync(vitePath, "utf8");
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        continue;
      }
      throw error;
    }
    assert.equal(vite.includes("src/**/*.fixture.ts"), false, entry.name);
  }
  const physics3d = readFileSync(join(packagesDir, "physics3d", "vite.config.ts"), "utf8");
  assert.equal(physics3d.includes('"wasm"'), true);
  assert.equal(physics3d.includes("src/entity-id.negative.ts"), true);
  const physics2d = readFileSync(join(packagesDir, "physics2d", "vite.config.ts"), "utf8");
  assert.equal(physics2d.includes("src/entity-id.negative.ts"), true);
  const math = readFileSync(join(packagesDir, "math", "vite.config.ts"), "utf8");
  assert.equal(math.includes("src/gwen-dev.d.ts"), true);
});
