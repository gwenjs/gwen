import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanPublicApiFixtures } from "./public-api-fixtures.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const four = ["physics3d", "renderer-core", "schema", "vite"];

const seven = [
  "app",
  "camera-core",
  "kit",
  "math",
  "physics-core",
  "physics2d",
  "physics3d-fracture",
];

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

test("scan lists exactly the four fixtures left", () => {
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

    const listed = scanPublicApiFixtures(join(repoRoot, "packages")).map(
      (path) => path.split("/")[0],
    );
    assert.deepEqual(listed.sort(), four);
  } finally {
    rmSync(empty, { recursive: true, force: true });
    rmSync(one, { recursive: true, force: true });
    rmSync(nested, { recursive: true, force: true });
  }
});

test("seven build configs drop the fixture exclude", () => {
  for (const name of seven) {
    const vite = readFileSync(join(repoRoot, "packages", name, "vite.config.ts"), "utf8");
    assert.equal(vite.includes("src/**/*.fixture.ts"), false, name);
  }
  const math = readFileSync(join(repoRoot, "packages", "math", "vite.config.ts"), "utf8");
  assert.equal(math.includes("src/gwen-dev.d.ts"), true);
  const physics2d = readFileSync(join(repoRoot, "packages", "physics2d", "vite.config.ts"), "utf8");
  assert.equal(physics2d.includes("src/entity-id.negative.ts"), true);
});

test("seven packages hold no fixture file", () => {
  for (const name of seven) {
    /** @type {string[]} */
    const fixtures = [];
    collectFixtures(
      join(repoRoot, "packages", name, "src"),
      join(repoRoot, "packages", name, "src"),
      fixtures,
    );
    assert.deepEqual(fixtures, [], name);
  }
});

test("core holds no fixture file and no dts exclusion", () => {
  /** @type {string[]} */
  const fixtures = [];
  collectFixtures(
    join(repoRoot, "packages", "core", "src"),
    join(repoRoot, "packages", "core", "src"),
    fixtures,
  );
  assert.deepEqual(fixtures, []);
  const vite = readFileSync(join(repoRoot, "packages", "core", "vite.config.ts"), "utf8");
  assert.equal(vite.includes("src/**/*.fixture.ts"), false);
});
