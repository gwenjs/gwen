import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Part of #1150, second step. The edge and relative rows `test-deps` kept leave
// architecture/baseline.json because the tests move to a unit allowed to import what they use.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "ca95bc653";
const read = (rel) => readFileSync(join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));
const has = (rel) => existsSync(join(root, rel));

function gitEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith("GIT_")) delete env[name];
  return env;
}

/** A file or a directory listing of the base commit. */
function onBase(rel) {
  return execFileSync("git", ["show", `${BASE}:${rel}`], {
    cwd: root,
    env: gitEnv(),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function baseFiles(dir) {
  return execFileSync("git", ["ls-tree", "-r", "--name-only", BASE, dir], {
    cwd: root,
    env: gitEnv(),
    encoding: "utf8",
  })
    .split("\n")
    .filter((line) => line !== "");
}

const baseBaseline = () => JSON.parse(onBase("architecture/baseline.json"));
const baseMap = () => JSON.parse(onBase("architecture/map.json"));
const key = (row) => `${row.rule}|${row.file}|${row.from}|${row.to}`;

const MOVED_FILES = [
  "packages/core/tests/types/hook-names.test-d.ts",
  "packages/core/tests/types/plugin-requires.test-d.ts",
  "packages/docs-check/tests/docs-conformance.test.ts",
  "packages/docs-check/tests/docs-source-transforms.test.ts",
  "packages/physics2d/bench/frame-loop.bench.ts",
  "packages/physics2d/tests/module.test.ts",
  "packages/physics3d/tests/module-export.test.ts",
  "packages/physics3d/tests/types-compat/compat.test-d.ts",
  "packages/schema/tests/math-error-parity.test.ts",
  "packages/vite/tests/transform-pipeline/kit-transform.test.ts",
  "packages/vite/tests/typed-names.test.ts",
];

/** The 36 rows (30 edge, 6 relative) this line removes from the base baseline. */
function movedRows(entries) {
  return entries.filter(
    (row) =>
      MOVED_FILES.includes(row.file) || row.file.startsWith("packages/vite/tests/fixtures/"),
  );
}

const titlesOf = (text) =>
  [...text.matchAll(/\b(?:it|test)\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);

function specifiers(text) {
  const units = new Set();
  for (const m of text.matchAll(/["'`](@gwenjs\/[a-z0-9-]+)(?:\/[^"'`]*)?["'`]/g)) units.add(m[1]);
  return units;
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(rel));
    else out.push(rel);
  }
  return out;
}

test("baseline keeps 86 rows, no moved file", () => {
  const base = baseBaseline().entries;
  const moved = movedRows(base);
  assert.equal(base.length, 122, "the base holds 122 rows");
  assert.equal(moved.length, 36, "36 rows move");
  assert.equal(moved.filter((row) => row.rule.startsWith("edge:")).length, 30);
  assert.equal(moved.filter((row) => row.rule === "relative-import").length, 6);
  const head = readJson("architecture/baseline.json").entries;
  assert.equal(head.length, 86);
  const gone = new Set(moved.map(key));
  assert.deepEqual(head.map(key).filter((k) => gone.has(k)), [], "moved rows left in the baseline");
  const kept = base.filter((row) => !gone.has(key(row)));
  assert.deepEqual(head, kept, "the other 86 rows are untouched");
  assert.deepEqual(
    head.filter((row) => row.rule.startsWith("edge:")),
    [],
    "no edge row",
  );
  for (const row of head.filter((item) => item.rule === "relative-import")) {
    assert.match(row.file, /^packages\/physics3d\/tests\//, "relative rows are physics3d tests");
  }
});

test("arch-check passes without the 36 rows", () => {
  const base = baseBaseline();
  const gone = new Set(movedRows(base.entries).map(key));
  const dir = mkdtempSync(join(tmpdir(), "ci-test-deps-2-"));
  try {
    const file = join(dir, "baseline.json");
    writeFileSync(file, JSON.stringify({ ...base, entries: base.entries.filter((r) => !gone.has(key(r))) }));
    const run = spawnSync(
      process.execPath,
      ["scripts/arch-check.mjs", "--map", "architecture/map.json", "--baseline", file, "--root", "."],
      { cwd: root, env: gitEnv(), encoding: "utf8" },
    );
    const output = `${run.stdout}${run.stderr}`;
    assert.equal(run.status, 0, output);
    for (const row of movedRows(base.entries)) {
      assert.equal(output.includes(row.file), false, `${row.file} is named in the output`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("moved files sit at their destination", () => {
  const integration = "packages/integration/tests";
  // Fixtures move with their files.
  for (const name of ["variant-guard", "app-physics2d", "app-physics2d-uses-3d", "app-physics3d", "typed-names"]) {
    const files = baseFiles(`packages/vite/tests/fixtures/${name}`);
    assert.ok(files.length > 0, name);
    for (const file of files) {
      assert.equal(has(file), false, `${file} is gone from vite`);
      const to = file.replace("packages/vite/tests/fixtures/", `${integration}/fixtures/`);
      assert.equal(has(to), true, `${to} exists`);
    }
  }
  const whole = [
    ["packages/vite/tests/typed-names.test.ts", `${integration}/typed-names.test.ts`],
    ["packages/physics3d/tests/module-export.test.ts", `${integration}/physics3d-module-export.test.ts`],
    ["packages/physics3d/tests/types-compat/compat.test-d.ts", `${integration}/types/compat.test-d.ts`],
    ["packages/schema/tests/math-error-parity.test.ts", `${integration}/math-error-parity.test.ts`],
    ["packages/docs-check/tests/docs-conformance.test.ts", "packages/plugin-conformance/tests/docs-conformance.test.ts"],
  ];
  for (const [from, to] of whole) {
    assert.equal(has(from), false, `${from} is gone`);
    assert.equal(has(to), true, `${to} exists`);
    const text = read(to);
    for (const title of titlesOf(onBase(from))) assert.ok(text.includes(title), `${to}: it "${title}"`);
  }
  // physics2d: one `it` needs the plugin's own config and stays in physics2d.
  const stays = "module defaults are the plugin defaults";
  assert.equal(has("packages/physics2d/tests/module.test.ts"), false);
  const moved = read(`${integration}/physics2d-module.test.ts`);
  const kept = read("packages/physics2d/tests/module-defaults.test.ts");
  for (const title of titlesOf(onBase("packages/physics2d/tests/module.test.ts"))) {
    const where = title === stays ? kept : moved;
    assert.ok(where.includes(title), `physics2d module: it "${title}"`);
  }
  assert.equal(moved.includes(stays), false);
  // kit-transform: the two documented-example cases leave vite for docs-check.
  const docs = read("packages/docs-check/tests/kit-transform-docs.test.ts");
  const vite = read("packages/vite/tests/transform-pipeline/kit-transform.test.ts");
  const fence = [
    "the documented example inlines aliased, namespaced and barrel imports and keeps shadowed and dynamic calls",
    "a test server leaves a fixture package from node_modules out of the dependency optimizer",
  ];
  for (const title of fence) {
    assert.ok(docs.includes(title), `docs-check: ${title}`);
    assert.equal(vite.includes(title), false, `vite: ${title}`);
  }
  assert.equal(/docs-check/.test(vite), false, "vite no longer reaches docs-check");
  assert.match(docs, /from "@gwenjs\/vite"/);
  // docs-source-transforms stays and takes ViteErrorCodes from the package.
  const source = read("packages/docs-check/tests/docs-source-transforms.test.ts");
  assert.match(source, /ViteErrorCodes[^;]*from "@gwenjs\/vite"/);
  assert.equal(source.includes("../../vite/"), false);
  // Camera blocks leave core and run in camera-core.
  const camera = "packages/camera-core/tests/types";
  const hooks = read(`${camera}/hook-names.test-d.ts`);
  assert.ok(hooks.includes('useHook("camera:activate"'));
  assert.match(hooks, /from "#gwen\/core"/);
  const requires = read(`${camera}/plugin-requires.test-d.ts`);
  assert.ok(requires.includes("gwen:tween, gwen:scene and camera-core are plugin names"));
  for (const file of ["hook-names", "plugin-requires"]) {
    const core = read(`packages/core/tests/types/${file}.test-d.ts`);
    assert.equal(core.includes("@gwenjs/camera-core"), false, `core ${file}`);
    assert.equal(core.includes("camera:activate"), false, `core ${file}`);
  }
  for (const file of ["module.test.ts", "module-export.test.ts"]) {
    assert.equal(has(`packages/physics${file === "module.test.ts" ? "2d" : "3d"}/tests/${file}`), false);
  }
});

test("integration has test, config, shard", () => {
  const manifest = readJson("packages/integration/package.json");
  assert.equal(typeof manifest.scripts.test, "string");
  assert.match(manifest.scripts.test, /vitest run/);
  assert.equal(has("packages/integration/vitest.config.ts"), true);
  const run = spawnSync(process.execPath, ["scripts/ts-test-shards.mjs", "--all", "--count", "5"], {
    cwd: root,
    env: gitEnv(),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const projects = JSON.parse(run.stdout).include.flatMap((entry) => entry.projects);
  assert.ok(projects.includes("@gwenjs/integration"), "the shard plan selects integration");
});

test("the map adds the allow pairs", () => {
  const allow = (map, id) => map.rules.find((rule) => rule.id === id)?.allow ?? [];
  const before = baseMap();
  const after = readJson("architecture/map.json");
  const added = {
    "edge:@gwenjs/integration": ["app", "kit", "math", "vite", "physics3d-fracture"],
    "edge:@gwenjs/plugin-conformance": ["docs-check"],
    "edge:@gwenjs/docs-check": ["vite"],
  };
  for (const [id, names] of Object.entries(added)) {
    const want = [...new Set([...allow(before, id), ...names.map((n) => `@gwenjs/${n}`)])].sort();
    assert.deepEqual([...allow(after, id)].sort(), want, id);
  }
  // Every other rule is untouched, except that the fixtures of integration may name core.
  const others = (map) => map.rules.filter((rule) => !(rule.id in added));
  const coreRule = (map) => map.rules.find((rule) => rule.id === "core-dependency");
  assert.deepEqual(coreRule(after).fixtures, [
    "packages/integration/tests/fixtures",
    ...coreRule(before).fixtures,
  ]);
  const withoutFixtures = (map) =>
    others(map).map((rule) => (rule.id === "core-dependency" ? { ...rule, fixtures: [] } : rule));
  assert.deepEqual(withoutFixtures(after), withoutFixtures(before));
  // The moved files name these units: the allow list covers them, core only in fixtures.
  const integration = "packages/integration/tests";
  const pairs = [
    [[`${integration}/typed-names.test.ts`], ["app", "kit", "physics2d", "schema", "vite"], true],
    [[`${integration}/math-error-parity.test.ts`], ["math", "schema"], true],
    [
      walk(`${integration}/fixtures`).filter((f) => f.endsWith(".ts") && !f.includes("/typed-names/")),
      ["physics2d", "physics3d", "physics3d-fracture"],
      false,
    ],
  ];
  for (const [files, want, exact] of pairs) {
    const seen = new Set();
    for (const file of files) for (const unit of specifiers(read(file))) seen.add(unit);
    const got = [...seen].map((unit) => unit.slice("@gwenjs/".length)).sort();
    if (exact) assert.deepEqual(got, [...want].sort(), files[0]);
    else for (const unit of want) assert.ok(got.includes(unit), `${unit} is named by the fixtures`);
    for (const unit of got) {
      if (unit === "core" && !exact) continue;
      assert.ok(allow(after, "edge:@gwenjs/integration").includes(`@gwenjs/${unit}`), unit);
    }
  }
  assert.ok(allow(after, "edge:@gwenjs/docs-check").includes("@gwenjs/vite"));
  assert.match(read("internals-docs/structure.md"), /`@gwenjs\/docs-check` `packages\/docs-check` tooling allows[^\n]*`@gwenjs\/vite`/);
});

test("the bench imports core only from testing", () => {
  const bench = read("packages/physics2d/bench/frame-loop.bench.ts");
  const from = [...bench.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    from.filter((spec) => /core/.test(spec)),
    ["@gwenjs/core/testing"],
    "the only core import is @gwenjs/core/testing",
  );
  assert.equal(from.some((spec) => /^\.\.\/\.\.\//.test(spec)), false, "no import of another package by path");
  const names = ["FRAME_LOOP_BOX_HALF", "FRAME_LOOP_MAX_ENTITIES", "measureFrameLoop", "FrameScene"];
  for (const name of names) assert.ok(bench.includes(name), name);
  const entry = read("packages/core/src/testing.ts");
  for (const name of names) assert.ok(entry.includes(name), `testing.ts exports ${name}`);
  assert.equal(has("packages/core/bench/frame-loop-scene.ts"), false, "the scene left core/bench");
  assert.equal(has("packages/core/src/testing/frame-loop-scene.ts"), true);
  const snap = readJson("packages/core/public-api.snap.json")["./testing"];
  for (const name of ["FRAME_LOOP_BOX_HALF", "FRAME_LOOP_MAX_ENTITIES", "measureFrameLoop"]) {
    assert.ok(snap.values.includes(name), `snapshot value ${name}`);
  }
  assert.ok(snap.types.includes("FrameScene"), "snapshot type FrameScene");
  const resolve = read("packages/app/src/resolve.ts");
  assert.match(resolve, /resolveLoadedConfig/);
});

test("integration app fixtures are workspace packages", () => {
  const workspace = read("pnpm-workspace.yaml");
  assert.match(workspace, /^\s*-\s*'packages\/integration\/tests\/fixtures\/app-\*'\s*$/m);
  assert.match(workspace, /^\s*-\s*'packages\/vite\/tests\/fixtures\/app-\*'\s*$/m);
  const lock = read("pnpm-lock.yaml");
  for (const name of ["app-physics2d", "app-physics2d-uses-3d", "app-physics3d"]) {
    assert.ok(
      lock.includes(`\n  packages/integration/tests/fixtures/${name}:\n`),
      `${name} is an importer of the lockfile`,
    );
  }
  for (const name of ["app-hmr", "app-light", "app-ssr"]) {
    assert.ok(
      lock.includes(`\n  packages/vite/tests/fixtures/${name}:\n`),
      `vite ${name} stays an importer`,
    );
  }
});
