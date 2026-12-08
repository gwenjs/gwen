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

function pairs(findings) {
  return findings.map((item) => [item.rule, item.subject]);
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

function entry(name, extra = {}) {
  return {
    name,
    kind: "error",
    en: { cause: "Cause.", fix: "Fix." },
    fr: { cause: "Cause fr.", fix: "Fix fr." },
    ...extra,
  };
}

/** A root with one package per table, both pages with their markers, and the hand-written files. */
function fixture(root, tables, files) {
  const marks = [];
  for (const [pkg, table] of Object.entries(tables)) {
    put(root, `packages/${pkg}/errors.table.json`, `${JSON.stringify(table)}\n`);
    marks.push(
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
    for (const rel of [
      `packages/${pkg}/errors.table.json`,
      `packages/${pkg}/src/errors.generated.ts`,
    ]) {
      if (existsSync(path.join(repo, rel))) put(root, rel, readFileSync(path.join(repo, rel)));
    }
  }
  for (const rel of PAGES) put(root, rel, readFileSync(path.join(repo, rel)));
  for (const crate of readdirSync(path.join(repo, "crates"))) {
    const src = path.join(repo, "crates", crate, "src");
    if (existsSync(src)) cpSync(src, path.join(root, "crates", crate, "src"), { recursive: true });
  }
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
    assert.deepEqual([engine.status, pairs(engine.findings)], [1, [["engine", HISTORY]]]);
    editTable(root, "core", (table) => {
      delete table.knownDifferences;
    });
    assert.equal(run(root).status, 0);
    editTable(root, "physics2d", (table) => {
      table.knownDifferences = [{ name: STALE, difference: "no-fix" }];
    });
    const text = run(root);
    assert.deepEqual([text.status, pairs(text.findings)], [1, [["text", STALE]]]);
  });
});

test("emitter fails a phantom, passes reserved, literal, alias", () => {
  withRoot((root) => {
    const table = {
      prefix: "FOO",
      const: "FooErrorCodes",
      codes: [
        entry("PHANTOM"),
        entry("RESERVED", { reserved: true }),
        entry("IN_MESSAGE", { constant: false }),
        entry("BY_ALIAS"),
        entry("DIRECT"),
      ],
    };
    fixture(
      root,
      { foo: table },
      {
        "packages/foo/src/codes.ts":
          'import { FooErrorCodes } from "./errors.generated.js";\nexport const Codes = {\n  ...FooErrorCodes,\n  EXTRA: "x",\n} as const;\n',
        "packages/foo/src/use.ts":
          'import { Codes } from "./codes.js";\nimport { FooErrorCodes } from "./errors.generated.js";\nexport const a = Codes.BY_ALIAS;\nexport const b = FooErrorCodes.DIRECT;\nexport const c = new Error("Failed with FOO:IN_MESSAGE.");\n',
      },
    );
    const checked = run(root);
    assert.deepEqual([checked.status, pairs(checked.findings)], [1, [["emitter", "FOO:PHANTOM"]]]);
    editTable(root, "foo", (body) => {
      body.codes = body.codes.filter((item) => item.name !== "PHANTOM");
    });
    assert.equal(run(root, ["--write"]).status, 0);
    assert.deepEqual(pairs(run(root).findings), []);
  });
});

test("emitter ignores test and generated files", () => {
  withRoot((root) => {
    const table = {
      prefix: "FOO",
      const: "FooErrorCodes",
      codes: [entry("LIVE"), entry("TEST_ONLY"), entry("GENERATED_ONLY")],
    };
    fixture(
      root,
      { foo: table },
      {
        "packages/foo/src/use.ts":
          'import { FooErrorCodes } from "./errors.generated.js";\nexport const a = FooErrorCodes.LIVE;\n',
        "packages/foo/src/use.test.ts": 'export const t = "FOO:TEST_ONLY";\n',
        "packages/foo/src/__tests__/deep.ts": 'export const t = "FOO:TEST_ONLY";\n',
        "packages/foo/tests/use.test.ts":
          'import { FooErrorCodes } from "../src/errors.generated.js";\nexport const t = [FooErrorCodes.TEST_ONLY, "FOO:TEST_ONLY"];\n',
        "packages/foo/src/types.d.ts": 'export declare const t: "FOO:TEST_ONLY";\n',
      },
    );
    const generated = readFileSync(path.join(root, "packages/foo/src/errors.generated.ts"), "utf8");
    assert.ok(generated.includes('"FOO:GENERATED_ONLY"'));
    const checked = run(root);
    assert.equal(checked.status, 1);
    assert.deepEqual(pairs(checked.findings), [
      ["emitter", "FOO:GENERATED_ONLY"],
      ["emitter", "FOO:TEST_ONLY"],
    ]);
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
    fixture(
      root,
      { alpha, beta },
      {
        "packages/alpha/src/use.ts": [
          'import { AlphaErrorCodes } from "./errors.generated.js";',
          "export const a = AlphaErrorCodes.SAME;",
          'export const b = "ALPHA:FOO_BAR";',
          'export const c = "XALPHA:BAR";',
          "export const d = AlphaErrorCodes.ShortKey;",
          "export const e = AlphaErrorCodes.NAME_ONLY;",
          "",
        ].join("\n"),
        "packages/beta/src/use.ts": "export const unrelated = 1;\n",
      },
    );
    const checked = run(root);
    assert.equal(checked.status, 1);
    assert.deepEqual(pairs(checked.findings), [
      ["emitter", "ALPHA:BAR"],
      ["emitter", "ALPHA:FOO"],
      ["emitter", "ALPHA:NAME_ONLY"],
      ["emitter", "BETA:SAME"],
    ]);
  });
});
