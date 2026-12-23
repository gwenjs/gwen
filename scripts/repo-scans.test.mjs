import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const runner = join(root, "scripts/repo-scans.mjs");
// Without the runner the tests fail on their assertions, not on this import.
const { SCANS, EXEMPT, KNOWN_LIMITS, escapes, allowedFor } = existsSync(runner)
  ? await import("./repo-scans.mjs")
  : { SCANS: [], EXEMPT: [], KNOWN_LIMITS: [], escapes: () => [], allowedFor: () => [] };

// Null only when this repo has no node_modules.
const picomatch = await import("picomatch").then(
  (loaded) => loaded.default,
  (error) => {
    if (existsSync(join(root, "node_modules"))) throw error;
    return null;
  },
);

const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
const STEP = "      - name: Repository scans\n        run: node scripts/repo-scans.mjs\n";
const DEV_GATE = "packages/schema/tests/dev-gate-scan.test.ts";
const CORE_SOURCE = "packages/core/src/index.ts";

/** Whether job `typescript` runs the runner, after the build, on each pull request with code. */
function stepRuns(yaml) {
  const on = yaml.slice(yaml.indexOf("\non:\n"), yaml.indexOf("\njobs:\n"));
  const job = /\n {2}typescript:\n[\s\S]*?(?=\n {2}[\w-]+:\n|$)/.exec(yaml)?.[0] ?? "";
  const steps = job.split(/(?=^ {6}- )/m);
  const build = steps.findIndex((step) => step.includes("- name: Build packages\n"));
  const scan = steps.findIndex((step) => step.trimEnd() === STEP.trimEnd());
  return (
    build !== -1 &&
    scan > build &&
    !on.includes("paths") &&
    !job.includes("continue-on-error") &&
    job.includes("\n    if: needs.changes.outputs.code == 'true'\n")
  );
}

/** Whether output `code` of job `changes` is true for these changed files. */
function codeChanged(changed) {
  const step = ci.split(/(?=^ {6}- )/m).find((block) => block.includes("id: filter_every\n"));
  assert.ok(step?.includes("predicate-quantifier: every\n"));
  const block = /\n {12}code:\n((?: {14}- '[^']*'\n)+)/.exec(step)?.[1] ?? "";
  const patterns = [...block.matchAll(/'([^']*)'/g)].map((match) => match[1]);
  assert.ok(patterns.length > 0);
  return changed.some((file) =>
    patterns.every((pattern) => picomatch(pattern, { dot: true })(file)),
  );
}

/** Whether a pull request with these changed files runs the scan `file`. */
function selects(changed, file, yaml = ci, list = SCANS) {
  return stepRuns(yaml) && codeChanged(changed) && list.some(([listed]) => listed === file);
}

function tracked() {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, env, encoding: "utf8" });
  return out.split("\0").filter(Boolean);
}

const detect = (file) =>
  escapes(readFileSync(join(root, file), "utf8"), file, allowedFor(root, file));

test("a core-only change runs dev-gate-scan", () => {
  assert.equal(stepRuns(ci), true, "job typescript runs `Repository scans` after the build");
  if (picomatch) assert.equal(selects([CORE_SOURCE], DEV_GATE), true);
});

test("each listed scan is selected for each path it reads", () => {
  assert.equal(stepRuns(ci), true);
  assert.ok(SCANS.length > 0);
  if (!picomatch) return;
  const files = tracked();
  const without = ci.replace(STEP, "");
  for (const [scan, ...reads] of SCANS) {
    assert.ok(reads.length > 0, scan);
    const others = SCANS.filter(([listed]) => listed !== scan);
    for (const read of reads) {
      assert.ok(files.some(picomatch(read, { dot: true })), `${scan}: ${read} names no file`);
      const path = read.replaceAll("**", "a/b.ts").replaceAll("*", "x");
      const docs = path.startsWith("docs/") || path.endsWith(".md");
      if (docs) assert.equal(selects([path], scan), false, `${path} alone runs no job`);
      const changed = docs ? [path, CORE_SOURCE] : [path];
      assert.equal(selects(changed, scan), true, `${scan}: ${path}`);
      assert.equal(selects(changed, scan, ci, others), false, `${scan}: entry removed`);
      assert.equal(selects(changed, scan, without), false, `${scan}: step removed`);
    }
  }
});

test("a source change runs the scans of what it builds", () => {
  const built = [
    ["packages/camera-core/tests/bundle-externals.test.ts", "packages/physics2d/src/index.ts"],
    ["packages/vite/tests/dev-strip.test.ts", "packages/physics3d/src/index.ts"],
  ];
  for (const [scan, source] of built) {
    const reads = SCANS.find(([file]) => file === scan)?.slice(1) ?? [];
    assert.ok(
      reads.some((read) => !picomatch || picomatch(read)(source)),
      `${scan}: ${source}`,
    );
  }
});

test("a test that leaves its package is detected in every path form", () => {
  const at = (source) =>
    escapes(source, "packages/a/tests/x.test.ts", ["packages/a", "packages/dep"]);
  const forms = [
    [`new URL("../../..", import.meta.url);`, "."],
    [`path.resolve(__dirname, "../..");`, "packages"],
    [`import { rule } from "../../../scripts/rules.mjs";`, "scripts/rules.mjs"],
    [`join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs");`, "docs"],
    [`const pkg = join(__dirname, "..");\nconst repo = join(pkg, "..", "..");`, "."],
    [
      "const ROOT = fileURLToPath(new URL('..', import.meta.url));\nread(`${ROOT}../../architecture`);",
      "architecture",
    ],
    [`const pkg = resolve(here, "..");\nread(join(pkg, "..", "sib", "a"));`, "packages/sib/a"],
    [`import { x } from "@gwenjs/sib";`, "packages/sib"],
  ];
  for (const [source, target] of forms) assert.deepEqual(at(source), [target], source);
  assert.deepEqual(at(`join(__dirname, "..", "src");\nimport y from "../src/y.js";`), []);
  assert.deepEqual(at(`join(__dirname, "../../dep/src");\nimport z from "@gwenjs/dep";`), []);

  const real = [
    ["physics-core/tests/composable-single-source", "packages"],
    ["core/tests/hmr/old-scene-path-removed", "packages/vite/src"],
    ["vite/tests/hot-path/hoist-allow-list-layout", "architecture/baseline.json"],
    ["physics3d/tests/fake-table-alignment", "architecture/baseline.json"],
  ];
  for (const [name, target] of real) {
    assert.ok(detect(`packages/${name}.test.ts`).includes(target), name);
  }
});

test("a test that leaves its package is listed or exempt", () => {
  assert.notDeepEqual(detect(DEV_GATE), [], "dev-gate-scan is detected");
  const listed = new Set(SCANS.map(([file]) => file));
  const exempt = (file) =>
    EXEMPT.some(([path]) => (path.endsWith("/") ? file.startsWith(path) : file === path));
  const tests = tracked().filter((file) =>
    /^packages\/.*\.(test|spec|test-d)\.[cm]?[tj]sx?$/.test(file),
  );
  const unaccounted = tests.filter(
    (file) => !listed.has(file) && !exempt(file) && detect(file).length > 0,
  );
  assert.deepEqual(unaccounted, [], "add each to SCANS or EXEMPT in scripts/repo-scans.mjs");
  const limits = new Set(KNOWN_LIMITS.map(([file]) => file));
  const unseen = [...listed].filter((file) => !limits.has(file) && detect(file).length === 0);
  assert.deepEqual(unseen, []);
  for (const [path, reason] of [...EXEMPT, ...KNOWN_LIMITS]) assert.ok(reason, path);
});

/** A repository in $TMPDIR with one package, `packages/fix`, holding `files`. */
function fixture(t, files) {
  assert.ok(existsSync(runner), "scripts/repo-scans.mjs exists");
  const dir = mkdtempSync(join(tmpdir(), "repo-scans-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pkg = join(dir, "packages/fix");
  mkdirSync(join(pkg, "node_modules"), { recursive: true });
  const vitest = realpathSync(join(root, "packages/schema/node_modules/vitest"));
  symlinkSync(vitest, join(pkg, "node_modules/vitest"), "dir");
  const all = {
    "package.json": `{ "name": "fix", "type": "module" }`,
    "setup.mjs": `import { appendFileSync } from "node:fs";
export default () => appendFileSync(new URL("log", import.meta.url), "start\\n");`,
    "vitest.config.mjs": `export default {
  test: { globalSetup: ["./setup.mjs"], exclude: ["tests/excluded.test.ts"] },
};`,
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(pkg, name)), { recursive: true });
    writeFileSync(join(pkg, name), text);
  }
  const run = (listed) => {
    const list = join(dir, "list.json");
    writeFileSync(list, JSON.stringify(listed.map((name) => [`packages/fix/${name}`])));
    const child = spawnSync(process.execPath, [runner, dir, list], { encoding: "utf8" });
    return { status: child.status, output: `${child.stdout}${child.stderr}` };
  };
  return { pkg, run };
}

// A fixture line that starts with this import would make verify-red run this file with vitest.
const VITEST = 'import { test } from "vitest";';
const passing = (mark) => `${VITEST}
import { appendFileSync } from "node:fs";
test("passes", () => appendFileSync("log", "${mark}\\n"));`;
const failing = `${VITEST}
test("fails", () => {
  throw new Error("boom in a listed file");
});`;

test("the runner exits non-zero when a listed test fails", (t) => {
  const { run } = fixture(t, { "tests/a.test.ts": passing("a"), "tests/f.test.ts": failing });
  const { status, output } = run(["tests/a.test.ts", "tests/f.test.ts"]);
  assert.equal(status, 1, output);
  assert.match(output, /boom in a listed file/);
});

test("the runner runs only the listed files, one vitest per package", (t) => {
  const { pkg, run } = fixture(t, {
    "tests/a.test.ts": passing("a"),
    "tests/b.test.ts": passing("b"),
    "sub/tests/a.test.ts": failing,
    "tests/other.test.ts": failing,
  });
  const { status, output } = run(["tests/a.test.ts", "tests/b.test.ts"]);
  assert.equal(status, 0, output);
  const log = readFileSync(join(pkg, "log"), "utf8").trim().split("\n");
  assert.deepEqual(log.toSorted(), ["a", "b", "start"]);
});

test("the runner exits non-zero on a missing listed file", (t) => {
  const { run } = fixture(t, { "tests/a.test.ts": passing("a") });
  const { status, output } = run(["tests/a.test.ts", "tests/gone.test.ts"]);
  assert.equal(status, 1, output);
  assert.match(output, /missing listed file packages\/fix\/tests\/gone\.test\.ts/);
});

test("the runner exits non-zero on a listed file with no test", (t) => {
  const { run } = fixture(t, {
    "tests/a.test.ts": passing("a"),
    "tests/none.test.ts": "export {};",
    "tests/excluded.test.ts": passing("excluded"),
    "tests/skipped.test.ts": `${VITEST}\ntest.skip("skipped", () => {});`,
  });
  for (const name of ["none", "excluded", "skipped"]) {
    const { status, output } = run(["tests/a.test.ts", `tests/${name}.test.ts`]);
    assert.equal(status, 1, output);
    assert.match(output, new RegExp(`no test ran in \\S*tests/${name}\\.test\\.ts`));
    assert.doesNotMatch(output, /no test ran in \S*a\.test\.ts/);
  }
  assert.equal(run([]).status, 1, "an empty list runs nothing");
});
