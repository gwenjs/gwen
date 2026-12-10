import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const checkScript = join(root, "scripts/arch-check.mjs");
const mapScript = join(root, "scripts/arch-map.mjs");
const explainScript = join(root, "scripts/arch-explain.mjs");
const CORE = "@gwenjs/core";
const RULE = "forbidden-name:GwenEngine";
const FIX = "name the facet you use";
const A = "packages/core/src/a.ts";

function gitEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv() });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function withRepo(files, fn) {
  const dir = join(tmpdir(), `arch-fname-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-b", "main"]);
    git(dir, ["add", "--", ...Object.keys(files)]);
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function rule(extra = {}) {
  return {
    id: RULE,
    kind: "forbidden-name",
    from: CORE,
    name: "GwenEngine",
    record: "0012",
    fix: FIX,
    ...extra,
  };
}

function edge() {
  return {
    id: `edge:${CORE}`,
    kind: "edge",
    from: CORE,
    allow: [],
    record: "0008",
    fix: "import only an allowed unit",
  };
}

function mapOf(rules) {
  const units = [{ id: CORE, kind: "package", path: "packages/core", role: "core" }];
  return { units, rules };
}

function tree(files, entries = [], map = mapOf([rule()])) {
  return {
    "packages/core/package.json": `${JSON.stringify({ name: CORE })}\n`,
    "architecture/map.json": `${JSON.stringify(map)}\n`,
    "architecture/baseline.json": `${JSON.stringify({ entries })}\n`,
    ...files,
  };
}

function row(file, count = 1) {
  return { rule: RULE, file, to: CORE, from: CORE, count };
}

function check(dir) {
  const result = spawnSync(
    process.execPath,
    [
      checkScript,
      "--map",
      join(dir, "architecture/map.json"),
      "--baseline",
      join(dir, "architecture/baseline.json"),
      "--root",
      dir,
    ],
    { encoding: "utf8" },
  );
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function hits(dir) {
  const map = JSON.parse(readFileSync(join(dir, "architecture/map.json"), "utf8"));
  return findViolations(map, dir)
    .filter((item) => item.rule === RULE)
    .map((item) => [item.file, item.line]);
}

test("A4 forbidden-name hits one file once and skips comment, Options, Base and test file", () => {
  const files = tree({
    [A]: "import type { GwenEngine } from './t';\nlet e: GwenEngine;\n",
    "packages/core/src/comment.ts":
      "// GwenEngine only\n/** @see GwenEngine */\nexport const c = 1;\n",
    "packages/core/src/options.ts": "export interface GwenEngineOptions { n: number }\n",
    "packages/core/src/base.ts": "export type B = GwenEngineBase;\n",
    "packages/core/src/x.test.ts": "export const t: GwenEngine = 1;\n",
    "packages/core/tests/t.ts": "export const t: GwenEngine = 1;\n",
  });
  withRepo(files, (dir) => {
    assert.deepEqual(hits(dir), [[A, 1]]);
  });
});

test("A5 unrecorded hit exits 1 with rule id, file line and fix, recorded file passes", () => {
  const files = tree({ [A]: "export const x = 1;\nlet e: GwenEngine;\n" });
  withRepo(files, (dir) => {
    const result = check(dir);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, `${RULE}\n${A}:2\nGwenEngine\n${CORE}\nallowed: none\n${FIX}\n`);
  });
  withRepo(
    { ...files, "architecture/baseline.json": `${JSON.stringify({ entries: [row(A)] })}\n` },
    (dir) => {
      const result = check(dir);
      assert.equal(result.code, 0, result.stdout);
      assert.equal(result.stdout, "arch-check: ok\n");
    },
  );
});

test("A6 recorded file passes, then the name removed makes the row stale", () => {
  const files = tree({ [A]: "let e: GwenEngine;\nlet f: GwenEngine;\n" }, [row(A)]);
  withRepo(files, (dir) => {
    const before = check(dir);
    assert.equal(before.code, 0, before.stdout);
    writeFileSync(join(dir, A), "let e: GwenEnginePlain;\n");
    const stale = check(dir);
    assert.equal(stale.code, 1);
    assert.equal(stale.stdout, `${A}: no longer occurs: remove it from the baseline\n`);
  });
  withRepo(tree({ [A]: "export const x = 1;\n" }), (dir) => {
    const empty = check(dir);
    assert.equal(empty.code, 0, empty.stdout);
    assert.equal(empty.stdout, "arch-check: ok\n");
  });
});

test("A7 map rejects an empty name and an unknown unit naming the rule id", () => {
  const files = {
    "architecture/map.json": `${JSON.stringify(
      mapOf([
        edge(),
        rule({ id: "forbidden-name:empty", name: "" }),
        rule({ id: "forbidden-name:unit", from: "@gwenjs/nope" }),
      ]),
    )}\n`,
    "packages/core/package.json": "{}\n",
    "internals-docs/adr/0008-package-layering.md": "layering\n",
    "internals-docs/adr/0012-facets.md": "# facets\n",
    "Cargo.toml": "[workspace]\nmembers = []\n",
  };
  const dir = join(
    tmpdir(),
    `arch-fname-map-${process.pid}-${Math.random().toString(16).slice(2)}`,
  );
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const result = spawnSync(process.execPath, [mapScript, "--check"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /^rule forbidden-name:empty: .*name/m);
    assert.match(result.stderr, /^rule forbidden-name:unit: unknown unit @gwenjs\/nope$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("A8 real map holds the rule and ADR 0012, baseline rows match the checker with ticket and reason", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const found = map.rules.filter((item) => item.id === RULE);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "forbidden-name");
  assert.equal(found[0].from, CORE);
  assert.equal(found[0].name, "GwenEngine");
  assert.equal(found[0].record, "0012");
  assert.equal(found[0].fix, FIX);
  const adr = readdirSync(join(root, "internals-docs/adr")).filter((name) =>
    name.startsWith("0012-"),
  );
  assert.equal(adr.length, 1);
  const measured = findViolations(map, root)
    .filter((item) => item.rule === RULE)
    .map((item) => item.file);
  assert.ok(measured.length > 0);
  const rows = baseline.entries.filter((entry) => entry.rule === RULE);
  assert.deepEqual(rows.map((entry) => entry.file).sort(), [...measured].sort());
  for (const entry of rows) {
    assert.equal(entry.count, 1, entry.file);
    assert.equal(entry.ticket, "#872", entry.file);
    assert.equal(entry.from, CORE, entry.file);
    assert.equal(entry.to, CORE, entry.file);
    assert.ok(typeof entry.reason === "string" && entry.reason.length > 0, entry.file);
  }
});

test("A9 explain lists forbidden-name for core", () => {
  const files = {
    ...tree({ [A]: "export const x = 1;\n" }, [], mapOf([edge(), rule()])),
    "internals-docs/adr/0008-package-layering.md": "# layering\n",
    "internals-docs/adr/0012-facets.md": "# Facets title\n",
  };
  withRepo(files, (dir) => {
    const result = spawnSync(process.execPath, [explainScript, "--root", dir, A], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      result.stdout.includes(
        `rule: ${RULE}\nkind: forbidden-name\nname: GwenEngine\nscope: all\nrecord: 0012 internals-docs/adr/0012-facets.md Facets title\n`,
      ),
      result.stdout,
    );
  });
});
