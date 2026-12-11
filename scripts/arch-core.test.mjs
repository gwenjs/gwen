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
const CORE = "@gwenjs/core";
const APP = "@gwenjs/app";
const VITE = "@gwenjs/vite";
const RC = "@gwenjs/renderer-core";
const PC = "@gwenjs/physics-core";
const P2 = "@gwenjs/physics2d";
const P3 = "@gwenjs/physics3d";
const CONF = "@gwenjs/plugin-conformance";
const DOCS = "@gwenjs/docs-check";
const UNITS = [APP, VITE, CORE, RC, PC, P2, P3, CONF, DOCS];
const FIX = "import types from @gwenjs/schema and functions from the #gwen/<x> entry";
const FIXTURES = "packages/plugin-conformance/tests/fixtures";
const TEST_SOURCES = {
  [RC]: ["src/testing"],
  [CONF]: ["src/runtime"],
  [DOCS]: ["src"],
};
const ADR = "internals-docs/adr/0008-package-layering.md";
const INTERNAL = "@gwenjs/core/internal";

function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: cleanEnv() });
  assert.equal(result.status, 0, result.stderr);
}

function dirOf(id) {
  return `packages/${id.slice("@gwenjs/".length)}`;
}

function unit(id) {
  return { id, kind: "package", path: dirOf(id), role: "plugin" };
}

function edge(id, allow) {
  return {
    id: `edge:${id}`,
    kind: "edge",
    from: id,
    allow,
    record: "0008",
    fix: "import only an allowed unit",
  };
}

function forbid(from) {
  return {
    id: `forbidden-specifier:${from}`,
    kind: "forbidden-specifier",
    from,
    specifier: INTERNAL,
    files: "all",
    record: "0008",
    fix: "keep the internal entry out",
  };
}

function rule(patch = {}) {
  return {
    id: ID,
    kind: "core-dependency",
    allow: [APP, VITE],
    testSources: TEST_SOURCES,
    fixtures: [FIXTURES],
    record: "0008",
    fix: FIX,
    ...patch,
  };
}

function mapOf(patch) {
  return {
    units: UNITS.map(unit),
    rules: [
      ...UNITS.map((id) => edge(id, id === APP || id === VITE ? [CORE] : [])),
      forbid(P2),
      forbid(RC),
      rule(patch),
    ],
  };
}

// Runs fn on a git fixture: one package.json per unit, plus the given files.
function withRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), "arch-core-"));
  try {
    const all = {};
    for (const id of UNITS) all[`${dirOf(id)}/package.json`] = `${JSON.stringify({ name: id })}\n`;
    Object.assign(all, files);
    for (const [rel, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-q", "-b", "main"]);
    git(dir, ["add", "-A"]);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The import sits on line 3, so a wrong line is seen.
function at3(code) {
  return `// header\n\n${code}\n`;
}

function importing(...specs) {
  return `${specs.map((spec) => `import "${spec}";`).join("\n")}\n`;
}

function coreRows(map, files) {
  return withRepo(files, (dir) => findViolations(map, dir).filter((row) => row.rule === ID));
}

function allRows(map, files) {
  return withRepo(files, (dir) => findViolations(map, dir));
}

function rowsOf(rows, file) {
  return rows.filter((row) => row.file === file);
}

function readText(rel) {
  const file = join(root, rel);
  assert.equal(existsSync(file), true, `${rel} is missing`);
  return readFileSync(file, "utf8");
}

function readJson(rel) {
  return JSON.parse(readText(rel));
}

test("flags a core import in renderer-core src in every form", () => {
  const spec = "@gwenjs/core/system";
  const forms = {
    "static.ts": `import { a } from "${spec}";`,
    "type.ts": `import type { A } from "${spec}";`,
    "dynamic.ts": `const m = import("${spec}");`,
    "reexport.ts": `export { a } from "${spec}";`,
    "declare.ts": `declare module "${spec}" {}`,
    "reference.ts": `/// <reference types="${spec}" />`,
  };
  const files = {};
  for (const [name, code] of Object.entries(forms)) files[`${dirOf(RC)}/src/${name}`] = at3(code);
  for (const id of [APP, VITE, CORE]) files[`${dirOf(id)}/src/a.ts`] = at3(`import "${spec}";`);
  const map = mapOf();
  withRepo(files, (dir) => {
    const found = findViolations(map, dir).filter((row) => row.rule === ID);
    assert.equal(found.length, Object.keys(forms).length, JSON.stringify(found));
    for (const name of Object.keys(forms)) {
      const file = `${dirOf(RC)}/src/${name}`;
      assert.deepEqual(rowsOf(found, file), [
        {
          rule: ID,
          file,
          line: 3,
          specifier: spec,
          from: RC,
          to: CORE,
          allowed: [APP, VITE],
          fix: FIX,
        },
      ]);
    }
    for (const id of [APP, VITE, CORE]) {
      assert.deepEqual(rowsOf(findViolations(map, dir), `${dirOf(id)}/src/a.ts`), [], id);
    }
    const run = DependencyCheck(map, { entries: [] }, dir);
    assert.equal(run.code, 1);
    assert.ok(
      run.stdout.includes(
        `${ID}\n${dirOf(RC)}/src/static.ts:3\n${spec}\n${CORE}\nallowed: ${APP}, ${VITE}\n${FIX}`,
      ),
      run.stdout,
    );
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
  const entryAfter = (field) => lines.findIndex((text) => text === `  "${field}": {`) + 2;
  const file = `${dirOf(PC)}/package.json`;
  const files = {
    [file]: all,
    [`${dirOf(P2)}/package.json`]: manifest(P2, { peerDependencies: dep, devDependencies: dep }),
    [`${dirOf(APP)}/package.json`]: manifest(APP, { dependencies: dep }),
    [`${dirOf(VITE)}/package.json`]: manifest(VITE, { optionalDependencies: dep }),
  };
  const map = mapOf();
  withRepo(files, (dir) => {
    const found = findViolations(map, dir).filter((row) => row.rule === ID);
    const expected = ["dependencies", "optionalDependencies"].map((field) => ({
      rule: ID,
      file,
      line: entryAfter(field),
      specifier: CORE,
      from: PC,
      to: CORE,
      allowed: [APP, VITE],
      fix: FIX,
    }));
    assert.deepEqual(found, expected);
    const run = DependencyCheck(map, { entries: [] }, dir);
    assert.equal(run.code, 1);
    assert.ok(run.stdout.includes(`${ID}\n${file}:${entryAfter("dependencies")}\n`), run.stdout);
  });
});

test("a test import of core testing and node gets no verdict", () => {
  const map = mapOf();
  const rows = allRows(map, {
    [`${dirOf(P2)}/tests/a.test.ts`]: importing("@gwenjs/core/testing", "@gwenjs/core/node"),
    [`${dirOf(P2)}/tests/support/wasm.ts`]: importing("@gwenjs/core/testing"),
    [`${dirOf(P2)}/tests/b.test.ts`]: importing(P3),
    [`${dirOf(P2)}/src/c.ts`]: importing("@gwenjs/core/testing"),
  });
  assert.deepEqual(rowsOf(rows, `${dirOf(P2)}/tests/a.test.ts`), []);
  assert.deepEqual(rowsOf(rows, `${dirOf(P2)}/tests/support/wasm.ts`), []);
  // A non-core forbidden import still fails, with its own rule only.
  assert.deepEqual(
    rowsOf(rows, `${dirOf(P2)}/tests/b.test.ts`).map((row) => [row.rule, row.to]),
    [[`edge:${P2}`, P3]],
  );
  // The same testing entry from a source file fails.
  assert.deepEqual(
    rowsOf(rows, `${dirOf(P2)}/src/c.ts`).map((row) => [row.rule, row.specifier]),
    [[ID, "@gwenjs/core/testing"]],
  );
});

test("a test import of another core entry names the gwen entry", () => {
  const file = `${dirOf(P2)}/tests/a.test.ts`;
  const specs = [CORE, "@gwenjs/core/system", "@gwenjs/core/testingx", "@gwenjs/core/testing/deep"];
  const rows = coreRows(mapOf(), { [file]: importing(...specs) });
  assert.deepEqual(
    rows.map((row) => [row.file, row.line, row.specifier]),
    specs.map((spec, index) => [file, index + 1, spec]),
  );
  for (const row of rows) {
    assert.equal(row.fix, FIX);
    assert.ok(row.fix.includes("#gwen/<x>"), row.fix);
    assert.equal(row.from, P2);
    assert.equal(row.to, CORE);
  }
});

test("core internal gives two rows and edge still judges other units", () => {
  const rows = allRows(mapOf(), {
    [`${dirOf(P2)}/tests/internal.test.ts`]: importing(INTERNAL),
    [`${dirOf(P2)}/src/internal.ts`]: importing(INTERNAL),
    [`${dirOf(P2)}/tests/other.test.ts`]: importing(P3),
  });
  for (const file of [`${dirOf(P2)}/tests/internal.test.ts`, `${dirOf(P2)}/src/internal.ts`]) {
    assert.deepEqual(
      rowsOf(rows, file)
        .map((row) => row.rule)
        .sort(),
      [ID, `forbidden-specifier:${P2}`],
      file,
    );
  }
  assert.deepEqual(
    rowsOf(rows, `${dirOf(P2)}/tests/other.test.ts`).map((row) => [row.rule, row.to]),
    [[`edge:${P2}`, P3]],
  );
});

test("src decides the side; test sources and fixtures pass", () => {
  const testing = "@gwenjs/core/testing";
  const fixture = `${FIXTURES}/runtime/a/src/index.ts`;
  const rows = allRows(mapOf(), {
    // A helper under tests/ is on the test side, the same file under src/ is not.
    [`${dirOf(P2)}/tests/helper.ts`]: importing(testing),
    [`${dirOf(P2)}/src/helper.ts`]: importing(testing),
    // A test source of its unit follows the test side: testing and node only.
    [`${dirOf(RC)}/src/testing/ok.ts`]: importing(testing, "@gwenjs/core/node"),
    [`${dirOf(RC)}/src/testing/root.ts`]: importing(CORE),
    [`${dirOf(RC)}/src/testing/system.ts`]: importing("@gwenjs/core/system"),
    [`${dirOf(RC)}/src/testing/internal.ts`]: importing(INTERNAL),
    [`${dirOf(CONF)}/src/runtime/open.ts`]: importing(testing),
    [`${dirOf(CONF)}/src/other.ts`]: importing(testing),
    [`${dirOf(DOCS)}/src/run.ts`]: importing(testing),
    [`${dirOf(DOCS)}/src/snippets.ts`]: importing(CORE),
    // A fixture path allows every core specifier.
    [fixture]: importing(CORE, "@gwenjs/core/system", testing, INTERNAL),
  });
  const verdicts = (file) =>
    rowsOf(rows, file)
      .map((row) => `${row.rule} ${row.specifier}`)
      .sort();
  assert.deepEqual(verdicts(`${dirOf(P2)}/tests/helper.ts`), []);
  assert.deepEqual(verdicts(`${dirOf(P2)}/src/helper.ts`), [`${ID} ${testing}`]);
  assert.deepEqual(verdicts(`${dirOf(RC)}/src/testing/ok.ts`), []);
  assert.deepEqual(verdicts(`${dirOf(RC)}/src/testing/root.ts`), [`${ID} ${CORE}`]);
  assert.deepEqual(verdicts(`${dirOf(RC)}/src/testing/system.ts`), [`${ID} @gwenjs/core/system`]);
  // The internal entry stays two rows in a test source: its forbidden rule and this one.
  assert.deepEqual(verdicts(`${dirOf(RC)}/src/testing/internal.ts`), [
    `${ID} ${INTERNAL}`,
    `forbidden-specifier:${RC} ${INTERNAL}`,
  ]);
  assert.deepEqual(verdicts(`${dirOf(CONF)}/src/runtime/open.ts`), []);
  assert.deepEqual(verdicts(`${dirOf(CONF)}/src/other.ts`), [`${ID} ${testing}`]);
  assert.deepEqual(verdicts(`${dirOf(DOCS)}/src/run.ts`), []);
  assert.deepEqual(verdicts(`${dirOf(DOCS)}/src/snippets.ts`), [`${ID} ${CORE}`]);
  assert.deepEqual(verdicts(fixture), []);
});

test("prefixes match whole path segments", () => {
  const testing = "@gwenjs/core/testing";
  const rows = coreRows(mapOf(), {
    [`${dirOf(RC)}/src/testing/a.ts`]: importing(testing),
    [`${dirOf(RC)}/src/testing/deep/b.ts`]: importing(testing),
    [`${dirOf(RC)}/src/testing-x.ts`]: importing(testing),
    [`${dirOf(RC)}/src/testing.ts`]: importing(testing),
    [`${dirOf(RC)}/src/other/testing/c.ts`]: importing(testing),
    [`${FIXTURES}/a.ts`]: importing(CORE),
    [`${FIXTURES}-x/a.ts`]: importing(CORE),
  });
  assert.deepEqual(rows.map((row) => row.file).sort(), [
    `${FIXTURES}-x/a.ts`,
    `${dirOf(RC)}/src/other/testing/c.ts`,
    `${dirOf(RC)}/src/testing-x.ts`,
    `${dirOf(RC)}/src/testing.ts`,
  ]);
});

test("the map check names bad core-dependency data", () => {
  const run = (patch) => withRepo({}, (dir) => DependencyCheck(mapOf(patch), { entries: [] }, dir));
  const clean = run({});
  assert.equal(clean.code, 0, clean.stdout);
  assert.equal(clean.stdout, "arch-check: ok\n");
  const outside = run({ testSources: { [RC]: ["lib/x"] } });
  assert.equal(outside.code, 1);
  assert.ok(
    outside.stdout.split("\n").includes(`${ID}: testSources lib/x of ${RC} is not under src/`),
    outside.stdout,
  );
  const sibling = run({ testSources: { [RC]: ["src-x"] } });
  assert.ok(
    sibling.stdout.split("\n").includes(`${ID}: testSources src-x of ${RC} is not under src/`),
    sibling.stdout,
  );
  const ghost = run({ testSources: { "@gwenjs/ghost": ["src"] } });
  assert.ok(ghost.stdout.split("\n").includes(`${ID}: unknown unit @gwenjs/ghost`), ghost.stdout);
  const ghostAllow = run({ allow: [APP, "@gwenjs/phantom"] });
  assert.ok(
    ghostAllow.stdout.split("\n").includes(`${ID}: unknown unit @gwenjs/phantom`),
    ghostAllow.stdout,
  );
  const empty = run({ fixtures: [FIXTURES, ""] });
  assert.ok(empty.stdout.split("\n").includes(`${ID}: empty fixtures entry`), empty.stdout);
  for (const result of [outside, sibling, ghost, ghostAllow, empty]) assert.equal(result.code, 1);
});

test("real map holds the rule and the baseline is empty for it", () => {
  const map = readJson("architecture/map.json");
  const baseline = readJson("architecture/baseline.json");
  const found = map.rules.filter((item) => item.id === ID);
  assert.equal(found.length, 1);
  const [real] = found;
  assert.equal(real.kind, "core-dependency");
  assert.deepEqual([...real.allow].sort(), [APP, VITE]);
  assert.equal(real.record, "0008");
  assert.ok(real.fix.includes("@gwenjs/schema"), real.fix);
  assert.ok(real.fix.includes("#gwen/<x>"), real.fix);
  assert.deepEqual(real.testSources, {
    [DOCS]: ["src"],
    [CONF]: ["src/runtime"],
    [RC]: ["src/testing"],
  });
  assert.deepEqual(real.fixtures, [FIXTURES]);
  // Eight edge lists no longer name core; each keeps one verdict per import.
  const eight = ["@gwenjs/camera-core", DOCS, "@gwenjs/integration", PC, P2, P3, CONF, RC];
  for (const id of eight) {
    const edgeRule = map.rules.find((item) => item.id === `edge:${id}`);
    assert.equal(edgeRule.allow.includes(CORE), false, `${id} still allows core`);
  }
  // The two checkers that write the core name in strings keep it in a names rule of their own.
  for (const id of [CONF, DOCS]) {
    const names = map.rules.find((item) => item.id === `names:${id}`);
    assert.equal(names?.kind, "names", id);
    assert.equal(names.from, id);
    assert.equal(names.allow.includes(CORE), true, id);
  }
  assert.deepEqual(
    baseline.entries.filter((entry) => entry.rule === ID),
    [],
  );
  assert.deepEqual(
    baseline.entries.filter((entry) => entry.file === "packages/schema/tests/entity.test.ts"),
    [],
  );
  const run = DependencyCheck(map, baseline, root);
  assert.equal(run.stdout, "arch-check: ok\n");
  assert.equal(run.code, 0);
});

test("the six internal rules no longer name a public core entry", () => {
  const map = readJson("architecture/map.json");
  const six = map.rules.filter(
    (item) => item.kind === "forbidden-specifier" && item.specifier === INTERNAL,
  );
  assert.equal(six.length, 6);
  for (const item of six) {
    assert.doesNotMatch(item.fix, /public entry/, item.id);
    assert.ok(item.fix.includes("@gwenjs/schema"), `${item.id}: ${item.fix}`);
    assert.ok(item.fix.includes("#gwen/<x>"), `${item.id}: ${item.fix}`);
  }
});

test("ADR 0008 states the core dependency rule", () => {
  const text = readText(ADR);
  const layers = text.split("\n").find((line) => line.startsWith("Layers, low to high:")) ?? "";
  assert.notEqual(layers, "", "the layer sentence is missing");
  assert.doesNotMatch(layers, /(?<![-\w])core(?![-\w])/, layers);
  assert.match(text, /^Core is not an importable layer\.$/m);
  assert.match(
    text,
    /^Only `@gwenjs\/app` and `@gwenjs\/vite` import `@gwenjs\/core` or list it under `dependencies` or `optionalDependencies`\.$/m,
  );
  assert.match(text, /`@gwenjs\/schema`/);
  assert.match(text, /`#gwen\/<x>`/);
  assert.match(
    text,
    /^A test may import only `@gwenjs\/core\/testing` and `@gwenjs\/core\/node` from core\.$/m,
  );
  const map = readJson("architecture/map.json");
  assert.equal(map.rules.find((item) => item.id === ID)?.record, "0008");
});

test("schema entity test imports no core and core holds its assertions", () => {
  const schemaTest = readText("packages/schema/tests/entity.test.ts");
  assert.doesNotMatch(schemaTest, /["']@gwenjs\/core(?:\/[^"']*)?["']/);
  assert.doesNotMatch(schemaTest, /["'](?:\.\.\/)+core\//);
  assert.doesNotMatch(schemaTest, /\bcore\./);
  const coreTest = readText("packages/core/tests/entity-reexports.test.ts");
  const count = (pattern) => coreTest.match(pattern)?.length ?? 0;
  assert.equal(count(/CoreErrorCodes\.INVALID_ENTITY_ID/g), 2);
  for (const name of ["createEntityId", "unpackEntityId", "entityIndex", "entityGeneration"]) {
    assert.equal(count(new RegExp(`toBe\\(schema\\.${name}\\)`, "g")), 1, name);
  }
  assert.match(coreTest, /EntityId must be a bigint\./);
});
