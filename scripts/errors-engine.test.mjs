import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/errors-table.mjs");
const scratch = process.env.TMPDIR ?? tmpdir();
const WRITE = "node scripts/errors-table.mjs --write";

function writeCmd(pkg) {
  return pkg === undefined ? WRITE : `${WRITE} --package ${pkg}`;
}
function texts() {
  return { en: { cause: "Cause.", fix: "Fix." }, fr: { cause: "Cause fr.", fix: "Fix fr." } };
}
function entry(name, extra = {}) {
  return { name, kind: "error", ...texts(), ...extra };
}
function table(prefix, codes, known) {
  const body = { prefix, const: "Codes", codes };
  if (known !== undefined) body.knownDifferences = known;
  return body;
}
function engineResult(code, pkg) {
  return { pass: false, findings: [{ rule: "engine", subject: code, command: writeCmd(pkg) }] };
}
function setup(tables, files) {
  const root = mkdtempSync(path.join(scratch, "errors-engine-"));
  const sections = [];
  for (const [dir, body] of Object.entries(tables)) {
    const folder = path.join(root, "packages", dir);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "errors.table.json"), `${JSON.stringify(body)}\n`);
    const open = `<!-- errors-table:start ${body.prefix} | ${WRITE} -->`;
    const close = `<!-- errors-table:end ${body.prefix} -->`;
    sections.push(`## @gwenjs/${dir}\n\n${open}\n${close}\n`);
  }
  if (sections.length > 0) {
    const page = `${sections.join("\n")}\n`;
    for (const rel of ["docs/api/errors.md", "docs/fr/api/errors.md"]) {
      const file = path.join(root, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, page);
    }
  }
  for (const [rel, text] of Object.entries(files ?? {})) {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}
function run(root, args) {
  return spawnSync(process.execPath, [script, ...args, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
}
function parsed(result) {
  const line = (result.stdout ?? "").trim();
  if (line === "") return null;
  try {
    const value = JSON.parse(line);
    if (typeof value !== "object" || value === null) return null;
    return value;
  } catch {
    return null;
  }
}
function check(tables, files, args = ["--check"]) {
  const root = setup(tables, files);
  try {
    return run(root, args);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function assertEngine(tables, files, code, args) {
  const result = check(tables, files, args);
  assert.deepEqual(
    parsed(result),
    engineResult(
      code,
      args?.includes("--package") ? args[args.indexOf("--package") + 1] : undefined,
    ),
  );
  assert.equal(result.status, 1);
}

test("engine: literal not marked fails", () => {
  assertEngine(
    { core: table("CORE", [entry("KEPT", { engine: true })]) },
    { "crates/demo/src/lib.rs": '"CORE:KEPT"\n"CORE:EXTRA"\n' },
    "CORE:EXTRA",
  );
});

test("engine: nested src folder is walked", () => {
  assertEngine(
    { core: table("CORE", []) },
    { "crates/demo/src/a/b/mod.rs": '"CORE:NESTED"\n' },
    "CORE:NESTED",
  );
});

test("engine: digit prefix is matched", () => {
  assertEngine(
    { p2: table("PHYSICS2D", []) },
    { "crates/demo/src/lib.rs": '"PHYSICS2D:ORPHAN"\n' },
    "PHYSICS2D:ORPHAN",
  );
});

test("engine: marked entry without literal fails", () => {
  assertEngine({ core: table("CORE", [entry("GONE", { engine: true })]) }, {}, "CORE:GONE");
});

test("engine: comments are ignored", () => {
  const src = [
    '// "CORE:LINE"',
    '/// "CORE:DOC"',
    '//! "CORE:INNER"',
    '/* "CORE:BLOCK" */',
    '"CORE:REAL"',
  ].join("\n");
  assertEngine({ core: table("CORE", []) }, { "crates/demo/src/lib.rs": `${src}\n` }, "CORE:REAL");
});

test("engine: tests tree is ignored", () => {
  assertEngine(
    { core: table("CORE", []) },
    {
      "crates/demo/tests/t.rs": '"CORE:TEST"\n',
      "crates/demo/src/lib.rs": '"CORE:REAL"\n',
    },
    "CORE:REAL",
  );
});

test("engine: literal after a string with slashes is found", () => {
  assertEngine(
    { core: table("CORE", []) },
    { "crates/demo/src/lib.rs": '"http://keep" "CORE:AFTER"\n' },
    "CORE:AFTER",
  );
});

test("engine: engine-only is accepted", () => {
  assertEngine(
    { core: table("CORE", [], [{ name: "CORE:ONLY", difference: "engine-only" }]) },
    { "crates/demo/src/lib.rs": '"CORE:ONLY"\n"CORE:EXTRA"\n' },
    "CORE:EXTRA",
  );
});

test("engine: stale engine-only fails when literal is gone", () => {
  assertEngine(
    { core: table("CORE", [], [{ name: "CORE:ONLY", difference: "engine-only" }]) },
    {},
    "CORE:ONLY",
  );
});

test("engine: stale engine-only fails when entry is marked", () => {
  assertEngine(
    {
      core: table(
        "CORE",
        [entry("ONLY", { engine: true })],
        [{ name: "CORE:ONLY", difference: "engine-only" }],
      ),
    },
    { "crates/demo/src/lib.rs": '"CORE:ONLY"\n' },
    "CORE:ONLY",
  );
});

test("engine: zero codes and no crate pass, one literal fails", () => {
  const root = setup({ core: table("CORE", []) });
  try {
    assert.equal(existsSync(path.join(root, "crates")), false);
    const wrote = run(root, ["--write"]);
    assert.equal(wrote.status, 0);
    const checked = run(root, ["--check"]);
    assert.deepEqual(parsed(checked), { pass: true, findings: [] });
    assert.equal(checked.status, 0);
    const file = path.join(root, "crates", "demo", "src", "lib.rs");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '"CORE:ONE"\n');
    const failed = run(root, ["--check"]);
    assert.deepEqual(parsed(failed), engineResult("CORE:ONE"));
    assert.equal(failed.status, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("engine: two crates feed one prefix", () => {
  assertEngine(
    { core: table("CORE", [entry("ONE", { engine: true }), entry("TWO", { engine: true })]) },
    {
      "crates/left/src/lib.rs": '"CORE:ONE"\n',
      "crates/right/src/nested/lib.rs": '"CORE:TWO"\n"CORE:EXTRA"\n',
    },
    "CORE:EXTRA",
  );
});

test("engine: prefix without table is not checked", () => {
  assertEngine(
    { core: table("CORE", []) },
    { "crates/demo/src/lib.rs": '"NOPE:GHOST"\n"CORE:REAL"\n' },
    "CORE:REAL",
  );
});

test("engine: --package limits the rule", () => {
  assertEngine(
    { core: table("CORE", []), phys: table("PHYSICS2D", []) },
    { "crates/demo/src/lib.rs": '"CORE:REAL"\n"PHYSICS2D:OTHER"\n' },
    "CORE:REAL",
    ["--check", "--package", "core"],
  );
});

test("engine: same literal twice counts once", () => {
  assertEngine(
    { core: table("CORE", []) },
    {
      "crates/a/src/lib.rs": '"CORE:DUP"\n"CORE:DUP"\n',
      "crates/b/src/lib.rs": '"CORE:DUP"\n',
    },
    "CORE:DUP",
  );
});

test("engine: write fails and writes nothing", () => {
  const root = setup({ core: table("CORE", [entry("GONE", { engine: true })]) });
  try {
    const en = readFileSync(path.join(root, "docs/api/errors.md"), "utf8");
    const fr = readFileSync(path.join(root, "docs/fr/api/errors.md"), "utf8");
    const result = run(root, ["--write", "--package", "core"]);
    assert.deepEqual(parsed(result), engineResult("CORE:GONE", "core"));
    assert.equal(result.status, 1);
    assert.equal(existsSync(path.join(root, "packages/core/src/errors.generated.ts")), false);
    assert.equal(readFileSync(path.join(root, "docs/api/errors.md"), "utf8"), en);
    assert.equal(readFileSync(path.join(root, "docs/fr/api/errors.md"), "utf8"), fr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
