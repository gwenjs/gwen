import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DependencyCheck, findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ID = "core-dependency";
const [CORE, APP, VITE] = ["core", "app", "vite"].map((name) => `@gwenjs/${name}`);
const [RC, PC, P2, P3, CONF, DOCS] = [
  "renderer-core",
  "physics-core",
  "physics2d",
  "physics3d",
  "plugin-conformance",
  "docs-check",
].map((name) => `@gwenjs/${name}`);
const UNITS = [APP, VITE, CORE, RC, PC, P2, P3, CONF, DOCS];
const FIX = "import types from @gwenjs/schema and functions from the #gwen/<x> entry";
const FIXTURES = "packages/plugin-conformance/tests/fixtures";
const INTERNAL = "@gwenjs/core/internal";
const TESTING = "@gwenjs/core/testing";
const SYSTEM = "@gwenjs/core/system";
const dirOf = (id) => `packages/${id.slice("@gwenjs/".length)}`;
const importing = (...specs) => `${specs.map((spec) => `import "${spec}";`).join("\n")}\n`;
// The import sits on line 3, so a wrong line is seen.
const at3 = (code) => `// header\n\n${code}\n`;
const rule = (patch) => ({
  id: ID,
  kind: ID,
  allow: [APP, VITE],
  testSources: { [RC]: ["src/testing"], [CONF]: ["src/runtime"], [DOCS]: ["src"] },
  fixtures: [FIXTURES],
  record: "0008",
  fix: FIX,
  ...patch,
});
const mapOf = (patch) => ({
  units: UNITS.map((id) => ({ id, kind: "package", path: dirOf(id), role: "plugin" })),
  rules: [
    ...UNITS.map((id) => ({
      id: `edge:${id}`,
      kind: "edge",
      from: id,
      allow: id === APP || id === VITE ? [CORE] : [],
      record: "0008",
      fix: "import only an allowed unit",
    })),
    ...[P2, RC].map((from) => ({
      id: `forbidden-specifier:${from}`,
      kind: "forbidden-specifier",
      from,
      specifier: INTERNAL,
      files: "all",
      record: "0008",
      fix: "keep the internal entry out",
    })),
    rule(patch),
  ],
});

// Runs fn on a git fixture: one package.json per unit, plus the given files.
function withRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "arch-core-"));
  try {
    const all = Object.fromEntries(
      UNITS.map((id) => [`${dirOf(id)}/package.json`, `${JSON.stringify({ name: id })}\n`]),
    );
    for (const [rel, text] of Object.entries({ ...all, ...files })) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["add", "-A"],
    ]) {
      const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
      assert.equal(result.status, 0, result.stderr);
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const rowsOf = (map, files) => withRepo(files, (dir) => findViolations(map, dir));
// "<rule> <specifier>" of every row of one file, sorted.
const verdicts = (rows, file) =>
  rows
    .filter((row) => row.file === file)
    .map((row) => `${row.rule} ${row.specifier}`)
    .sort();

function readText(rel) {
  assert.equal(existsSync(join(root, rel)), true, `${rel} is missing`);
  return readFileSync(join(root, rel), "utf8");
}
// The expected row of a core violation.
const row = (file, line, specifier, from) => ({
  rule: ID,
  file,
  line,
  specifier,
  from,
  to: CORE,
  allowed: [APP, VITE],
  fix: FIX,
});
const readJson = (rel) => JSON.parse(readText(rel));

test("flags a core import in renderer-core src in every form", () => {
  const forms = {
    "static.ts": `import { a } from "${SYSTEM}";`,
    "type.ts": `import type { A } from "${SYSTEM}";`,
    "dynamic.ts": `const m = import("${SYSTEM}");`,
    "reexport.ts": `export { a } from "${SYSTEM}";`,
    "declare.ts": `declare module "${SYSTEM}" {}`,
    "reference.ts": `/// <reference types="${SYSTEM}" />`,
  };
  const files = {};
  for (const [name, code] of Object.entries(forms)) files[`${dirOf(RC)}/src/${name}`] = at3(code);
  for (const id of [APP, VITE, CORE]) files[`${dirOf(id)}/src/a.ts`] = at3(importing(SYSTEM));
  const map = mapOf();
  withRepo(files, (dir) => {
    const found = findViolations(map, dir);
    assert.deepEqual(
      found,
      Object.keys(forms)
        .map((name) => row(`${dirOf(RC)}/src/${name}`, 3, SYSTEM, RC))
        .sort((a, b) => a.file.localeCompare(b.file)),
    );
    const run = DependencyCheck(map, { entries: [] }, dir);
    assert.equal(run.code, 1);
    const block = `${ID}\n${dirOf(RC)}/src/static.ts:3\n${SYSTEM}\n${CORE}\nallowed: ${APP}, ${VITE}\n${FIX}`;
    assert.ok(run.stdout.includes(block), run.stdout);
  });
});

test("flags core under dependencies and optionalDependencies only", () => {
  const dep = { [CORE]: "workspace:*" };
  const manifest = (name, fields) => `${JSON.stringify({ name, ...fields }, null, 2)}\n`;
  const all = manifest(PC, {
    dependencies: dep,
    optionalDependencies: dep,
    peerDependencies: dep,
    devDependencies: dep,
  });
  const lines = all.split("\n");
  const entryOf = (field) => lines.findIndex((text) => text === `  "${field}": {`) + 2;
  const file = `${dirOf(PC)}/package.json`;
  const map = mapOf();
  withRepo(
    {
      [file]: all,
      [`${dirOf(APP)}/package.json`]: manifest(APP, { dependencies: dep }),
      [`${dirOf(VITE)}/package.json`]: manifest(VITE, { optionalDependencies: dep }),
    },
    (dir) => {
      const expected = ["dependencies", "optionalDependencies"].map((field) =>
        row(file, entryOf(field), CORE, PC),
      );
      assert.deepEqual(findViolations(map, dir), expected);
      const run = DependencyCheck(map, { entries: [] }, dir);
      assert.ok(run.stdout.includes(`${ID}\n${file}:${entryOf("dependencies")}\n`), run.stdout);
    },
  );
});

test("a test import of core testing and node gets no verdict", () => {
  const rows = rowsOf(mapOf(), {
    [`${dirOf(P2)}/tests/a.test.ts`]: importing(TESTING, "@gwenjs/core/node"),
    [`${dirOf(P2)}/tests/support/wasm.ts`]: importing(TESTING),
    [`${dirOf(P2)}/tests/b.test.ts`]: importing(P3),
    [`${dirOf(P2)}/src/c.ts`]: importing(TESTING),
  });
  assert.deepEqual(verdicts(rows, `${dirOf(P2)}/tests/a.test.ts`), []);
  assert.deepEqual(verdicts(rows, `${dirOf(P2)}/tests/support/wasm.ts`), []);
  // A non-core forbidden import still fails, with its own rule only.
  assert.deepEqual(verdicts(rows, `${dirOf(P2)}/tests/b.test.ts`), [`edge:${P2} ${P3}`]);
  // The same testing entry from a source file fails.
  assert.deepEqual(verdicts(rows, `${dirOf(P2)}/src/c.ts`), [`${ID} ${TESTING}`]);
});

test("a test import of another core entry names the gwen entry", () => {
  const file = `${dirOf(P2)}/tests/a.test.ts`;
  const specs = [CORE, SYSTEM, "@gwenjs/core/testingx", `${TESTING}/deep`];
  const rows = rowsOf(mapOf(), { [file]: importing(...specs) });
  assert.deepEqual(
    rows.map((row) => [row.rule, row.line, row.specifier, row.from, row.to, row.fix]),
    specs.map((spec, index) => [ID, index + 1, spec, P2, CORE, FIX]),
  );
  assert.ok(rows[0].fix.includes("#gwen/<x>"), rows[0].fix);
});

test("core internal gives two rows and edge still judges other units", () => {
  const rows = rowsOf(mapOf(), {
    [`${dirOf(P2)}/tests/internal.test.ts`]: importing(INTERNAL),
    [`${dirOf(P2)}/src/internal.ts`]: importing(INTERNAL),
    [`${dirOf(P2)}/tests/other.test.ts`]: importing(P3),
  });
  for (const file of [`${dirOf(P2)}/tests/internal.test.ts`, `${dirOf(P2)}/src/internal.ts`]) {
    assert.deepEqual(verdicts(rows, file), [
      `${ID} ${INTERNAL}`,
      `forbidden-specifier:${P2} ${INTERNAL}`,
    ]);
  }
  assert.deepEqual(verdicts(rows, `${dirOf(P2)}/tests/other.test.ts`), [`edge:${P2} ${P3}`]);
});

test("src decides the side; test sources and fixtures pass", () => {
  const rc = `${dirOf(RC)}/src/testing`;
  const p2 = dirOf(P2);
  const fixture = `${FIXTURES}/runtime/a/src/index.ts`;
  // [file, imports, expected verdicts]
  const cases = [
    // A helper under tests/ is on the test side, the same file under src/ is not.
    [`${p2}/tests/helper.ts`, [TESTING], []],
    [`${p2}/src/helper.ts`, [TESTING], [`${ID} ${TESTING}`]],
    // A test source of its unit follows the test side: testing and node only.
    [`${rc}/ok.ts`, [TESTING, "@gwenjs/core/node"], []],
    [`${rc}/root.ts`, [CORE], [`${ID} ${CORE}`]],
    [`${rc}/system.ts`, [SYSTEM], [`${ID} ${SYSTEM}`]],
    // The internal entry stays two rows in a test source.
    [
      `${rc}/internal.ts`,
      [INTERNAL],
      [`${ID} ${INTERNAL}`, `forbidden-specifier:${RC} ${INTERNAL}`],
    ],
    [`${dirOf(CONF)}/src/runtime/open.ts`, [TESTING], []],
    [`${dirOf(CONF)}/src/other.ts`, [TESTING], [`${ID} ${TESTING}`]],
    [`${dirOf(DOCS)}/src/run.ts`, [TESTING], []],
    [`${dirOf(DOCS)}/src/snippets.ts`, [CORE], [`${ID} ${CORE}`]],
    // A fixture path allows every core specifier.
    [fixture, [CORE, SYSTEM, TESTING, INTERNAL], []],
  ];
  const rows = rowsOf(
    mapOf(),
    Object.fromEntries(cases.map(([file, specs]) => [file, importing(...specs)])),
  );
  for (const [file, , want] of cases) assert.deepEqual(verdicts(rows, file), want, file);
});

test("prefixes match whole path segments", () => {
  const rc = dirOf(RC);
  const rows = rowsOf(mapOf(), {
    [`${rc}/src/testing/a.ts`]: importing(TESTING),
    [`${rc}/src/testing/deep/b.ts`]: importing(TESTING),
    [`${rc}/src/testing-x.ts`]: importing(TESTING),
    [`${rc}/src/testing.ts`]: importing(TESTING),
    [`${rc}/src/other/testing/c.ts`]: importing(TESTING),
    [`${FIXTURES}/a.ts`]: importing(CORE),
    [`${FIXTURES}-x/a.ts`]: importing(CORE),
  });
  assert.deepEqual(rows.map((row) => row.file).sort(), [
    `${FIXTURES}-x/a.ts`,
    `${rc}/src/other/testing/c.ts`,
    `${rc}/src/testing-x.ts`,
    `${rc}/src/testing.ts`,
  ]);
});

test("the map check names bad core-dependency data", () => {
  const faults = (patch) =>
    withRepo({}, (dir) => DependencyCheck(mapOf(patch), { entries: [] }, dir));
  const clean = faults();
  assert.deepEqual([clean.code, clean.stdout], [0, "arch-check: ok\n"]);
  const bad = [
    [{ testSources: { [RC]: ["lib/x"] } }, `testSources lib/x of ${RC} is not under src/`],
    [{ testSources: { [RC]: ["src-x"] } }, `testSources src-x of ${RC} is not under src/`],
    [{ testSources: { "@gwenjs/ghost": ["src"] } }, "unknown unit @gwenjs/ghost"],
    [{ allow: [APP, "@gwenjs/phantom"] }, "unknown unit @gwenjs/phantom"],
    [{ fixtures: [FIXTURES, ""] }, "empty fixtures entry"],
  ];
  for (const [patch, line] of bad) {
    const run = faults(patch);
    assert.equal(run.code, 1, line);
    assert.ok(run.stdout.split("\n").includes(`${ID}: ${line}`), run.stdout);
  }
});

test("real map holds the rule and the baseline is empty for it", () => {
  const map = readJson("architecture/map.json");
  const baseline = readJson("architecture/baseline.json");
  const real = map.rules.filter((item) => item.id === ID);
  assert.equal(real.length, 1);
  assert.equal(real[0].kind, ID);
  assert.deepEqual([...real[0].allow].sort(), [APP, VITE]);
  assert.equal(real[0].record, "0008");
  assert.ok(real[0].fix.includes("@gwenjs/schema") && real[0].fix.includes("#gwen/<x>"));
  assert.deepEqual(real[0].testSources, {
    [DOCS]: ["src"],
    [CONF]: ["src/runtime"],
    [RC]: ["src/testing"],
  });
  assert.deepEqual(real[0].fixtures, ["packages/integration/tests/fixtures", FIXTURES]);
  // Eight edge lists no longer name core; the names rule skips core strings.
  for (const id of ["@gwenjs/camera-core", DOCS, "@gwenjs/integration", PC, P2, P3, CONF, RC]) {
    const edgeRule = map.rules.find((item) => item.id === `edge:${id}`);
    assert.equal(edgeRule.allow.includes(CORE), false, `${id} still allows core`);
  }
  assert.deepEqual(
    baseline.entries.filter(
      (entry) => entry.rule === ID || entry.file.endsWith("schema/tests/entity.test.ts"),
    ),
    [],
  );
  const run = DependencyCheck(map, baseline, root);
  assert.deepEqual([run.code, run.stdout], [0, "arch-check: ok\n"]);
});

test("the six internal rules no longer name a public core entry", () => {
  const six = readJson("architecture/map.json").rules.filter(
    (item) => item.kind === "forbidden-specifier" && item.specifier === INTERNAL,
  );
  assert.equal(six.length, 6);
  for (const item of six) {
    assert.doesNotMatch(item.fix, /public entry/, item.id);
    assert.ok(item.fix.includes("@gwenjs/schema") && item.fix.includes("#gwen/<x>"), item.fix);
  }
});

test("ADR 0008 states the core dependency rule", () => {
  const text = readText("internals-docs/adr/0008-package-layering.md");
  const layers = text.split("\n").find((line) => line.startsWith("Layers, low to high:")) ?? "";
  assert.notEqual(layers, "", "the layer sentence is missing");
  assert.doesNotMatch(layers, /(?<![-\w])core(?![-\w])/, layers);
  assert.match(text, /^Core is not an importable layer\.$/m);
  assert.match(text, /^Only `@gwenjs\/app` and `@gwenjs\/vite` import `@gwenjs\/core` or list/m);
  assert.match(text, /`@gwenjs\/schema`.*`#gwen\/<x>`/);
  assert.match(text, /^A test may import only `@gwenjs\/core\/testing` and `@gwenjs\/core\/node`/m);
});

test("schema entity test imports no core and core holds its assertions", () => {
  // The production map and the real checker on this repository.
  const map = readJson("architecture/map.json");
  assert.equal(map.rules.filter((item) => item.id === ID).length, 1);
  const rows = findViolations(map, root);
  assert.deepEqual(
    rows.filter((row) => row.rule === ID || row.file.endsWith("schema/tests/entity.test.ts")),
    [],
  );
  // The three moved tests sit in the core test, under their original names, and left the schema test.
  const titles = [
    "entityIndex rejects a number with CORE:INVALID_ENTITY_ID",
    "entityGeneration rejects a number with CORE:INVALID_ENTITY_ID",
    "core re-exports the same entity functions",
  ];
  const coreTest = readText("packages/core/tests/shared-values/types.test.ts");
  const schemaTest = readText("packages/schema/tests/entity.test.ts");
  for (const title of titles) {
    assert.ok(coreTest.includes(`it("${title}"`), `core test lacks: ${title}`);
    assert.equal(schemaTest.includes(`it("${title}"`), false, `schema test keeps: ${title}`);
  }
});
