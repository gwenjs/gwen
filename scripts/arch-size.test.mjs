import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts/arch-check.mjs");
const MAX = 500;
const OK = "arch-check: ok\n";
const FIX = "split the file by responsibility";
const TS = "packages/p/src/big.ts";
const RS = "crates/c/src/big.rs";

function gitEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv() });
  if ((result.status ?? 1) !== 0) throw new Error(result.stderr || "git failed");
}

function sizeRule(id) {
  return { id, kind: "size", max: MAX, record: "0010", fix: FIX };
}

const MAP = {
  units: [
    { id: "@gwenjs/p", kind: "package", path: "packages/p", role: "tooling" },
    { id: "c", kind: "crate", path: "crates/c", role: "core" },
  ],
  rules: [sizeRule("size:rust"), sizeRule("size:ts")],
};

function entry(file, count) {
  const unit = file.endsWith(".rs") ? "c" : "@gwenjs/p";
  const rule = file.endsWith(".rs") ? "size:rust" : "size:ts";
  return { rule, file, to: unit, from: unit, count, ticket: "#759", reason: "test" };
}

/** Writes `files` in a fresh git tree, stages all but `untracked`, runs the real command. */
function run(files, entries = [], untracked = []) {
  const dir = mkdtempSync(join(tmpdir(), "arch-size-"));
  try {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    git(dir, ["init", "-b", "main"]);
    git(dir, ["add", "--", ...Object.keys(files).filter((rel) => !untracked.includes(rel))]);
    writeFileSync(join(dir, "map.json"), `${JSON.stringify(MAP)}\n`);
    writeFileSync(join(dir, "baseline.json"), `${JSON.stringify({ entries })}\n`);
    const args = [script, "--map", "map.json", "--baseline", "baseline.json", "--root", dir];
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: gitEnv() });
    return { status: result.status, stdout: result.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function lines(count, make) {
  return Array.from({ length: count }, (_, at) => make(at)).join("\n");
}

const ts = (count) => `${lines(count, (at) => `export const v${at} = ${at};`)}\n`;
const rs = (count) => `${lines(count, (at) => `pub fn f${at}() {}`)}\n`;
const tests = (count) => `mod tests {\n${lines(count, (at) => `    fn t${at}() {}`)}\n}\n`;

function line(file, size, hint) {
  return `${file}: ${size} code lines, ceiling ${MAX}: ${hint}\n`;
}

const over = (file, size) => line(file, size, `no record: ${FIX}`);
const lower = (file, size) => line(file, size, `lower the record to ${size}`);
const remove = (file, size) => line(file, size, "remove the record");

test("S1 above the ceiling fails with path, size, ceiling", () => {
  const result = run({ [TS]: ts(MAX + 1) });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, over(TS, MAX + 1));
  for (const file of ["packages/p/src/a.tsx", "packages/p/src/a.mts", "packages/p/src/a.cts"]) {
    assert.deepEqual(run({ [file]: ts(MAX + 1) }), { status: 1, stdout: over(file, MAX + 1) });
  }
  assert.deepEqual(run({ [RS]: rs(MAX + 1) }), { status: 1, stdout: over(RS, MAX + 1) });
});

test("S2 max passes, rs and tsx, two files listed, no source", () => {
  assert.deepEqual(run({ [TS]: ts(MAX) }), { status: 0, stdout: OK });
  assert.deepEqual(run({ [RS]: rs(MAX) }), { status: 0, stdout: OK });
  assert.deepEqual(run({ "packages/p/src/big.tsx": ts(MAX) }), { status: 0, stdout: OK });
  const both = run({ [TS]: ts(MAX + 1), [RS]: rs(MAX + 2) });
  assert.equal(both.status, 1);
  assert.equal(both.stdout, over(RS, MAX + 2) + over(TS, MAX + 1));
  assert.deepEqual(run({ "README.md": "none\n" }), { status: 0, stdout: OK });
});

test("S3 paths outside crates and packages src, untracked files, pass", () => {
  const big = ts(MAX + 1);
  const outside = {
    "examples/big.ts": big,
    "scripts/big.ts": big,
    "packages/p/tests/big.ts": big,
    "packages/p/lib/big.ts": big,
    "crates/c/benches/big.rs": rs(MAX + 1),
  };
  assert.deepEqual(run(outside), { status: 0, stdout: OK });
  const hidden = "packages/p/src/hidden.ts";
  assert.deepEqual(run({ [hidden]: big }, [], [hidden]), { status: 0, stdout: OK });
  assert.deepEqual(run({ [hidden]: big }), { status: 1, stdout: over(hidden, MAX + 1) });
});

test("S4 block comments and blank lines drop, trailing comment counts", () => {
  const noise = [
    "",
    "   ",
    "// line comment",
    "/// doc comment",
    "//! inner doc",
    "/* one line */",
    "/*",
    " * several lines",
    " */",
    "/**",
    " * jsdoc",
    " */",
    "   /* indented */   ",
  ].join("\n");
  const code = lines(MAX, (at) =>
    at === 10 ? 'export const s = "/* not a comment";' : `export const v${at} = ${at};`,
  );
  assert.deepEqual(run({ [TS]: `${noise}\n${code}\n${noise}\n` }), { status: 0, stdout: OK });
  const tail = [
    "export const t = 1; // tail",
    "/* c */ export const t = 1;",
    "/* c\n*/ export const t = 1;",
  ];
  for (const extra of tail) {
    const result = run({ [TS]: `${noise}\n${code}\n${extra}\n` });
    assert.deepEqual(result, { status: 1, stdout: over(TS, MAX + 1) });
  }
  const nested = `/* outer /* inner */ still comment */\n${rs(MAX)}`;
  assert.deepEqual(run({ [RS]: nested }), { status: 0, stdout: OK });
});

test("S5 a recorded file that grows or shrinks fails, twice the same", () => {
  const recorded = 520;
  const grown = run({ [TS]: ts(recorded + 1) }, [entry(TS, recorded)]);
  assert.equal(grown.status, 1);
  assert.equal(grown.stdout, line(TS, recorded + 1, `grew past the record ${recorded}`));
  const shrunk = run({ [TS]: ts(recorded - 1) }, [entry(TS, recorded)]);
  assert.equal(shrunk.status, 1);
  assert.equal(shrunk.stdout, lower(TS, recorded - 1));
  assert.deepEqual(run({ [TS]: ts(recorded - 1) }, [entry(TS, recorded)]), shrunk);
  assert.deepEqual(run({ [TS]: ts(recorded) }, [entry(TS, recorded)]), { status: 0, stdout: OK });
  assert.deepEqual(run({ [RS]: rs(recorded) }, [entry(RS, recorded)]), { status: 0, stdout: OK });
});

test("S6 a recorded file at max or deleted asks to remove the record", () => {
  const atMax = run({ [TS]: ts(MAX) }, [entry(TS, 520)]);
  assert.deepEqual(atMax, { status: 1, stdout: remove(TS, MAX) });
  const below = run({ [RS]: rs(MAX - 1) }, [entry(RS, 520)]);
  assert.deepEqual(below, { status: 1, stdout: remove(RS, MAX - 1) });
  const gone = run({ "README.md": "none\n" }, [entry(TS, 520)]);
  assert.deepEqual(gone, { status: 1, stdout: remove(TS, 0) });
});

test("S7 generated and test files are not checked", () => {
  const gen = "packages/p/src/gen.ts";
  const files = {
    ".gitattributes": `${gen} generated\n`,
    [gen]: ts(MAX + 1),
    "packages/p/src/a.test.ts": ts(MAX + 1),
    "crates/c/src/a_tests.rs": rs(MAX + 1),
    "crates/c/src/a_test.rs": rs(MAX + 1),
    "crates/c/tests/a.rs": rs(MAX + 1),
  };
  assert.deepEqual(run(files), { status: 0, stdout: OK });
  const plain = { ...files, ".gitattributes": "\n" };
  assert.deepEqual(run(plain), { status: 1, stdout: over(gen, MAX + 1) });
});

const gate = (attribute) => `${attribute}\n${tests(100)}`;

test("S8 cfg test items drop, not(test) and any(test) count", () => {
  const base = rs(MAX);
  const ok = { status: 0, stdout: OK };
  assert.deepEqual(run({ [RS]: base + gate("#[cfg(test)]") }), ok);
  assert.deepEqual(run({ [RS]: base + gate('#[cfg(all(test, target_arch = "wasm32"))]') }), ok);
  assert.deepEqual(run({ [RS]: base + "#[cfg(test)]\nconst A: u32 = 1;\n" }), ok);
  assert.deepEqual(run({ [RS]: `${gate("#[cfg(test)]")}${base}` }), ok);
  const size = (extra) => ({ status: 1, stdout: over(RS, MAX + extra) });
  assert.deepEqual(run({ [RS]: base + tests(100) }), size(102));
  assert.deepEqual(run({ [RS]: base + gate("#[cfg(not(test))]") }), size(103));
  assert.deepEqual(run({ [RS]: base + gate("#[cfg(any(test, unix))]") }), size(103));
  assert.deepEqual(run({ [RS]: base + gate('#[cfg(feature = "a")]') }), size(103));
  assert.deepEqual(run({ [RS]: `${base}#[cfg(not(test))]\nfn a() {}\n` }), size(2));
  assert.deepEqual(run({ [RS]: `${base}fn a() {}\n` }), size(1));
});

test("S9 stacked attributes, string braces and a middle block", () => {
  const ok = { status: 0, stdout: OK };
  const stacked =
    "#[cfg(test)]\n#[allow(dead_code)]\n/// doc\nfn t() -> [u8; 2] {\n    [0; 2]\n}\n";
  assert.deepEqual(run({ [RS]: rs(MAX) + stacked }), ok);
  assert.deepEqual(run({ [RS]: `${stacked}${rs(MAX)}` }), ok);
  const braces =
    "#[cfg(test)]\nmod t {\n    const S: &str = \"}\";\n    const C: char = '}';\n    fn z() -> [u8; 2] {\n        [0; 2]\n    }\n}\n";
  assert.deepEqual(run({ [RS]: `${braces}${rs(MAX)}` }), ok);
  assert.deepEqual(run({ [RS]: `${braces}${rs(MAX + 1)}` }), {
    status: 1,
    stdout: over(RS, MAX + 1),
  });
  const middle = `${rs(250)}${gate("#[cfg(test)]")}${rs(250)}`;
  assert.deepEqual(run({ [RS]: middle }), ok);
  assert.deepEqual(run({ [RS]: `${middle}pub fn extra() {}\n` }), {
    status: 1,
    stdout: over(RS, MAX + 1),
  });
});

test("S10 the map holds the two size rules with record 0010", () => {
  const map = JSON.parse(readFileSync(join(root, "architecture/map.json"), "utf8"));
  const rules = map.rules.filter((rule) => rule.kind === "size");
  assert.deepEqual(
    rules.map((rule) => [rule.id, rule.max, rule.record]),
    [
      ["size:rust", MAX, "0010"],
      ["size:ts", MAX, "0010"],
    ],
  );
  for (const rule of rules) assert.ok(rule.fix.length > 0, rule.id);
  const records = readdirSync(join(root, "internals-docs/adr")).filter((name) =>
    name.startsWith("0010-"),
  );
  assert.equal(records.length, 1);
});

test("S11 the real repo passes and entries equal the measured size", () => {
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const sized = baseline.entries.filter((item) => item.rule.startsWith("size:"));
  assert.ok(sized.length > 0, "the baseline records the oversized files");
  const splitBy = {
    "packages/core/src/bridge/wasm-bridge.ts": "#1137",
  };
  for (const item of sized) {
    assert.equal(item.ticket, splitBy[item.file] ?? "#759", item.file);
    assert.ok(item.reason.length > 0, item.file);
    assert.ok(item.count > MAX, item.file);
  }
  assert.ok(sized.every((item) => item.file !== "crates/gwen-core/src/bindings.rs"));
  const args = [
    script,
    "--map",
    "architecture/map.json",
    "--baseline",
    "architecture/baseline.json",
  ];
  const result = spawnSync(process.execPath, [...args, "--root", "."], {
    cwd: root,
    encoding: "utf8",
    env: gitEnv(),
  });
  assert.equal(result.stdout, OK);
  assert.equal(result.status, 0);
});

test("S12 the surface-ceiling test, helpers and share files are gone", () => {
  const dir = join(root, "crates/gwen-core/tests");
  const text = readFileSync(join(dir, "module_direction.rs"), "utf8");
  const removed = [
    "fn surface_ceiling_holds_day_one_shares",
    "fn code_line_numbers",
    "fn code_lines",
    "fn ceiling_failure",
    "fn item_end",
    "fn requires_test",
    "mod share_",
    "surface-ceiling",
  ];
  for (const name of removed) assert.equal(text.includes(name), false, name);
  for (const name of ["fn is_comment", "fn code_part"])
    assert.equal(text.includes(name), true, name);
  for (const name of ["owner_758", "owner_786", "owner_787", "owner_788"])
    assert.equal(text.includes(`mod ${name};`), true, name);
  const shares = readdirSync(join(dir, "module_direction")).filter((name) =>
    name.startsWith("share_"),
  );
  assert.deepEqual(shares, []);
  assert.equal(existsSync(join(dir, "module_direction/share_bulk_test.rs")), false);
});

test("S12 the wasm-bridge size row cites #1137 and its hot path", () => {
  const baseline = JSON.parse(readFileSync(join(root, "architecture/baseline.json"), "utf8"));
  const rows = baseline.entries.filter(
    (item) => item.rule === "size:ts" && item.file === "packages/core/src/bridge/wasm-bridge.ts",
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ticket, "#1137");
  assert.match(rows[0].reason, /hot path/);
  assert.doesNotMatch(rows[0].reason, /#825/);
});
