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
const REMOVED = "packages/core/src/utils/variant-detector.ts";
const RELATIVE = { id: "relative-import", kind: "relative-import", record: "0008", fix: REL };
function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}
function tempTree(files, fn) {
  const dir = join(tmpdir(), `arch-names-${process.pid}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function withRepo(files, fn) {
  tempTree(files, (dir) => {
    git(dir, ["init", "-b", "main"]);
    git(dir, ["add", "--", ...Object.keys(files)]);
    fn(dir);
  });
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
function own(id, from, allow) {
  return { id, kind: "names", from, allow, record: "0008", fix: FIX };
}
function mapOf(ids, rules) {
  const units = ids.map((id) => ({
    id,
    kind: "package",
    path: `packages/${id.slice("@gwenjs/".length)}`,
    role: "core",
  }));
  return { units, rules: [...rules, RELATIVE] };
}
function packages(ids) {
  return Object.fromEntries(ids.map((id) => pkg(id)));
}
function quote(name) {
  return `export const name = "${name}";\n`;
}
test("A1 a schema string naming vite is one violation", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const map = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", []), wide()]);
  withRepo({ ...packages(ids), "packages/schema/src/a.ts": quote("@gwenjs/vite") }, (dir) => {
    const found = findViolations(map, dir);
    assert.equal(found.length, 1);
    assert.equal(found[0].rule, "names");
    assert.equal(found[0].file, "packages/schema/src/a.ts");
    assert.equal(found[0].line, 1);
    assert.equal(found[0].specifier, "@gwenjs/vite");
    assert.equal(found[0].to, "@gwenjs/vite");
    assert.equal(DependencyCheck(map, { entries: [] }, dir).code, 1);
  });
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
  withRepo({ ...packages(ids), "packages/schema/src/a.ts": quote("see @gwenjs/vite") }, (dir) => {
    const result = DependencyCheck(map, { entries: [] }, dir);
    assert.equal(result.code, 1);
    assert.match(result.stdout, /^names\n/);
    assert.match(result.stdout, /packages\/schema\/src\/a\.ts:1\n/);
    assert.match(result.stdout, /\n@gwenjs\/vite\n/);
    assert.match(result.stdout, /allowed: none\n/);
  });
  const open = mapOf(ids, [
    edge("@gwenjs/schema", ["@gwenjs/math"]),
    edge("@gwenjs/vite", []),
    wide(),
  ]);
  withRepo({ ...packages(ids), "packages/schema/src/a.ts": quote("@gwenjs/vite") }, (dir) => {
    assert.match(DependencyCheck(open, { entries: [] }, dir).stdout, /allowed: @gwenjs\/math\n/);
  });
});
test("A3 allowed and self names pass, own names rule and sibling are reported", () => {
  const ids = ["@gwenjs/vite", "@gwenjs/core", "@gwenjs/math", "@gwenjs/schema"];
  const map = mapOf(ids, [
    edge("@gwenjs/vite", ["@gwenjs/core"]),
    edge("@gwenjs/core", []),
    edge("@gwenjs/math", []),
    edge("@gwenjs/schema", []),
    own("names:@gwenjs/math", "@gwenjs/math", ["@gwenjs/core"]),
    wide(),
  ]);
  withRepo(
    {
      ...packages(ids),
      "packages/vite/src/ok.ts": `${quote("@gwenjs/core")}export const b = "@gwenjs/vite";\n`,
      "packages/math/src/bad.ts": `${quote("@gwenjs/core")}export const out = "@gwenjs/schema";\n`,
      "packages/schema/src/bad.ts": quote("@gwenjs/math"),
    },
    (dir) => {
      const found = findViolations(map, dir);
      assert.equal(found.length, 2);
      assert.deepEqual(
        found.map((item) => [item.rule, item.file, item.to]),
        [
          ["names:@gwenjs/math", "packages/math/src/bad.ts", "@gwenjs/schema"],
          ["names", "packages/schema/src/bad.ts", "@gwenjs/math"],
        ],
      );
      assert.deepEqual(found[0].allowed, ["@gwenjs/core"]);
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
    const named = found.filter((item) => item.rule === "names" || item.rule.startsWith("names"));
    const edges = found.filter((item) => item.rule.startsWith("edge:"));
    assert.equal(named.length, 2);
    assert.deepEqual(
      named.map((item) => [item.line, item.specifier, item.to]),
      [
        [4, "@gwenjs/vite", "@gwenjs/vite"],
        [7, "@gwenjs/other", "@gwenjs/other"],
      ],
    );
    assert.deepEqual(
      edges.map((item) => [item.line, item.specifier, item.to]),
      [
        [5, "@gwenjs/vite", "@gwenjs/vite"],
        [6, "@gwenjs/other", "@gwenjs/other"],
      ],
    );
  });
});
test("A5 baseline entry passes, count plus one fails, stale fails", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite", "@gwenjs/core"];
  const map = mapOf(ids, [...ids.map((id) => edge(id, [])), wide()]);
  const file = "packages/schema/src/a.ts";
  const hit = { rule: "names", file, to: "@gwenjs/vite", from: "@gwenjs/schema", count: 1 };
  const stale = /no longer occurs: remove it from the baseline/;
  withRepo({ ...packages(ids), [file]: quote("@gwenjs/vite") }, (dir) => {
    const ok = DependencyCheck(map, { entries: [hit] }, dir);
    assert.equal(ok.code, 0);
    assert.equal(ok.stdout, "arch-check: ok\n");
    const gone = DependencyCheck(map, { entries: [{ ...hit, to: "@gwenjs/core" }] }, dir);
    assert.equal(gone.code, 1);
    assert.match(gone.stdout, stale);
  });
  withRepo({ ...packages(ids), [file]: quote("@gwenjs/vite") + quote("@gwenjs/vite") }, (dir) => {
    const over = DependencyCheck(map, { entries: [hit] }, dir);
    assert.equal(over.code, 1);
    assert.match(over.stdout, /count 2 found, 1 recorded/);
  });
});
test("A6 map errors for names rules", () => {
  const names = (id, extra) => ({ id, kind: "names", record: "0008", fix: FIX, ...extra });
  const units = ["@gwenjs/a", "@gwenjs/b"].map((id) => ({
    id,
    kind: "package",
    path: `packages/${id.slice("@gwenjs/".length)}`,
    role: "core",
  }));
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
      RELATIVE,
    ],
  })}\n`;
  tempTree(
    {
      "architecture/map.json": body,
      "packages/a/package.json": "{}\n",
      "packages/b/package.json": "{}\n",
      "Cargo.toml": "[workspace]\nmembers = []\n",
      [ADR]: TITLE,
    },
    (dir) => {
      const result = spawnSync(process.execPath, [mapScript], { cwd: dir, encoding: "utf8" });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /rule wide-2: duplicate names rule/);
      assert.match(result.stderr, /rule same-2: duplicate names from @gwenjs\/a/);
      assert.match(result.stderr, /rule bad-from: unknown unit @gwenjs\/nope/);
      assert.match(result.stderr, /rule bad-allow: unknown unit @gwenjs\/missing/);
      assert.match(result.stderr, /rule bad-allow: names rule has scope/);
    },
  );
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const bare = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", [])]);
  withRepo({ ...packages(ids), "packages/schema/src/a.ts": quote("@gwenjs/vite") }, (dir) => {
    assert.equal(findViolations(bare, dir).length, 0);
  });
});
test("A7 test, bench, helper and generated files are skipped", () => {
  const ids = ["@gwenjs/schema", "@gwenjs/vite"];
  const map = mapOf(ids, [edge("@gwenjs/schema", []), edge("@gwenjs/vite", []), wide()]);
  const literal = quote("@gwenjs/vite");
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
  const unit = (id) => ({
    id,
    kind: "package",
    path: `packages/${id.slice("@gwenjs/".length)}`,
    role: "core",
  });
  const units = [unit("@gwenjs/kit"), unit("@gwenjs/math")];
  const rules = [
    edge("@gwenjs/kit", ["@gwenjs/schema"]),
    edge("@gwenjs/math", ["@gwenjs/schema"]),
    own("names:@gwenjs/kit", "@gwenjs/kit", ["@gwenjs/only"]),
    wide(),
    RELATIVE,
  ];
  tempTree(
    { "architecture/map.json": `${JSON.stringify({ units, rules })}\n`, [ADR]: TITLE },
    (dir) => {
      const run = (path) =>
        spawnSync(process.execPath, [explainScript, "--root", dir, path], {
          cwd: dir,
          encoding: "utf8",
        });
      const ownOut = run("packages/kit/src/main.ts");
      assert.equal(ownOut.status, 0, ownOut.stderr);
      assert.match(ownOut.stdout, /rule: names:@gwenjs\/kit\nkind: names\nallow: @gwenjs\/only\n/);
      assert.match(
        ownOut.stdout,
        /record: 0008 internals-docs\/adr\/0008-package-layering\.md ADR 0008 — Package layering/,
      );
      const fallback = run("packages/math/src/main.ts");
      assert.equal(fallback.status, 0, fallback.stderr);
      assert.match(fallback.stdout, /rule: names\nkind: names\nallow: @gwenjs\/schema\n/);
    },
  );
});
test("A9 baseline and scan hold no names entry for the removed build detector file", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const recorded = new Map();
  for (const entry of baseline.entries) {
    if (entry.rule !== "names") continue;
    recorded.set(`${entry.file}\0${entry.to}`, entry.count);
  }
  for (const key of recorded.keys()) {
    assert.equal(key.startsWith(`${REMOVED}\0`), false, key);
    assert.equal(key.startsWith("packages/schema/src/runtime-hooks.ts\0"), false, key);
  }
  const measured = new Map();
  for (const item of findViolations(map, root)) {
    if (item.rule !== "names") continue;
    const key = `${item.file}\0${item.to}`;
    measured.set(key, (measured.get(key) ?? 0) + 1);
  }
  for (const key of measured.keys()) assert.equal(key.startsWith(`${REMOVED}\0`), false, key);
  assert.deepEqual([...recorded.keys()].sort(), [...measured.keys()].sort());
  for (const [key, count] of measured) assert.equal(recorded.get(key), count, key);
});
test("A5 the baseline holds no names row", () => {
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const rows = baseline.entries.filter((entry) => entry.rule === "names");
  assert.deepEqual(
    rows.map((entry) => `${entry.file} ${entry.to}`),
    [],
  );
});
