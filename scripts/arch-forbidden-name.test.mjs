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

function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function withRepo(files, fn, { init = true } = {}) {
  const dir = join(tmpdir(), `arch-fname-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    if (init) {
      git(dir, ["init", "-b", "main"]);
      git(dir, ["add", "--", ...Object.keys(files)]);
    }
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

const ADRS = {
  "internals-docs/adr/0008-package-layering.md": "# layering\n",
  "internals-docs/adr/0012-facets.md": "# Facets title\n",
};

test("A7 map rejects an empty name and an unknown unit naming the rule id", () => {
  const bad = mapOf([
    rule({ id: "forbidden-name:empty", name: "" }),
    rule({ id: "forbidden-name:unit", from: "@gwenjs/nope" }),
  ]);
  const files = { ...tree({}, [], bad), ...ADRS, "Cargo.toml": "[workspace]\nmembers = []\n" };
  withRepo(
    files,
    (dir) => {
      const result = spawnSync(process.execPath, [mapScript, "--check"], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /^rule forbidden-name:empty: .*name/m);
      assert.match(result.stderr, /^rule forbidden-name:unit: unknown unit @gwenjs\/nope$/m);
    },
    { init: false },
  );
});

const EXPOSE = [
  "createEngine",
  "setupGwen",
  "useEngine",
  "setActiveEngine",
  "createRealEngine",
  "RealEngineHandle",
  "asFullEngine",
];
const PUBLIC = "packages/core/public-api.snap.json";
const ENTRIES = {
  id: "layers:@gwenjs/core",
  kind: "layers",
  unit: CORE,
  layers: [
    { name: "kernel", paths: ["types/"] },
    { name: "engine", paths: ["engine/"] },
    { name: "entries", paths: ["index.ts", "node.ts"] },
  ],
  record: "0009",
  fix: "import only the same layer or a lower one",
};

function hitsOf(files, map) {
  let found = [];
  withRepo(tree(files, [], map), (dir) => {
    found = hits(dir);
  });
  return found;
}

test("A10 declaring module of GwenEngine is no fault, an import or a re-export of it is", () => {
  const T = "packages/core/src/engine/types/engine.ts";
  const declares = [
    "export interface GwenEngine extends Base {\n  readonly a: number;\n}\nlet e: GwenEngine;\n",
    "export type GwenEngine = Base & Other;\n",
    "export type GwenEngine<G = unknown> = Base;\n",
    "export declare class GwenEngine {}\n",
  ];
  for (const text of declares) assert.deepEqual(hitsOf({ [T]: text }, mapOf([rule()])), [], text);
  const imports = [
    "import type { GwenEngine } from './t';\n",
    "import { type GwenEngine } from './t';\n",
    "import type GwenEngine from './t';\n",
    "export type { GwenEngine } from './t';\n",
    "export type Alias = GwenEngine;\n",
    "export interface Other extends GwenEngine {}\n",
  ];
  for (const text of imports) {
    assert.deepEqual(hitsOf({ [T]: text }, mapOf([rule()])), [[T, 1]], text);
  }
});

test("A11 entries layer file may name GwenEngine, an internal re-export stays a fault", () => {
  const map = mapOf([rule(), ENTRIES]);
  const reexport = "export type { GwenEngine } from './engine/types/engine';\n";
  const index = "packages/core/src/index.ts";
  const internal = "packages/core/src/engine/engine-types.ts";
  assert.deepEqual(hitsOf({ [index]: reexport, [internal]: reexport }, map), [[internal, 1]]);
  assert.deepEqual(
    hitsOf({ [index]: "let e: GwenEngine;\n", "packages/core/src/node.ts": reexport }, map),
    [],
  );
  // Without a layers rule no file is an entry.
  assert.deepEqual(hitsOf({ [index]: reexport }, mapOf([rule()])), [[index, 1]]);
});

test("A12 exposed signature is no fault, other hits of the file stay faults", () => {
  const map = mapOf([rule({ expose: EXPOSE })]);
  const F = "packages/core/src/engine/engine-factory.ts";
  const IMPORT = "import type { GwenEngine } from './t';\n";
  const check1 = (text) => hitsOf({ [F]: text }, map);
  // function: from `export` to the opening brace of the body, braces of the parameter types nested.
  assert.deepEqual(
    check1(
      `${IMPORT}export async function createEngine(options: { a: { b: number } } = {}): Promise<GwenEngine> {\n  return make();\n}\n`,
    ),
    [],
  );
  assert.deepEqual(
    check1(
      `${IMPORT}export async function createEngine<T extends { a: GwenEngine }>(o: { x: number }): Promise<GwenEngine> {\n  const e: GwenEngine = make();\n}\n`,
    ),
    [[F, 3]],
  );
  assert.deepEqual(
    check1(`export function useEngine(composable = "useEngine"): GwenEngine {\n  return x;\n}\n`),
    [],
  );
  assert.deepEqual(
    check1(
      `export function setupGwen(): { engine: GwenEngine } {\n  const e: GwenEngine = 1;\n}\n`,
    ),
    [[F, 2]],
  );
  // a body right after an exposed signature, then a helper that is not exposed
  const local = [
    "export function useEngine(): GwenEngine {",
    "  return unwrapEngine(x);",
    "}",
    "function unwrapEngine(e: W): GwenEngine {",
    "  return e;",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(check1(local), [[F, 4]]);
  assert.deepEqual(check1("export function unwrapEngine(): GwenEngine {\n}\n"), [[F, 1]]);
  assert.deepEqual(check1("function createEngine(): GwenEngine {\n}\n"), [[F, 1]]);
  assert.deepEqual(check1("export const createEngine = (): GwenEngine => make();\n"), [[F, 1]]);
  assert.deepEqual(
    check1("export function defineActor(): void {\n  const e: GwenEngine = x;\n}\n"),
    [[F, 2]],
  );
  // interface and type alias: the whole declaration, a member of the body included
  const handle = "export interface RealEngineHandle {\n  readonly engine: GwenEngine;\n}\n";
  assert.deepEqual(check1(handle), []);
  assert.deepEqual(check1(`${handle}export interface Other {\n  e: GwenEngine;\n}\n`), [[F, 5]]);
  assert.deepEqual(check1("export type RealEngineHandle = { engine: GwenEngine };\n"), []);
  assert.deepEqual(
    check1("export type RealEngineHandle = { engine: GwenEngine };\nexport type T = GwenEngine;\n"),
    [[F, 2]],
  );
  // asFullEngine: the public signature is kept, a body that names the engine is a fault
  const narrow = "export function asFullEngine(base: Base): GwenEngine {\n";
  assert.deepEqual(check1(`${narrow}  return base as ReturnType<typeof useEngine>;\n}\n`), []);
  assert.deepEqual(check1(`${narrow}  return base as GwenEngine;\n}\n`), [[F, 2]]);
  // the import is exempt only beside an exposed signature that names the engine
  assert.deepEqual(check1(`${IMPORT}export const x = 1;\n`), [[F, 1]]);
  assert.deepEqual(check1(`${IMPORT}export function useEngine(): number {\n  return 1;\n}\n`), [
    [F, 1],
  ]);
  // no `expose` key: nothing is exempt
  assert.deepEqual(
    hitsOf({ [F]: "export function createEngine(): GwenEngine {\n}\n" }, mapOf([rule()])),
    [[F, 1]],
  );
});

test("A13 real tree holds zero GwenEngine faults and zero baseline rows", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const faults = findViolations(map, root)
    .filter((item) => item.rule === RULE)
    .map((item) => `${item.file}:${item.line}`);
  assert.deepEqual(faults, []);
  assert.deepEqual(
    baseline.entries.filter((entry) => entry.rule === RULE),
    [],
  );
});

test("A14 real rule names public and expose, snapshot lists the three names, ADR states the category", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const found = map.rules.filter((item) => item.id === RULE);
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, "forbidden-name");
  assert.equal(found[0].name, "GwenEngine");
  assert.equal(found[0].record, "0012");
  assert.equal(found[0].public, PUBLIC);
  assert.deepEqual(found[0].expose, EXPOSE);
  const snap = JSON.parse(readFileSync(join(root, PUBLIC), "utf8"));
  const listed = new Set(
    Object.values(snap).flatMap((entry) => [...(entry.values ?? []), ...(entry.types ?? [])]),
  );
  for (const name of ["GwenEngine", "createEngine", "useEngine"]) assert.ok(listed.has(name), name);
  const adr = readdirSync(join(root, "internals-docs/adr")).filter((name) =>
    name.startsWith("0012-"),
  );
  assert.equal(adr.length, 1);
  const text = readFileSync(join(root, "internals-docs/adr", adr[0]), "utf8");
  assert.match(text, /declar\w+ (module|file)/i);
  assert.match(text, /`entries` layer/);
  assert.match(text, /`expose`/);
  assert.match(text, /`public`/);
  for (const name of EXPOSE) assert.ok(text.includes(`\`${name}\``), name);
});

test("A15 map fault names the rule id for a bad public or expose", () => {
  const SNAP = {
    ".": {
      values: ["createEngine", "useEngine", "setupGwen", "asFullEngine"],
      types: ["GwenEngine"],
    },
    "./testing": {
      values: ["setActiveEngine", "createRealEngine"],
      types: ["RealEngineHandle"],
    },
  };
  const bad = (id, extra) => rule({ id: `forbidden-name:${id}`, ...extra });
  const good = { public: PUBLIC, expose: EXPOSE };
  const cases = [
    ["ok", good, null],
    ["notarray", { ...good, expose: "createEngine" }, "expose must be a non-empty array of names"],
    ["empty", { ...good, expose: [] }, "expose must be a non-empty array of names"],
    ["item", { ...good, expose: ["createEngine", 3] }, "expose must be a non-empty array of names"],
    ["blank", { ...good, expose: [""] }, "expose must be a non-empty array of names"],
    ["pubtype", { ...good, public: 7 }, "public must be a file path"],
    ["pubblank", { ...good, public: "" }, "public must be a file path"],
    ["noexpose", { public: PUBLIC }, "public needs expose"],
    ["nopublic", { expose: EXPOSE }, "expose needs public"],
    ["missing", { ...good, public: "nope.json" }, "public nope.json is not readable"],
    ["json", { ...good, public: "bad.json" }, "public bad.json is not valid JSON"],
    [
      "name",
      { ...good, expose: [...EXPOSE, "ghostName"] },
      "public " + PUBLIC + " does not list ghostName",
    ],
  ];
  const map = mapOf(cases.map(([id, extra]) => bad(id, extra)));
  const files = {
    ...tree({}, [], map),
    ...ADRS,
    [PUBLIC]: `${JSON.stringify(SNAP)}\n`,
    "bad.json": "{ not json",
    "Cargo.toml": "[workspace]\nmembers = []\n",
  };
  withRepo(
    files,
    (dir) => {
      const result = spawnSync(process.execPath, [mapScript, "--check"], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.equal(result.status, 1, result.stderr);
      const lines = result.stderr.split("\n");
      for (const [id, , message] of cases) {
        const mine = lines.filter((line) => line.startsWith(`rule forbidden-name:${id}: `));
        assert.deepEqual(
          mine,
          message === null ? [] : [`rule forbidden-name:${id}: ${message}`],
          id,
        );
      }
    },
    { init: false },
  );
});

test("A9 explain lists forbidden-name for core", () => {
  withRepo({ ...tree({ [A]: "export const x = 1;\n" }), ...ADRS }, (dir) => {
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
