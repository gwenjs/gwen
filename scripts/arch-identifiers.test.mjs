import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findViolations } from "./arch-check.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const checkScript = join(root, "scripts/arch-check.mjs");
const CORE = "@gwenjs/core";
const RULE = "identifiers:@gwenjs/core";
const FIX = "name the feature without the physics word; physics lives in its own package";
const LAST = "export const physicsSentinel = 1;\n";
function git(cwd, args) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}
function withRepo(files, fn) {
  const dir = join(tmpdir(), `arch-ident-${process.pid}-${Math.random().toString(16).slice(2)}`);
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
    kind: "identifiers",
    from: CORE,
    words: ["physics", "Physics"],
    allow: ["physicsHz"],
    record: "0008",
    fix: FIX,
    ...extra,
  };
}
function mapOf(rules) {
  const units = [{ id: CORE, kind: "package", path: "packages/core", role: "core" }];
  return { units, rules };
}
function tree(files, map = mapOf([rule()])) {
  return {
    "packages/core/package.json": `${JSON.stringify({ name: CORE })}\n`,
    "architecture/map.json": `${JSON.stringify(map)}\n`,
    "architecture/baseline.json": `${JSON.stringify({ entries: [] })}\n`,
    ...files,
  };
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
function named(dir) {
  return findViolations(JSON.parse(readFileSync(join(dir, "architecture/map.json"), "utf8")), dir)
    .filter((item) => item.rule === RULE)
    .map((item) => [item.file, item.specifier]);
}
test("a core src file that declares a physics type exits non-zero and prints the rule id and the file path", () => {
  const files = tree({ "packages/core/src/a.ts": "export interface PhysicsWorld { x: number }\n" });
  withRepo(files, (dir) => {
    const result = check(dir);
    assert.equal(result.code, 1);
    assert.match(result.stdout, /^identifiers:@gwenjs\/core\npackages\/core\/src\/a\.ts:1\n/);
    assert.match(result.stdout, /\nPhysicsWorld\n/);
    assert.match(result.stdout, /\nallowed: physicsHz\n/);
    assert.ok(result.stdout.includes(FIX));
  });
});
test("two files are both named", () => {
  const files = tree({
    "packages/core/src/a.ts": "export type PhysicsA = number;\n",
    "packages/core/src/deep/b.ts": "export function usePhysicsB() {}\n",
  });
  withRepo(files, (dir) => {
    const result = check(dir);
    assert.equal(result.code, 1);
    assert.match(result.stdout, /packages\/core\/src\/a\.ts:1\n/);
    assert.match(result.stdout, /packages\/core\/src\/deep\/b\.ts:1\n/);
    assert.deepEqual(named(dir), [
      ["packages/core/src/a.ts", "PhysicsA"],
      ["packages/core/src/deep/b.ts", "usePhysicsB"],
    ]);
  });
});
test("zero violation exits 0", () => {
  const clean = tree({ "packages/core/src/a.ts": "export const speed = 1;\n" });
  withRepo(clean, (dir) => {
    const result = check(dir);
    assert.equal(result.code, 0);
    assert.equal(result.stdout, "arch-check: ok\n");
  });
  const dirty = tree({
    "packages/core/src/a.ts": "export const speed = 1;\nconst physicsX = 2;\n",
  });
  withRepo(dirty, (dir) => {
    assert.equal(check(dir).code, 1);
  });
});
test("physicsHz passes through allow", () => {
  const body = "export const physicsHz = 60;\nexport const o = { physicsHz: 30 };\n" + LAST;
  withRepo(tree({ "packages/core/src/a.ts": body }), (dir) => {
    assert.deepEqual(named(dir), [["packages/core/src/a.ts", "physicsSentinel"]]);
  });
  const bare = mapOf([rule({ allow: [] })]);
  withRepo(tree({ "packages/core/src/a.ts": "export const physicsHz = 60;\n" }, bare), (dir) => {
    assert.deepEqual(named(dir), [["packages/core/src/a.ts", "physicsHz"]]);
  });
});
test("allow is exact: physicsHzMax and myphysicsHz are refused", () => {
  const body =
    "export const physicsHzMax = 1;\nexport const myphysicsHz = 2;\nlet physicsHz = 3;\n";
  withRepo(tree({ "packages/core/src/a.ts": body }), (dir) => {
    assert.deepEqual(named(dir), [
      ["packages/core/src/a.ts", "physicsHzMax"],
      ["packages/core/src/a.ts", "myphysicsHz"],
    ]);
  });
});
test("a comment or a string holding the word passes", () => {
  const body = [
    "// physics lives in @gwenjs/physics2d",
    "/* Physics2D bridge */",
    "/** @see PhysicsWorld */",
    'export const a = "physics2d";',
    "export const b = 'Physics3D';",
    "export const c = `physics ${1} Physics`;",
    'export const d = `x${"Physics"}y`;',
    LAST,
  ].join("\n");
  withRepo(tree({ "packages/core/src/a.ts": body }), (dir) => {
    assert.deepEqual(named(dir), [["packages/core/src/a.ts", "physicsSentinel"]]);
  });
});
test("useTransform3D, Transform3DHandle and Vector2D pass", () => {
  const body = [
    "export function useTransform3D() {}",
    "export interface Transform3DHandle {}",
    "export type Vector2D = [number, number];",
    LAST,
  ].join("\n");
  withRepo(tree({ "packages/core/src/a.ts": body }), (dir) => {
    assert.deepEqual(named(dir), [["packages/core/src/a.ts", "physicsSentinel"]]);
  });
});
test("a name in src/**/x.test.ts is not scanned, in a src/testing helper it is", () => {
  const body = "export const PhysicsThing = 1;\n";
  const files = tree({
    "packages/core/src/deep/x.test.ts": body,
    "packages/core/src/testing/h.ts": body,
  });
  withRepo(files, (dir) => {
    assert.deepEqual(named(dir), [["packages/core/src/testing/h.ts", "PhysicsThing"]]);
  });
});
test("the repository map holds the rule for @gwenjs/core with zero baseline row", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const found = map.rules.filter((item) => item.kind === "identifiers" && item.from === CORE);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].words, ["physics", "Physics"]);
  assert.deepEqual(found[0].allow, ["physicsHz"]);
  const rows = baseline.entries.filter(
    (entry) =>
      entry.rule === found[0].id ||
      /integration-wasm\/physics[23]d-export-inventory\.test\.ts$/.test(entry.file),
  );
  assert.deepEqual(rows, []);
  assert.deepEqual(
    findViolations(map, root).filter((item) => item.rule === found[0].id),
    [],
  );
});
test("a malformed identifiers rule exits 1 with its id and message", () => {
  const rules = [
    rule({ id: "empty", words: [] }),
    rule({ id: "blank", words: [""] }),
    rule({ id: "mixed", words: ["physics", ""] }),
    rule({ id: "scalar", words: "physics" }),
    rule({ id: "unit", from: "@gwenjs/nope" }),
    rule({ id: "nofrom", from: undefined }),
    rule({ id: "nofix", fix: undefined }),
    rule({ id: "norecord", record: undefined }),
  ];
  withRepo(tree({ "packages/core/src/a.ts": "export const speed = 1;\n" }, mapOf(rules)), (dir) => {
    const result = check(dir);
    assert.equal(result.code, 1);
    for (const id of ["empty", "blank", "mixed", "scalar"])
      assert.match(
        result.stdout,
        new RegExp(`^${id}: words must hold at least one non-empty string$`, "m"),
      );
    for (const id of ["unit", "nofrom"])
      assert.match(result.stdout, new RegExp(`^${id}: from names no unit$`, "m"));
    for (const id of ["nofix", "norecord"])
      assert.match(result.stdout, new RegExp(`^${id}: record and fix are required$`, "m"));
  });
});
