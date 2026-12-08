import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DependencyCheck, findViolations } from "./arch-check.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mapScript = join(root, "scripts/arch-map.mjs");
const explainScript = join(root, "scripts/arch-explain.mjs");
const FIX = "name only an allowed unit";
const EDGE = "import only an allowed unit";
const REL = "keep the relative import inside the unit";
const ADR = "internals-docs/adr/0008-package-layering.md";
const TITLE = "# ADR 0008 — Package layering\n";
const LAYER = [
  ["packages/schema/src/runtime-hooks.ts", "@gwenjs/renderer-core"],
  ["packages/schema/src/runtime-hooks.ts", "@gwenjs/camera-core"],
  ["packages/schema/src/runtime-hooks.ts", "@gwenjs/physics-core"],
  ["packages/schema/src/runtime-hooks.ts", "@gwenjs/physics3d"],
  ["packages/core/src/utils/variant-detector.ts", "@gwenjs/physics3d"],
  ["packages/core/src/utils/variant-detector.ts", "@gwenjs/physics2d"],
];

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
  const dir = join(tmpdir(), `arch-names-${process.pid}-${Math.random().toString(16).slice(2)}`);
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

function pkg(id) {
  return [
    `packages/${id.slice("@gwenjs/".length)}/package.json`,
    `${JSON.stringify({ name: id })}\n`,
  ];
}

function edge(from, allow) {
  return { id: `edge:${from}`, kind: "edge", from, allow, record: "0008", fix: EDGE };
}

function wide() {
  return { id: "names", kind: "names", record: "0008", fix: FIX };
}

function mapOf(ids, rules) {
  return {
    units: ids.map((id) => ({
      id,
      kind: "package",
      path: `packages/${id.slice("@gwenjs/".length)}`,
      role: "core",
    })),
    rules: [...rules, { id: "relative-import", kind: "relative-import", record: "0008", fix: REL }],
  };
}

function packages(ids) {
  return Object.fromEntries(ids.map((id) => pkg(id)));
}

function namesOf(found) {
  return found.filter((item) => item.rule === "names" || item.rule.startsWith("names"));
}

test("A1 a schema string naming vite is one violation", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const map = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", []), wide()]);
  withRepo(
    {
      ...packages(ids),
      "packages/schema/src/a.ts": 'export const name = "@gwenjs/vite";\n',
    },
    (dir) => {
      const found = findViolations(map, dir);
      assert.equal(found.length, 1);
      assert.equal(found[0].rule, "names");
      assert.equal(found[0].file, "packages/schema/src/a.ts");
      assert.equal(found[0].line, 1);
      assert.equal(found[0].specifier, "@gwenjs/vite");
      assert.equal(found[0].to, "@gwenjs/vite");
      const result = DependencyCheck(map, { entries: [] }, dir);
      assert.equal(result.code, 1);
    },
  );
});

test("A1 subpath, longer text, template head, two units and fracture", () => {
  const ids = [
    "@gwenjs/schema",
    "@gwenjs/vite",
    "@gwenjs/core",
    "@gwenjs/physics3d",
    "@gwenjs/physics3d-fracture",
  ];
  const map = mapOf(ids, [...ids.map((id) => edge(id, [])), wide()]);
  const body = [
    'export const sub = "@gwenjs/vite/client";',
    'export const text = "use @gwenjs/vite here";',
    "export const head = `@gwenjs/vite${kind}`;",
    'export const pair = "@gwenjs/vite @gwenjs/core";',
    'export const fracture = "@gwenjs/physics3d-fracture";',
    "",
  ].join("\n");
  withRepo({ ...packages(ids), "packages/schema/src/a.ts": body }, (dir) => {
    const tos = findViolations(map, dir).map((item) => item.to);
    assert.equal(tos.filter((id) => id === "@gwenjs/vite").length, 4);
    assert.equal(tos.filter((id) => id === "@gwenjs/core").length, 1);
    assert.equal(tos.filter((id) => id === "@gwenjs/physics3d-fracture").length, 1);
    assert.equal(tos.filter((id) => id === "@gwenjs/physics3d").length, 0);
  });
});

test("A2 output names rule, file line, name and allowed set", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const map = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", []), wide()]);
  withRepo(
    {
      ...packages(ids),
      "packages/schema/src/a.ts": 'export const name = "see @gwenjs/vite";\n',
    },
    (dir) => {
      const result = DependencyCheck(map, { entries: [] }, dir);
      assert.equal(result.code, 1);
      assert.match(result.stdout, /^names\n/);
      assert.match(result.stdout, /packages\/schema\/src\/a\.ts:1\n/);
      assert.match(result.stdout, /\n@gwenjs\/vite\n/);
      assert.match(result.stdout, /allowed: none\n/);
    },
  );
});

test("A3 allowed and self names pass, own names rule and sibling are reported", () => {
  const ids = ["@gwenjs/vite", "@gwenjs/core", "@gwenjs/math", "@gwenjs/schema"];
  const map = mapOf(ids, [
    edge("@gwenjs/vite", ["@gwenjs/core"]),
    edge("@gwenjs/core", []),
    edge("@gwenjs/math", ["@gwenjs/schema"]),
    edge("@gwenjs/schema", []),
    {
      id: "names:@gwenjs/math",
      kind: "names",
      from: "@gwenjs/math",
      allow: ["@gwenjs/schema"],
      record: "0008",
      fix: FIX,
    },
    wide(),
  ]);
  withRepo(
    {
      ...packages(ids),
      "packages/vite/src/ok.ts":
        'export const a = "@gwenjs/core";\nexport const b = "@gwenjs/vite";\n',
      "packages/math/src/bad.ts": 'export const name = "@gwenjs/core";\n',
      "packages/schema/src/bad.ts": 'export const name = "@gwenjs/math";\n',
    },
    (dir) => {
      const found = findViolations(map, dir);
      assert.equal(found.length, 2);
      assert.deepEqual(
        found.map((item) => [item.rule, item.file, item.to]),
        [
          ["names:@gwenjs/math", "packages/math/src/bad.ts", "@gwenjs/core"],
          ["names", "packages/schema/src/bad.ts", "@gwenjs/math"],
        ],
      );
    },
  );
});

test("A4 comments and declare module are skipped, strings and imports counted once", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite", "@gwenjs/other"];
  const map = mapOf(ids, [...ids.map((id) => edge(id, [])), wide()]);
  const body = [
    "// @gwenjs/vite",
    "/* @gwenjs/vite */",
    "/** @gwenjs/vite */",
    '"@gwenjs/vite"',
    'import "@gwenjs/vite";',
    'declare module "@gwenjs/other" {}',
    '"@gwenjs/other"',
    "",
  ].join("\n");
  withRepo({ ...packages(ids), "packages/schema/src/a.ts": body }, (dir) => {
    const found = findViolations(map, dir);
    const named = namesOf(found);
    const edges = found.filter((item) => item.rule.startsWith("edge:"));
    assert.equal(named.length, 2);
    assert.deepEqual(
      named.map((item) => [item.line, item.specifier, item.to]),
      [
        [4, "@gwenjs/vite", "@gwenjs/vite"],
        [7, "@gwenjs/other", "@gwenjs/other"],
      ],
    );
    assert.equal(edges.length, 1);
    assert.equal(edges[0].specifier, "@gwenjs/vite");
    assert.equal(edges[0].line, 5);
  });
});

test("A5 baseline entry passes, count plus one fails, stale fails", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite", "@gwenjs/core"];
  const map = mapOf(ids, [...ids.map((id) => edge(id, [])), wide()]);
  const file = "packages/schema/src/a.ts";
  const hit = { rule: "names", file, to: "@gwenjs/vite", from: "@gwenjs/schema", count: 1 };
  withRepo({ ...packages(ids), [file]: 'export const name = "@gwenjs/vite";\n' }, (dir) => {
    const ok = DependencyCheck(map, { entries: [hit] }, dir);
    assert.equal(ok.code, 0);
    assert.equal(ok.stdout, "arch-check: ok\n");
    const over = DependencyCheck(map, { entries: [{ ...hit, count: 2 }] }, dir);
    assert.equal(over.code, 1);
    assert.match(over.stdout, /no longer occurs: remove it from the baseline/);
    const stale = DependencyCheck(map, { entries: [{ ...hit, to: "@gwenjs/core" }] }, dir);
    assert.equal(stale.code, 1);
    assert.match(stale.stdout, /no longer occurs: remove it from the baseline/);
  });
});

test("A6 map errors for names rules", () => {
  const units = [
    { id: "@gwenjs/a", kind: "package", path: "packages/a", role: "core" },
    { id: "@gwenjs/b", kind: "package", path: "packages/b", role: "core" },
  ];
  const names = (id, extra) => ({ id, kind: "names", record: "0008", fix: FIX, ...extra });
  const body = `${JSON.stringify({
    units,
    rules: [
      edge("@gwenjs/a", []),
      edge("@gwenjs/b", []),
      names("wide-1"),
      names("wide-2"),
      names("same-1", { from: "@gwenjs/a", allow: [] }),
      names("same-2", { from: "@gwenjs/a", allow: [] }),
      names("bad-from", { from: "@gwenjs/nope", allow: [] }),
      names("bad-allow", { from: "@gwenjs/b", allow: ["@gwenjs/missing"], scope: "test" }),
      { id: "relative-import", kind: "relative-import", record: "0008", fix: REL },
    ],
  })}\n`;
  const dir = join(
    tmpdir(),
    `arch-names-map-${process.pid}-${Math.random().toString(16).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries({
      "architecture/map.json": body,
      "packages/a/package.json": "{}\n",
      "packages/b/package.json": "{}\n",
      "Cargo.toml": "[workspace]\nmembers = []\n",
      [ADR]: TITLE,
    })) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const result = spawnSync(process.execPath, [mapScript], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /rule wide-2: duplicate names rule/);
    assert.match(result.stderr, /rule same-2: duplicate names from @gwenjs\/a/);
    assert.match(result.stderr, /rule bad-from: unknown unit @gwenjs\/nope/);
    assert.match(result.stderr, /rule bad-allow: unknown unit @gwenjs\/missing/);
    assert.match(result.stderr, /rule bad-allow: names rule has scope/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const bare = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", [])]);
  withRepo(
    { ...packages(ids), "packages/schema/src/a.ts": 'export const name = "@gwenjs/vite";\n' },
    (repo) => {
      assert.equal(findViolations(bare, repo).length, 0);
    },
  );
});

test("A7 test, bench, helper and generated files are skipped", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const map = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", []), wide()]);
  const literal = 'export const name = "@gwenjs/vite";\n';
  withRepo(
    {
      ...packages(ids),
      "packages/schema/src/a.test.ts": literal,
      "packages/schema/bench/b.ts": literal,
      "packages/schema/tests/helper.ts": literal,
      "packages/schema/src/gen.ts": literal,
      "packages/schema/src/prod.ts": literal,
      ".gitattributes": "packages/schema/src/gen.ts generated\n",
    },
    (dir) => {
      assert.deepEqual(
        findViolations(map, dir).map((item) => item.file),
        ["packages/schema/src/prod.ts"],
      );
    },
  );
});

test("A8 explain prints the names set", () => {
  const adr = { [ADR]: TITLE };
  const units = [
    { id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "core" },
    { id: "@gwenjs/math", kind: "package", path: "packages/math", role: "core" },
  ];
  const rules = [
    edge("@gwenjs/kit", ["@gwenjs/schema"]),
    edge("@gwenjs/math", ["@gwenjs/schema"]),
    {
      id: "names:@gwenjs/kit",
      kind: "names",
      from: "@gwenjs/kit",
      allow: ["@gwenjs/only"],
      record: "0008",
      fix: FIX,
    },
    wide(),
    { id: "relative-import", kind: "relative-import", record: "0008", fix: REL },
  ];
  const dir = join(tmpdir(), `arch-names-ex-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    const files = {
      "architecture/map.json": `${JSON.stringify({ units, rules })}\n`,
      ...adr,
    };
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const run = (path) =>
      spawnSync(process.execPath, [explainScript, "--root", dir, path], {
        cwd: dir,
        encoding: "utf8",
      });
    const own = run("packages/kit/src/main.ts");
    assert.equal(own.status, 0, own.stderr);
    assert.match(own.stdout, /rule: names:@gwenjs\/kit\nkind: names\nallow: @gwenjs\/only\n/);
    assert.match(
      own.stdout,
      /record: 0008 internals-docs\/adr\/0008-package-layering\.md ADR 0008 — Package layering/,
    );
    assert.doesNotMatch(own.stdout, /allow: @gwenjs\/schema\nkind: names/);
    const fallback = run("packages/math/src/main.ts");
    assert.equal(fallback.status, 0, fallback.stderr);
    assert.match(fallback.stdout, /rule: names\nkind: names\nallow: @gwenjs\/schema\n/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("A9 baseline holds the six layer names entries", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const recorded = new Map();
  for (const entry of baseline.entries) {
    if (entry.rule !== "names") continue;
    recorded.set(`${entry.file}\0${entry.to}`, entry.count);
  }
  for (const [file, to] of LAYER) {
    assert.equal(recorded.has(`${file}\0${to}`), true, `${file} ${to}`);
  }
  const measured = new Map();
  for (const item of findViolations(map, root)) {
    if (item.rule !== "names") continue;
    const key = `${item.file}\0${item.to}`;
    measured.set(key, (measured.get(key) ?? 0) + 1);
  }
  assert.deepEqual([...recorded.keys()].sort(), [...measured.keys()].sort());
  for (const [key, count] of measured) assert.equal(recorded.get(key), count, key);
});
