import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Part of #1150, test side. Test and bench rows leave architecture/baseline.json because
// the tests and fixtures move to the unit that may import what they use.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));
const norm = (text) => text.replace(/\s+/g, " ").toLowerCase();

const PC = "packages/plugin-conformance/tests/packages";
const PUBLIC_API = [
  "app",
  "camera-core",
  "core",
  "kit",
  "math",
  "physics-core",
  "physics2d",
  "physics3d-fracture",
  "physics3d",
  "renderer-core",
  "schema",
  "vite",
];
const FRAMEWORK = [
  "app",
  "camera-core",
  "physics-core",
  "physics2d",
  "physics3d",
  "renderer-core",
  "vite",
];
const SURFACE = ["camera-core", "kit", "physics-core", "physics2d", "physics3d", "renderer-core"];
const CONFORMANCE = [
  ...PUBLIC_API.map((p) => ["public-api", p, "checkSnapshot"]),
  ...FRAMEWORK.map((p) => ["framework-conformance", p, "checkPluginPackage"]),
  ...SURFACE.map((p) => ["composable-surface", p, "runComposableSurfaceSuite"]),
];

const base = readJson("scripts/ci-test-deps-base.json");
const key = (row) => `${row.rule}|${row.file}|${row.from}|${row.to}`;

/** The 92 rows this line removes: (a) conformance edges, (b) layer-inline fixtures, (c) A5 files. */
function removedRows() {
  const conformance = (row) =>
    row.to === "@gwenjs/plugin-conformance" &&
    /^packages\/(?!docs-check\/)[^/]+\/tests\/(public-api|framework-conformance|composable-surface)\.test\.ts$/.test(
      row.file,
    );
  const fixture = (row) =>
    row.file.startsWith("packages/physics-core/tests/fixtures/layer-inline/");
  const moved = (row) =>
    [
      "packages/core/tests/api-surface-mutable-stores.test.ts",
      "packages/core/tests/errors/error-messages.test.ts",
      "packages/core/tests/support/plugin-registry.ts",
      "packages/camera-core/tests/module-globals.test.ts",
      "packages/physics2d/bench/timing-gate.test.ts",
      "packages/physics3d/bench/timing-gate.test.ts",
    ].includes(row.file);
  return base.entries.filter((row) => conformance(row) || fixture(row) || moved(row));
}

test("baseline loses exactly the moved rows", () => {
  const removed = removedRows();
  assert.equal(
    removed.reduce((sum, row) => sum + row.count, 0),
    92,
    "92 edges and relative imports",
  );
  const head = readJson("architecture/baseline.json").entries;
  const stillThere = removed.filter((row) => head.some((item) => key(item) === key(row)));
  assert.deepEqual(stillThere.map(key), [], "rows that must leave architecture/baseline.json");
  const before = new Map(base.entries.map((row) => [key(row), row.count]));
  const added = head.filter((row) => !(before.has(key(row)) && row.count <= before.get(key(row))));
  assert.deepEqual(added.map(key), [], "rows added or counted higher than the pinned base");
});

function filesUnder(dir) {
  const found = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...filesUnder(rel));
    else found.push(rel);
  }
  return found;
}

test("no package src or tests path is named layer-inline", () => {
  assert.equal(
    existsSync(join(root, "packages/physics-core/tests/fixtures")),
    false,
    "physics-core keeps no fixture dir",
  );
  const files = readdirSync(join(root, "packages"))
    .flatMap((pkg) => [`packages/${pkg}/src`, `packages/${pkg}/tests`])
    .filter((dir) => existsSync(join(root, dir)))
    .flatMap(filesUnder);
  for (const rel of ["packages/physics-core/src/index.ts", "packages/schema/tests"]) {
    assert.equal(
      files.some((file) => file.startsWith(rel)),
      true,
      `the walk reads ${rel}`,
    );
  }
  const named = files.filter((file) =>
    file.split("/").some((part) => part.startsWith("layer-inline")),
  );
  assert.deepEqual(named, [], "files named layer-inline");
});

test("physics3d holds no layer-inline fixture, leak test or temp helper", () => {
  for (const rel of [
    "packages/physics3d/tests/fixtures/layer-inline",
    "packages/physics3d/tests/layer-inline-leak.test.ts",
    "packages/physics3d/tests/src/layer-inline-temp.ts",
  ]) {
    assert.equal(existsSync(join(root, rel)), false, `${rel} is gone`);
  }
});

test("physics2d holds no layer-inline output test, leak test or temp helper", () => {
  for (const rel of [
    "packages/physics2d/tests/layer-inline-output.test.ts",
    "packages/physics2d/tests/layer-inline-leak.test.ts",
    "packages/physics2d/tests/src/layer-inline-temp.ts",
  ]) {
    assert.equal(existsSync(join(root, rel)), false, `${rel} is gone`);
  }
});

test("conformance files sit in plugin-conformance", () => {
  assert.equal(CONFORMANCE.length, 25);
  for (const [kind, pkg, api] of CONFORMANCE) {
    const to = `${PC}/${pkg}/${kind}.test.ts`;
    assert.equal(existsSync(join(root, to)), true, `${to} exists`);
    assert.equal(read(to).includes(api), true, `${to} calls ${api}`);
    const from = `packages/${pkg}/tests/${kind}.test.ts`;
    if (existsSync(join(root, from))) {
      assert.equal(
        read(from).includes("@gwenjs/plugin-conformance"),
        false,
        `${from} no longer imports plugin-conformance`,
      );
    }
  }
  assert.equal(read(`${PC}/kit/composable-surface.test.ts`).includes("@gwenjs/kit/plugin"), true);
  for (const pkg of FRAMEWORK) {
    assert.equal(
      read(`${PC}/${pkg}/framework-conformance.test.ts`).includes('toEqual(["peers"])'),
      true,
      `${pkg} keeps its checks assertion`,
    );
  }
  // core, physics2d, physics3d and physics-core keep their other tests where they were.
  for (const rel of [
    "packages/core/tests/public-api.test.ts",
    "packages/physics2d/tests/public-api.test.ts",
    "packages/physics3d/tests/public-api.test.ts",
    "packages/physics-core/tests/composable-surface.test.ts",
  ]) {
    assert.equal(existsSync(join(root, rel)), true, `${rel} stays`);
  }
});

test("map allow pairs are the decided ones, no scope", () => {
  const map = readJson("architecture/map.json");
  for (const rule of map.rules) assert.equal("scope" in rule, false, `${rule.id} has no scope`);
  const allowOf = (rules) =>
    Object.fromEntries(rules.map((r) => [r.id, r.allow]).filter(([, a]) => a));
  const expected = { ...base.allow };
  expected["edge:@gwenjs/plugin-conformance"] = [
    ...base.allow["edge:@gwenjs/plugin-conformance"],
    "@gwenjs/physics-core",
    "@gwenjs/physics2d",
    "@gwenjs/physics3d",
  ].sort();
  // test-deps-2 adds integration +app +kit +math +vite +physics3d-fracture, plugin-conformance +docs-check, docs-check +vite.
  expected["edge:@gwenjs/integration"] = [
    ...base.allow["edge:@gwenjs/integration"],
    "@gwenjs/app",
    "@gwenjs/kit",
    "@gwenjs/math",
    "@gwenjs/physics3d-fracture",
    "@gwenjs/vite",
  ].sort();
  expected["edge:@gwenjs/plugin-conformance"] = [
    ...expected["edge:@gwenjs/plugin-conformance"],
    "@gwenjs/docs-check",
    "@gwenjs/vite",
  ].sort();
  expected["edge:@gwenjs/docs-check"] = [
    ...base.allow["edge:@gwenjs/docs-check"],
    "@gwenjs/vite",
  ].sort();
  // #2179: physics2d and physics3d import no renderer core and no camera core.
  for (const id of ["edge:@gwenjs/physics2d", "edge:@gwenjs/physics3d"]) {
    expected[id] = base.allow[id].filter(
      (unit) => unit !== "@gwenjs/camera-core" && unit !== "@gwenjs/renderer-core",
    );
  }
  const head = allowOf(map.rules.filter((r) => r.id.startsWith("edge:")));
  head["edge:@gwenjs/integration"] = [...head["edge:@gwenjs/integration"]].sort();
  head["edge:@gwenjs/docs-check"] = [...head["edge:@gwenjs/docs-check"]].sort();
  head["edge:@gwenjs/plugin-conformance"] = [...head["edge:@gwenjs/plugin-conformance"]].sort();
  assert.deepEqual(head, expected);
  // The generated page, the app project references and the dead excludes follow the map.
  const line = read("internals-docs/structure.md")
    .split("\n")
    .find((row) => row.startsWith("- `@gwenjs/plugin-conformance`"));
  assert.equal(line?.includes("`@gwenjs/physics3d`"), true, "structure.md lists the new allow");
  const refs = readJson("packages/app/tsconfig.json").references.map((ref) => ref.path);
  assert.equal(refs.includes("../camera-core"), true, "app references camera-core");
  const moved = ["composable-surface", "framework-conformance", "public-api"];
  for (const pkg of ["kit", "renderer-core"]) {
    const excluded = readJson(`packages/${pkg}/tsconfig.test.json`).exclude ?? [];
    const dead = moved
      .map((name) => `tests/${name}.test.ts`)
      .filter((rel) => excluded.includes(rel) && !existsSync(join(root, "packages", pkg, rel)));
    assert.deepEqual(dead, [], `${pkg} tsconfig.test.json drops the moved files`);
  }
  const manifest = readJson("packages/plugin-conformance/package.json");
  for (const name of ["@gwenjs/physics-core", "@gwenjs/physics2d", "@gwenjs/physics3d"]) {
    assert.equal(manifest.devDependencies[name], "workspace:^", `${name} is a devDependency`);
  }
  for (const pkg of PUBLIC_API) {
    const dev = readJson(`packages/${pkg}/package.json`).devDependencies ?? {};
    assert.equal("@gwenjs/plugin-conformance" in dev, false, `${pkg} drops plugin-conformance`);
  }
});

test("core cross-package tests sit in vite and app", () => {
  for (const [gone, here] of [
    [
      "packages/core/tests/api-surface-mutable-stores.test.ts",
      "packages/vite/tests/core-api-surface-mutable-stores.test.ts",
    ],
    [
      "packages/core/tests/errors/error-messages.test.ts",
      "packages/vite/tests/core-error-messages.test.ts",
    ],
    [
      "packages/camera-core/tests/module-globals.test.ts",
      "packages/app/tests/camera-core-module-globals.test.ts",
    ],
  ]) {
    assert.equal(existsSync(join(root, gone)), false, `${gone} is gone`);
    assert.equal(existsSync(join(root, here)), true, `${here} exists`);
  }
  const globals = read("packages/app/tests/camera-core-module-globals.test.ts");
  assert.equal(globals.includes('"../src/config"'), true, "globals reads ../src/config");
  assert.equal(globals.includes("../../app/src"), false);
  const registry = read("packages/core/tests/support/plugin-registry.ts");
  assert.equal(registry.includes("@gwenjs/camera-core"), false, "registry imports no camera-core");
  assert.equal(/"camera-core":\s*\{\}/.test(registry), true, "registry declares camera-core");
  for (const pkg of ["physics2d", "physics3d"]) {
    const gate = read(`packages/${pkg}/bench/timing-gate.test.ts`);
    assert.equal(
      gate.includes('from "@gwenjs/core/testing"'),
      true,
      `${pkg} gate uses core/testing`,
    );
    assert.equal(
      gate.includes("integration-wasm/harness"),
      false,
      `${pkg} gate has no relative core import`,
    );
  }
});

test("moved tests keep their names", () => {
  const moved = readJson("scripts/ci-test-deps-moved.json");
  assert.equal(moved.length, 28);
  for (const { from, to, names } of moved) {
    assert.equal(typeof from, "string");
    assert.equal(names.length > 0, true, `${to} lists names`);
    assert.equal(existsSync(join(root, to)), true, `${to} exists`);
    const text = read(to);
    for (const name of names) assert.equal(text.includes(name), true, `${to} holds "${name}"`);
  }
});

test("ADR 0008 states the test placement rule", () => {
  const adr = norm(read("internals-docs/adr/0008-package-layering.md"));
  assert.equal(
    adr.includes("a cross-package test lives in the unit allowed to import every package it tests"),
    true,
  );
  assert.equal(adr.includes("a fixture names only the unit that reads it"), true);
});
