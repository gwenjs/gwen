import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repo, "scripts/errors-table.mjs");
const scratch = process.env.TMPDIR ?? tmpdir();
const PAGES = ["docs/api/errors.md", "docs/fr/api/errors.md"];
const HISTORY = "CORE:HISTORY_BUFFERS_UNAVAILABLE";
const STALE = "PHYSICS2D:STALE_BODY_HANDLE";
function run(root, args = ["--check"]) {
  const result = spawnSync(process.execPath, [script, ...args, "--root", root], {
    cwd: repo,
    encoding: "utf8",
  });
  const out = result.stdout.trim();
  const parsed = out === "" ? { findings: [] } : JSON.parse(out);
  return { status: result.status, findings: parsed.findings, stderr: result.stderr };
}
/** Each finding as `rule subject`. */
function pairs(findings) {
  return findings.map((item) => `${item.rule} ${item.subject}`);
}
function withRoot(body) {
  const root = mkdtempSync(path.join(scratch, "errors-emitter-"));
  try {
    body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function put(root, rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
}
function copy(root, rel) {
  put(root, rel, readFileSync(path.join(repo, rel)));
}
const TEXT = { en: { cause: "C.", fix: "F." }, fr: { cause: "C fr.", fix: "F fr." } };
function entry(name, extra = {}) {
  return { name, kind: "error", ...TEXT, ...extra };
}
/** A root with one package per table, both pages with their markers, and the hand-written files. */
function fixture(root, tables, files) {
  const marks = [];
  for (const [pkg, table] of Object.entries(tables)) {
    put(root, `packages/${pkg}/errors.table.json`, `${JSON.stringify(table)}\n`);
    marks.push(
      `## @gwenjs/${pkg}`,
      `<!-- errors-table:start ${table.prefix} | node scripts/errors-table.mjs --write -->`,
      `<!-- errors-table:end ${table.prefix} -->`,
    );
  }
  for (const rel of PAGES) put(root, rel, `# Errors\n\n${marks.join("\n")}\n`);
  for (const [rel, text] of Object.entries(files)) put(root, rel, text);
  const written = run(root, ["--write"]);
  assert.equal(written.status, 0, written.stderr);
}
/** Copy of the repo tables, generated files, pages and engine sources; no hand-written source. */
function copyRepo(root) {
  for (const pkg of readdirSync(path.join(repo, "packages"))) {
    const own = [`packages/${pkg}/errors.table.json`, `packages/${pkg}/src/errors.generated.ts`];
    for (const rel of own) if (existsSync(path.join(repo, rel))) copy(root, rel);
    const table = path.join(repo, own[0]);
    if (!existsSync(table)) continue;
    const { emitTo: emitted = {}, shake = [] } = JSON.parse(readFileSync(table, "utf8"));
    for (const rel of Object.values(emitted)) copy(root, rel);
    for (const group of shake.filter((name) => !emitted[name])) {
      const file = group.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      copy(root, `packages/${pkg}/src/${file}.generated.ts`);
    }
  }
  for (const rel of PAGES) copy(root, rel);
  for (const crate of readdirSync(path.join(repo, "crates"))) {
    const src = path.join(repo, "crates", crate, "src");
    if (existsSync(src)) cpSync(src, path.join(root, "crates", crate, "src"), { recursive: true });
  }
}
function foo(codes) {
  return { prefix: "FOO", const: "FooErrorCodes", codes };
}
function editTable(root, pkg, edit) {
  const file = path.join(root, `packages/${pkg}/errors.table.json`);
  const table = JSON.parse(readFileSync(file, "utf8"));
  edit(table);
  writeFileSync(file, `${JSON.stringify(table)}\n`);
}
test("check passes on the repo with no known difference", () => {
  const checked = run(repo);
  assert.deepEqual([checked.status, checked.findings], [0, []]);
  const tables = readdirSync(path.join(repo, "packages"))
    .map((pkg) => path.join(repo, "packages", pkg, "errors.table.json"))
    .filter((file) => existsSync(file));
  assert.ok(tables.length > 0);
  for (const file of tables) {
    const table = JSON.parse(readFileSync(file, "utf8"));
    assert.equal("knownDifferences" in table, false, file);
  }
});
test("known difference put back fails with engine or text", () => {
  withRoot((root) => {
    copyRepo(root);
    assert.equal(run(root).status, 0);
    editTable(root, "core", (table) => {
      table.knownDifferences = [{ name: HISTORY, difference: "engine-only" }];
    });
    const engine = run(root);
    assert.deepEqual([engine.status, pairs(engine.findings)], [1, [`engine ${HISTORY}`]]);
    editTable(root, "core", (table) => {
      delete table.knownDifferences;
    });
    assert.equal(run(root).status, 0);
    editTable(root, "physics2d", (table) => {
      table.knownDifferences = [{ name: STALE, difference: "no-fix" }];
    });
    const text = run(root);
    assert.deepEqual([text.status, pairs(text.findings)], [1, [`text ${STALE}`]]);
  });
});
test("emitter fails a phantom, passes reserved, literal, alias", () => {
  withRoot((root) => {
    const names = ["PHANTOM", "BY_ALIAS", "DIRECT"].map((name) => entry(name));
    const extra = [entry("RESERVED", { reserved: true }), entry("IN_MESSAGE", { constant: false })];
    const files = {
      "packages/foo/src/codes.ts": "export const Codes = {\n  ...FooErrorCodes,\n  EXTRA: 1,\n};\n",
      "packages/foo/src/use.ts":
        'Codes.BY_ALIAS;\nFooErrorCodes.DIRECT;\nnew Error("Failed with FOO:IN_MESSAGE.");\n',
    };
    fixture(root, { foo: foo([...names, ...extra]) }, files);
    const checked = run(root);
    assert.deepEqual([checked.status, pairs(checked.findings)], [1, ["emitter FOO:PHANTOM"]]);
    editTable(root, "foo", (body) => {
      body.codes = body.codes.filter((item) => item.name !== "PHANTOM");
    });
    assert.equal(run(root, ["--write"]).status, 0);
    assert.deepEqual(pairs(run(root).findings), []);
  });
});
test("emitter ignores test and generated files", () => {
  withRoot((root) => {
    const read = 'FooErrorCodes.TEST_ONLY;\n"FOO:TEST_ONLY";\n';
    const files = { "packages/foo/src/use.ts": "FooErrorCodes.LIVE;\n" };
    for (const rel of ["src/use.test.ts", "src/__tests__/deep.ts", "tests/use.ts", "src/t.d.ts"])
      files[`packages/foo/${rel}`] = read;
    fixture(
      root,
      { foo: foo(["LIVE", "TEST_ONLY", "GENERATED_ONLY"].map((n) => entry(n))) },
      files,
    );
    const generated = readFileSync(path.join(root, "packages/foo/src/errors.generated.ts"), "utf8");
    assert.ok(generated.includes('"FOO:GENERATED_ONLY"'));
    const checked = run(root);
    const phantoms = ["emitter FOO:GENERATED_ONLY", "emitter FOO:TEST_ONLY"];
    assert.deepEqual([checked.status, pairs(checked.findings)], [1, phantoms]);
  });
});
test("emitter matches whole codes and own constant", () => {
  withRoot((root) => {
    const alpha = {
      prefix: "ALPHA",
      const: "AlphaErrorCodes",
      codes: [
        entry("SAME"),
        entry("FOO", { constant: false }),
        entry("BAR", { constant: false }),
        entry("LONG_NAME", { key: "ShortKey" }),
        entry("NAME_ONLY", { key: "OtherKey" }),
      ],
    };
    const beta = { prefix: "BETA", const: "BetaErrorCodes", codes: [entry("SAME")] };
    const reads =
      'AlphaErrorCodes.SAME;\n"ALPHA:FOO_BAR";\n"XALPHA:BAR";\nAlphaErrorCodes.ShortKey;\n';
    const files = {
      "packages/alpha/src/use.ts": `${reads}AlphaErrorCodes.NAME_ONLY;\n`,
      "packages/beta/src/use.ts": "export const unrelated = 1;\n",
    };
    fixture(root, { alpha, beta }, files);
    const checked = run(root);
    const phantoms = ["ALPHA:BAR", "ALPHA:FOO", "ALPHA:NAME_ONLY", "BETA:SAME"];
    assert.deepEqual(
      [checked.status, pairs(checked.findings)],
      [1, phantoms.map((code) => `emitter ${code}`)],
    );
  });
});

test("the emitter check skips a source file that vanished and still fails on any other read error", () => {
  withRoot((root) => {
    const alpha = { prefix: "ALPHA", const: "AlphaErrorCodes", codes: [entry("FOO")] };
    fixture(
      root,
      { alpha },
      { "packages/alpha/src/use.ts": 'AlphaErrorCodes.OTHER;\n"ALPHA:FOO";\n' },
    );
    const before = run(root);
    assert.equal(before.status, 0, before.stderr);
    const src = path.join(root, "packages/alpha/src");
    symlinkSync("missing-target.ts", path.join(src, "gone.ts"));
    const gone = run(root);
    assert.deepEqual([gone.status, gone.findings, gone.stderr], [0, before.findings, ""]);
    unlinkSync(path.join(src, "gone.ts"));
    symlinkSync("loop.ts", path.join(src, "loop.ts"));
    const loop = run(root);
    assert.notEqual(loop.status, 0);
    assert.match(loop.stderr, /ELOOP/);
  });
});
