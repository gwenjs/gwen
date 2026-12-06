import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const judgePath = join(dirname(fileURLToPath(import.meta.url)), "verify-red-judge.mjs");

/**
 * Run the judge on a head source, an optional base source and a runner report.
 *
 * @param {{ source: string, base?: string, format: string, report: string, extra?: string[] }} input
 * @returns {{ status: number | null, output: string }}
 */
function judge({ source, base, format, report, extra = [] }) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-"));
  try {
    writeFileSync(join(dir, "head.test.mjs"), source);
    writeFileSync(join(dir, "report.txt"), report);
    const args = [judgePath, "judge", "--source", join(dir, "head.test.mjs")];
    if (base !== undefined) {
      writeFileSync(join(dir, "base.test.mjs"), base);
      args.push("--base", join(dir, "base.test.mjs"));
    }
    args.push("--format", format, "--report", join(dir, "report.txt"), ...extra);
    const result = spawnSync("node", args, { encoding: "utf8" });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("judge reads TAP names with an escaped # and backslash", () => {
  const { status, output } = judge({
    source:
      "import test from 'node:test';\ntest('rejects Fixes #12 and a \\\\ slash', () => {});\n",
    format: "tap",
    report: "TAP version 13\nnot ok 1 - rejects Fixes \\#12 and a \\\\ slash\n1..1\n",
  });
  assert.equal(status, 0, output);
  assert.match(output, /FAIL rejects Fixes #12 and a \\ slash/);
});

test("judge still reads a TAP SKIP directive after an escaped #", () => {
  const { status, output } = judge({
    source: "import test from 'node:test';\ntest('issue #3', () => {});\n",
    format: "tap",
    report: "TAP version 13\nok 1 - issue \\#3 # SKIP\n1..1\n",
  });
  assert.equal(status, 1, output);
  assert.match(output, /PASS issue #3/);
});

test("judge rejects a new name that the runner never reported", () => {
  const kept = "import test from 'node:test';\ntest('kept', () => {});\n";
  const { status, output } = judge({
    source: `${kept}if (process.env.NEVER) test('new one', () => {});\n`,
    base: kept,
    format: "tap",
    report: "TAP version 13\nnot ok 1 - kept\n1..1\n",
  });
  assert.equal(status, 1, output);
  assert.match(output, /ABSENT new one/);
});

/**
 * @param {{ ancestorTitles: string[], title: string, status: string }[]} assertions
 * @returns {string}
 */
function vitestReport(assertions) {
  return JSON.stringify({
    testResults: [
      {
        name: "/repo/x.test.ts",
        status: "failed",
        message: "",
        assertionResults: assertions.map((a) => ({
          ...a,
          fullName: [...a.ancestorTitles, a.title].join(" "),
        })),
      },
    ],
  });
}

test("judge reads nested node:test subtests by their describe path", () => {
  const { status, output } = judge({
    source: [
      "import { describe, it } from 'node:test';",
      "describe('outer', () => {",
      "  describe('inner', () => {",
      "    it('deep', () => {});",
      "  });",
      "  it('flat', () => {});",
      "});",
      "",
    ].join("\n"),
    format: "tap",
    report: [
      "TAP version 13",
      "# Subtest: outer",
      "    # Subtest: inner",
      "        # Subtest: deep",
      "        not ok 1 - deep",
      "        1..1",
      "    not ok 1 - inner",
      "    # Subtest: flat",
      "    not ok 2 - flat",
      "    1..2",
      "not ok 1 - outer",
      "1..1",
      "",
    ].join("\n"),
  });
  assert.equal(status, 0, output);
  assert.match(output, /FAIL outer > inner > deep/);
  assert.match(output, /FAIL outer > flat/);
});

test("judge tells the same title apart in two describe blocks", () => {
  const base = [
    "import { describe, it } from 'vitest';",
    "describe('dev', () => { it('light rejects', () => {}); });",
    "",
  ].join("\n");
  const source = `${base}describe('prod', () => { it('light rejects', () => {}); });\n`;
  const red = judge({
    source,
    base,
    format: "vitest",
    report: vitestReport([
      { ancestorTitles: ["dev"], title: "light rejects", status: "passed" },
      { ancestorTitles: ["prod"], title: "light rejects", status: "failed" },
    ]),
  });
  assert.equal(red.status, 0, red.output);
  assert.match(red.output, /KEEP dev > light rejects/);
  assert.match(red.output, /FAIL prod > light rejects/);
  const green = judge({
    source,
    base,
    format: "vitest",
    report: vitestReport([
      { ancestorTitles: ["dev"], title: "light rejects", status: "passed" },
      { ancestorTitles: ["prod"], title: "light rejects", status: "passed" },
    ]),
  });
  assert.equal(green.status, 1, green.output);
  assert.match(green.output, /PASS prod > light rejects/);
});

/**
 * A Vitest JSON report of one file run by two projects (`dev`, `prod`): Vitest
 * lists the file once per project with the same titles.
 *
 * @param {string} dev status of the test in the dev project
 * @param {string} prod status of the test in the prod project
 * @returns {string}
 */
function twoProjectReport(dev, prod) {
  const file = (status) => ({
    name: "/repo/x.test.ts",
    status: "failed",
    message: "",
    assertionResults: [
      { ancestorTitles: ["S"], title: "dev only", fullName: "S dev only", status },
    ],
  });
  return JSON.stringify({ testResults: [file(dev), file(prod)] });
}

const devOnlySource = [
  "import { describe, it } from 'vitest';",
  "describe('S', () => { it.runIf(__GWEN_DEV__)('dev only', () => {}); });",
  "",
].join("\n");
const devOnlyBase = "import { describe, it } from 'vitest';\n";

test("judge counts a new name red when one project fails and no project passes", () => {
  /** @type {[string, string, number, RegExp][]} */
  const cases = [
    // dev-only contract: fails in dev, skipped in prod -> red
    ["failed", "skipped", 0, /FAIL S > dev only/],
    // a pass in any project still blocks
    ["failed", "passed", 1, /PASS S > dev only/],
    ["passed", "skipped", 1, /PASS S > dev only/],
    // skipped everywhere still blocks
    ["skipped", "skipped", 1, /PASS S > dev only/],
  ];
  for (const [dev, prod, status, line] of cases) {
    const result = judge({
      source: devOnlySource,
      base: devOnlyBase,
      format: "vitest",
      report: twoProjectReport(dev, prod),
    });
    assert.match(result.output, line, `dev ${dev}, prod ${prod}: ${result.output.trim()}`);
    assert.equal(result.status, status, result.output);
  }
});

test("judge matches it.each titles and judges them", () => {
  const source = [
    "import { it, expect } from 'vitest';",
    "it.each([1, 2])('adds %i', (n) => { expect(n).toBe(0); });",
    "",
  ].join("\n");
  const red = judge({
    source,
    format: "vitest",
    report: vitestReport([
      { ancestorTitles: [], title: "adds 1", status: "failed" },
      { ancestorTitles: [], title: "adds 2", status: "failed" },
    ]),
  });
  assert.equal(red.status, 0, red.output);
  assert.match(red.output, /FAIL adds %i/);
});

test("judge keeps a passing dynamic title only when the base copy has it", () => {
  const loop = [
    "import test from 'node:test';",
    "for (const n of [1]) {",
    "  test(`case ${n}`, () => {});",
    "}",
    "",
  ].join("\n");
  const source = `${loop}test('fixed', () => {});\n`;
  const report = "TAP version 13\nok 1 - case 1\nnot ok 2 - fixed\n1..2\n";
  const added = judge({ source, format: "tap", report });
  assert.equal(added.status, 1, added.output);
  assert.match(added.output, /PASS case \$\{n\}/);
  const kept = judge({ source, base: loop, format: "tap", report });
  assert.equal(kept.status, 0, kept.output);
  assert.match(kept.output, /KEEP case \$\{n\}/);
  assert.match(kept.output, /FAIL fixed/);
});

test("judge blocks a new template or variable title that passes", () => {
  const template = judge({
    source: "import test from 'node:test';\ntest(`x ${\"y\"}`, () => {});\n",
    format: "tap",
    report: "TAP version 13\nok 1 - x y\n1..1\n",
  });
  assert.equal(template.status, 1, template.output);
  assert.match(template.output, /PASS x \$\{"y"\}/);
  const variable = judge({
    source: "import test from 'node:test';\nconst n = 'from a variable';\ntest(n, () => {});\n",
    format: "tap",
    report: "TAP version 13\nok 1 - from a variable\n1..1\n",
  });
  assert.equal(variable.status, 1, variable.output);
  assert.match(variable.output, /PASS <n>/);
});

test("judge blocks a new dynamic title the runner never reported", () => {
  const { status, output } = judge({
    source:
      "import test from 'node:test';\nif (process.env.NEVER) test(`case ${1}`, () => {});\ntest('fixed', () => {});\n",
    format: "tap",
    report: "TAP version 13\nnot ok 1 - fixed\n1..1\n",
  });
  assert.equal(status, 1, output);
  assert.match(output, /ABSENT case \$\{1\}/);
});

test("judge blocks a passing runner name that is in no source", () => {
  const shapes = [
    ["import { test as check } from 'vitest';", "check('renamed', () => {});"],
    ["import { test } from 'vitest';", "const t2 = test;", "t2('aliased', () => {});"],
    [
      "import { test } from 'vitest';",
      "const myTest = test.extend({});",
      "myTest('extended', () => {});",
    ],
  ];
  const titles = ["renamed", "aliased", "extended"];
  shapes.forEach((lines, k) => {
    const title = titles[k] ?? "";
    const { status, output } = judge({
      source: `${lines.join("\n")}\n`,
      format: "vitest",
      report: vitestReport([{ ancestorTitles: [], title, status: "passed" }]),
    });
    assert.equal(status, 1, `${title}\n${output}`);
    assert.match(output, new RegExp(`PASS ${title} \\(runner name not in source\\)`));
  });
  const failed = judge({
    source: "import { test as check } from 'vitest';\ncheck('renamed', () => {});\n",
    format: "vitest",
    report: vitestReport([{ ancestorTitles: [], title: "renamed", status: "failed" }]),
  });
  assert.match(failed.output, /WARN runner name not in source: renamed/);
});

test("judge reads $0 and $1 in a test.for title as placeholders", () => {
  const { status, output } = judge({
    source: "import { test } from 'vitest';\ntest.for([[1, 2]])('for $0 and $1', () => {});\n",
    format: "vitest",
    report: vitestReport([{ ancestorTitles: [], title: "for 1 and 2", status: "failed" }]),
  });
  assert.equal(status, 0, output);
  assert.match(output, /FAIL for \$0 and \$1/);
});

test("judge warns about a runner name it cannot place instead of giving up", () => {
  const { status, output } = judge({
    source:
      "import test from 'node:test';\nconst name = 'from a variable';\ntest(name, () => {});\ntest('fixed', () => {});\n",
    format: "tap",
    report: "TAP version 13\nnot ok 1 - from a variable\nnot ok 2 - fixed\n1..2\n",
  });
  assert.equal(status, 0, output);
  assert.match(output, /FAIL fixed/);
});

const loadFailure = JSON.stringify({
  testResults: [
    {
      name: "/base/x.test.ts",
      status: "failed",
      message: "Cannot find module './lib' imported from '/base/x.test.ts'",
      assertionResults: [],
    },
  ],
});

/**
 * @param {string} dir
 * @param {string} text
 * @returns {string[]}
 */
function headReport(dir, text) {
  const file = join(dir, "head-report.txt");
  writeFileSync(file, text);
  return ["--head-report", file];
}

test("judge counts a base load failure red when the head runs the new names", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-head-"));
  try {
    const { status, output } = judge({
      source:
        "import { it } from 'vitest';\nimport { lib } from './lib';\nit('uses lib', () => {});\n",
      format: "vitest",
      report: loadFailure,
      extra: headReport(
        dir,
        vitestReport([{ ancestorTitles: [], title: "uses lib", status: "passed" }]),
      ),
    });
    assert.equal(status, 0, output);
    assert.match(output, /FAIL uses lib \(base load error: Cannot find module '\.\/lib'/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("judge asks for a head run when the base does not load", () => {
  const { status, output } = judge({
    source: "import { it } from 'vitest';\nit('uses lib', () => {});\n",
    format: "vitest",
    report: loadFailure,
  });
  assert.equal(status, 3, output);
  assert.match(output, /LOAD-ERROR Cannot find module/);
});

test("judge does not count a file that fails to load on the head too", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-head-"));
  try {
    const { status, output } = judge({
      source: "import { it } from 'vitest';\nit('needs wasm', () => {});\n",
      format: "vitest",
      report: loadFailure,
      extra: headReport(dir, loadFailure),
    });
    assert.equal(status, 2, output);
    assert.match(output, /does not load on the head either/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("judge reads a node:test load failure from the file entry", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-head-"));
  try {
    const { status, output } = judge({
      source:
        "import test from 'node:test';\nimport { x } from './lib.mjs';\ntest('uses lib', () => {});\n",
      format: "tap",
      report:
        "TAP version 13\n# Error [ERR_MODULE_NOT_FOUND]: Cannot find module\n# Subtest: dir/added.test.mjs\nnot ok 1 - dir/added.test.mjs\n1..1\n",
      extra: [
        "--file",
        "dir/added.test.mjs",
        ...headReport(dir, "TAP version 13\nok 1 - uses lib\n1..1\n"),
      ],
    });
    assert.equal(status, 0, output);
    assert.match(output, /FAIL uses lib \(base load error/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("judge still blocks a new name the head run does not report", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-head-"));
  try {
    const { status, output } = judge({
      source:
        "import { it } from 'vitest';\nit('uses lib', () => {});\nif (process.env.NEVER) it('hidden', () => {});\n",
      format: "vitest",
      report: loadFailure,
      extra: headReport(
        dir,
        vitestReport([{ ancestorTitles: [], title: "uses lib", status: "passed" }]),
      ),
    });
    assert.equal(status, 1, output);
    assert.match(output, /ABSENT hidden/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("judge ignores TAP lines quoted inside a YAML diagnostic block", () => {
  const { status, output } = judge({
    source: "import test from 'node:test';\ntest('real', () => {});\n",
    format: "tap",
    report: [
      "TAP version 13",
      "not ok 1 - real",
      "  ---",
      "  error: |-",
      "    not ok 1 - quoted from a child run",
      "  ...",
      "1..1",
      "",
    ].join("\n"),
  });
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /quoted from a child run/);
});

test("judge blocks a passing name it cannot place that equals a describe path", () => {
  const source = [
    "import { describe, test as check, test } from 'vitest';",
    "check('A', () => {});",
    "describe('A', () => { test('b', () => {}); });",
    "",
  ].join("\n");
  const vitest = judge({
    source,
    base: "import { test } from 'vitest';\n",
    format: "vitest",
    report: vitestReport([
      { ancestorTitles: [], title: "A", status: "passed" },
      { ancestorTitles: ["A"], title: "b", status: "failed" },
    ]),
  });
  assert.equal(vitest.status, 1, vitest.output);
  assert.match(vitest.output, /PASS A \(runner name not in source\)/);
  const tap = judge({
    source: source.replace("'vitest'", "'node:test'"),
    base: "import test from 'node:test';\n",
    format: "tap",
    report: [
      "TAP version 13",
      "# Subtest: A",
      "ok 1 - A",
      "# Subtest: A",
      "    # Subtest: b",
      "    not ok 1 - b",
      "    1..1",
      "not ok 2 - A",
      "1..2",
      "",
    ].join("\n"),
  });
  assert.equal(tap.status, 1, tap.output);
  assert.match(tap.output, /PASS A \(runner name not in source\)/);
});

test("judge warns about a passing name built by a helper when the base run passes it too", () => {
  const base = [
    "import { test } from 'vitest';",
    "import { conformance } from './helper';",
    "conformance();",
    "test('old', () => {});",
    "",
  ].join("\n");
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-base-run-"));
  try {
    const baseRun = join(dir, "base-run.json");
    writeFileSync(
      baseRun,
      vitestReport([
        { ancestorTitles: ["conformance"], title: "shared case", status: "passed" },
        { ancestorTitles: [], title: "old", status: "passed" },
      ]),
    );
    const input = {
      source: `${base}test('new', () => { throw new Error('red'); });\n`,
      base,
      format: "vitest",
      report: vitestReport([
        { ancestorTitles: ["conformance"], title: "shared case", status: "passed" },
        { ancestorTitles: [], title: "old", status: "passed" },
        { ancestorTitles: [], title: "new", status: "failed" },
      ]),
    };
    const warned = judge({ ...input, extra: ["--base-run", baseRun] });
    assert.equal(warned.status, 0, warned.output);
    assert.match(warned.output, /WARN runner name not in source, passes in the base run: conformance > shared case/);
    assert.match(warned.output, /FAIL new/);
    writeFileSync(baseRun, vitestReport([{ ancestorTitles: [], title: "old", status: "passed" }]));
    const blocked = judge({ ...input, extra: ["--base-run", baseRun] });
    assert.equal(blocked.status, 1, blocked.output);
    assert.match(blocked.output, /PASS conformance > shared case \(runner name not in source\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("judge keeps a new wasm-only Rust test that a native run does not report", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-rs-"));
  try {
    const source = [
      "#[test]",
      "fn new_native() { assert_eq!(1, 2); }",
      "",
      "#[wasm_bindgen_test]",
      "fn new_wasm() {}",
      "",
    ].join("\n");
    writeFileSync(join(dir, "head.rs"), source);
    writeFileSync(join(dir, "base.rs"), "");
    writeFileSync(join(dir, "report.txt"), "running 1 test\ntest new_native ... FAILED\n");
    const result = spawnSync(
      "node",
      [judgePath, "judge", "--source", join(dir, "head.rs"), "--base", join(dir, "base.rs"), "--format", "cargo", "--report", join(dir, "report.txt")],
      { encoding: "utf8" },
    );
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /FAIL new_native/);
    assert.match(output, /KEEP new_wasm \(wasm-only, not run natively\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Real lines from CI run 37808189647 (PR #146, job Verify red): the
// dtolnay/rust-toolchain step sets CARGO_TERM_COLOR=always, so Cargo colors them.
const ESC = "\u001b";
const coloredCargoError = [
  `${ESC}[1m${ESC}[33mwarning${ESC}[0m: \`gwen-core\` (lib) generated 1 warning`,
  `${ESC}[1m${ESC}[91merror[E0599]${ESC}[0m${ESC}[1m: no variant named \`BufferLengthMismatch\` found for enum \`CoreError\`${ESC}[0m`,
  `   ${ESC}[1m${ESC}[94m--> ${ESC}[0mcrates/gwen-core/tests/core_errors.rs:37:20`,
  `${ESC}[1mFor more information about this error, try \`rustc --explain E0599\`.${ESC}[0m`,
  `${ESC}[1m${ESC}[91merror${ESC}[0m: could not compile \`gwen-core\` (test "core_errors") due to 3 previous errors`,
  "",
].join("\n");

test("judge reads a colored Cargo compile error as a base load failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-rs-"));
  try {
    writeFileSync(join(dir, "head.rs"), "#[test]\nfn buffer_length_mismatch() {}\n");
    writeFileSync(join(dir, "base.rs"), "");
    writeFileSync(join(dir, "report.txt"), coloredCargoError);
    writeFileSync(
      join(dir, "head-report.txt"),
      [
        "running 1 test",
        `test buffer_length_mismatch ... ${ESC}[32mok${ESC}[0m`,
        "",
        `test result: ${ESC}[32mok${ESC}[0m. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out`,
        "",
      ].join("\n"),
    );
    const args = [judgePath, "judge", "--source", join(dir, "head.rs"), "--base", join(dir, "base.rs"), "--format", "cargo"];
    const asked = spawnSync("node", [...args, "--report", join(dir, "report.txt")], { encoding: "utf8" });
    const askedOutput = `${asked.stdout}\n${asked.stderr}`;
    assert.equal(asked.status, 3, askedOutput);
    assert.match(askedOutput, /LOAD-ERROR error\[E0599\]: no variant named `BufferLengthMismatch` found for enum `CoreError`$/m);
    const result = spawnSync(
      "node",
      [...args, "--report", join(dir, "report.txt"), "--head-report", join(dir, "head-report.txt")],
      { encoding: "utf8" },
    );
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /FAIL buffer_length_mismatch \(base load error: error\[E0599\]/);
    assert.doesNotMatch(output, /\u001b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("judge reads colored Cargo test result lines", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-rs-"));
  try {
    writeFileSync(join(dir, "head.rs"), "#[test]\nfn old_one() {}\n\n#[test]\nfn new_red() { assert_eq!(1, 2); }\n");
    writeFileSync(join(dir, "base.rs"), "#[test]\nfn old_one() {}\n");
    writeFileSync(
      join(dir, "report.txt"),
      [
        "running 2 tests",
        `test new_red ... ${ESC}[31mFAILED${ESC}[0m`,
        `test old_one ... ${ESC}[32mok${ESC}[0m`,
        "",
        `test result: ${ESC}[31mFAILED${ESC}[0m. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out`,
        "",
      ].join("\n"),
    );
    const result = spawnSync(
      "node",
      [judgePath, "judge", "--source", join(dir, "head.rs"), "--base", join(dir, "base.rs"), "--format", "cargo", "--report", join(dir, "report.txt")],
      { encoding: "utf8" },
    );
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /FAIL new_red/);
    assert.match(output, /KEEP old_one/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Run `vitest-config` on a fixture tree: `tree/examples/demo` is the package,
 * `tree/examples/_harness/vitest.config.mjs` the config its script names.
 *
 * @param {{ scripts: Record<string, string>, packageFiles?: Record<string, string>, harness?: boolean | string, aliases?: boolean, evaluate?: boolean | Record<string, unknown> }} input
 * `harness` may hold the config source; `aliases: false` leaves `vitest.aliases.ts` out of the tree;
 * `evaluate` imports the wrapper against a stub `vitest/config` and returns the JSON of `await config(env)`,
 * where `env` is the `evaluate` object, or `{}` when `evaluate` is `true`.
 * @returns {{ status: number | null, output: string, wrapper: string | null, evaluated: { status: number | null, output: string, value: string } | null, harnessPath: string, aliasesPath: string }}
 */
function vitestConfig({
  scripts,
  packageFiles = {},
  harness = true,
  aliases = true,
  evaluate = false,
}) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-vc-"));
  try {
    const tree = join(dir, "tree");
    const pkg = join(tree, "examples", "demo");
    const harnessPath = join(tree, "examples", "_harness", "vitest.config.mjs");
    const aliasesPath = join(tree, "vitest.aliases.ts");
    mkdirSync(pkg, { recursive: true });
    mkdirSync(join(tree, "examples", "_harness"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "demo", scripts }));
    if (aliases) writeFileSync(aliasesPath, "export function gwenSourceAliases() { return []; }\n");
    if (harness) {
      const source = typeof harness === "string" ? harness : "export default { test: {} };\n";
      writeFileSync(harnessPath, source);
    }
    writeFileSync(join(tree, "examples", "_harness", "other.config.mjs"), "export default {};\n");
    for (const [name, content] of Object.entries(packageFiles)) writeFileSync(join(pkg, name), content);
    const out = join(dir, "wrapper.mjs");
    const result = spawnSync(
      "node",
      [judgePath, "vitest-config", "--package", pkg, "--tree", tree, "--out", out],
      { encoding: "utf8" },
    );
    let evaluated = null;
    if (evaluate && result.status === 0) {
      const stub = join(dir, "node_modules", "vitest");
      mkdirSync(stub, { recursive: true });
      writeFileSync(join(stub, "package.json"), JSON.stringify({ name: "vitest", exports: { "./config": "./config.mjs" } }));
      writeFileSync(join(stub, "config.mjs"), "export const mergeConfig = (a, b) => ({ ...a, ...b });\n");
      const run = spawnSync(
        "node",
        ["--input-type=module", "-e", `const c = (await import(${JSON.stringify(out)})).default; console.log(JSON.stringify(await c(${JSON.stringify(evaluate === true ? {} : evaluate)})));`],
        { encoding: "utf8", cwd: dir },
      );
      evaluated = { status: run.status, output: `${run.stdout}\n${run.stderr}`, value: run.stdout.trim() };
    }
    return {
      status: result.status,
      output: `${result.stdout}\n${result.stderr}`,
      wrapper: existsSync(out) ? readFileSync(out, "utf8") : null,
      evaluated,
      harnessPath,
      aliasesPath,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("vitest-config reads --config from the example:test script and writes a wrapper", () => {
  const { status, output, wrapper, harnessPath, aliasesPath } = vitestConfig({
    scripts: { "example:test": "vitest run --config ../_harness/vitest.config.mjs" },
  });
  assert.equal(status, 0, output);
  assert.ok(wrapper !== null, "no wrapper written");
  assert.ok(wrapper.includes(JSON.stringify(harnessPath)), wrapper);
  assert.ok(wrapper.includes(JSON.stringify(aliasesPath)), wrapper);
  assert.match(wrapper, /mergeConfig/);
  assert.match(wrapper, /gwenSourceAliases/);
});

test("vitest-config reads --config=X and -c X, and stops at &&", () => {
  const forms = [
    "vitest run --config=../_harness/vitest.config.mjs",
    "vitest run -c ../_harness/vitest.config.mjs",
    "vitest run --config ../_harness/vitest.config.mjs && vitest run --config ../_harness/other.config.mjs",
    "vitest run --config ../_harness/vitest.config.mjs; vitest run --config ../_harness/other.config.mjs",
  ];
  for (const command of forms) {
    const { status, output, wrapper, harnessPath } = vitestConfig({ scripts: { "example:test": command } });
    assert.equal(status, 0, `${command}\n${output}`);
    assert.ok(wrapper !== null && wrapper.includes(JSON.stringify(harnessPath)), `${command}\n${wrapper}`);
    assert.ok(!wrapper.includes("other.config.mjs"), `${command}\n${wrapper}`);
  }
  // A config named only after `&&` belongs to another command.
  const later = vitestConfig({
    scripts: { "example:test": "vitest run && vitest run --config ../_harness/vitest.config.mjs" },
  });
  assert.equal(later.status, 1, later.output);
  assert.equal(later.wrapper, null);
});

test("vitest-config leaves a package with its own vitest config alone", () => {
  for (const name of ["vitest.config.ts", "vite.config.mjs"]) {
    const { status, output, wrapper } = vitestConfig({
      scripts: { "example:test": "vitest run --config ../_harness/vitest.config.mjs" },
      packageFiles: { [name]: "export default {};\n" },
    });
    assert.equal(status, 1, `${name}\n${output}`);
    assert.equal(wrapper, null, name);
  }
});

test("vitest-config leaves a package without a config option alone", () => {
  const { status, output, wrapper } = vitestConfig({ scripts: { test: "vitest run" } });
  assert.equal(status, 1, output);
  assert.equal(wrapper, null);
});

test("vitest-config exits 2 when the named config does not exist", () => {
  const { status, output, wrapper, harnessPath } = vitestConfig({
    scripts: { "example:test": "vitest run --config ../_harness/vitest.config.mjs" },
    harness: false,
  });
  assert.equal(status, 2, output);
  assert.ok(output.includes(harnessPath), output);
  assert.equal(wrapper, null);
});

test("vitest-config ignores a script whose command only names vitest in a file name", () => {
  const { status, output, wrapper } = vitestConfig({
    scripts: { "example:test": "node ../vitest-wrap.mjs -c ../_harness/vitest.config.mjs" },
  });
  assert.equal(status, 1, output);
  assert.equal(wrapper, null);
});

test("vitest-config reads a quoted config path that holds a space", () => {
  for (const quote of ['"', "'"]) {
    const { status, output, wrapper } = vitestConfig({
      scripts: { "example:test": `vitest run --config ${quote}./my config.mjs${quote}` },
      packageFiles: { "my config.mjs": "export default {};\n" },
    });
    assert.equal(status, 0, `${quote}\n${output}`);
    assert.ok(wrapper !== null && wrapper.includes("my config.mjs"), `${quote}\n${wrapper}`);
  }
});

test("vitest-config exits 2 on a malformed package.json", () => {
  const { status, output, wrapper } = vitestConfig({
    scripts: {},
    packageFiles: { "package.json": "{ not json" },
  });
  assert.equal(status, 2, output);
  assert.match(output, /is not valid JSON/);
  assert.equal(wrapper, null);
});

test("vitest-config exits 2 when --package is not a directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-vc-"));
  try {
    const file = join(dir, "a-file");
    writeFileSync(file, "not a directory\n");
    for (const packageDir of [join(dir, "absent"), file]) {
      const result = spawnSync(
        "node",
        [
          judgePath,
          "vitest-config",
          "--package",
          packageDir,
          "--tree",
          dir,
          "--out",
          join(dir, "out.mjs"),
        ],
        { encoding: "utf8" },
      );
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /is not a readable directory/);
      assert.equal(existsSync(join(dir, "out.mjs")), false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("vitest-config reads the test script when example:test is absent", () => {
  const { status, output, wrapper, harnessPath } = vitestConfig({
    scripts: { test: "vitest run --config ../_harness/vitest.config.mjs" },
  });
  assert.equal(status, 0, output);
  assert.ok(wrapper !== null && wrapper.includes(JSON.stringify(harnessPath)), String(wrapper));
});

test("vitest-config prefers example:test over test", () => {
  const { status, output, wrapper, harnessPath } = vitestConfig({
    scripts: {
      "example:test": "vitest run --config ../_harness/vitest.config.mjs",
      test: "vitest run --config ../_harness/other.config.mjs",
    },
  });
  assert.equal(status, 0, output);
  assert.ok(wrapper !== null && wrapper.includes(JSON.stringify(harnessPath)), String(wrapper));
  assert.ok(!wrapper.includes("other.config.mjs"), wrapper);
});

test("vitest-config merges without aliases when the tree has no vitest.aliases.ts", () => {
  const { status, output, wrapper, aliasesPath } = vitestConfig({
    scripts: { "example:test": "vitest run --config ../_harness/vitest.config.mjs" },
    aliases: false,
  });
  assert.equal(status, 0, output);
  assert.ok(wrapper !== null, "no wrapper written");
  assert.ok(!wrapper.includes("gwenSourceAliases"), wrapper);
  assert.ok(!wrapper.includes(JSON.stringify(aliasesPath)), wrapper);
  assert.match(wrapper, /mergeConfig/);
});

test("vitest-config accepts a config exported as a function", () => {
  const { status, output, evaluated } = vitestConfig({
    scripts: { "example:test": "vitest run --config ../_harness/vitest.config.mjs" },
    harness: "export default (env) => ({ test: { name: env.mode } });\n",
    aliases: false,
    evaluate: { mode: "from a function" },
  });
  assert.equal(status, 0, output);
  assert.ok(evaluated !== null, "the wrapper was not evaluated");
  assert.equal(evaluated.status, 0, evaluated.output);
  assert.deepEqual(JSON.parse(evaluated.value), { test: { name: "from a function" } });
});

/** A Vitest config that selects `include` and drops `exclude` (the default `exclude` is replaced). */
const configSource = (include, exclude = []) =>
  `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { include: ${JSON.stringify(include)}, exclude: ${JSON.stringify(exclude)} } });\n`;

// The Agent hygiene job has no node_modules: a test that starts Vitest skips there.
const fixtureVitest = join(dirname(judgePath), "..", "packages", "vite", "node_modules", ".bin", "vitest");
const withVitest = {
  skip:
    process.env.GITHUB_ACTIONS === "true" && !existsSync(fixtureVitest)
      ? "packages/vite/node_modules/.bin/vitest is not present in this CI job"
      : false,
};

/**
 * Run `select-config` on a fixture package. The package links the `node_modules` of
 * packages/vite, so the judge starts the real Vitest `list` on real config files.
 *
 * @param {{ configs: Record<string, string>, files: string[], file: string, modules?: boolean }} input
 * @returns {{ status: number | null, stdout: string, output: string }}
 */
function selectConfig({ configs, files, file, modules = true }) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-judge-sc-"));
  try {
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "demo" }));
    if (modules) {
      symlinkSync(
        join(dirname(judgePath), "..", "packages", "vite", "node_modules"),
        join(dir, "node_modules"),
      );
    }
    for (const [name, source] of Object.entries(configs)) writeFileSync(join(dir, name), source);
    for (const name of files) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), "");
    }
    const result = spawnSync(
      "node",
      [judgePath, "select-config", "--package", dir, "--file", file],
      {
        encoding: "utf8",
      },
    );
    return {
      status: result.status,
      stdout: result.stdout.trim(),
      output: `${result.stdout}\n${result.stderr}`,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const tests = ["tests/a.test.ts", "tests/b.test.ts"];

test("select-config picks the dedicated config that selects a file the default config excludes", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/**/*.test.ts"], ["tests/b.test.ts"]),
      "vitest.bundle.config.ts": configSource(["tests/b.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 0, output);
  assert.equal(stdout, "vitest.bundle.config.ts");
});

test("select-config keeps the default config when it selects the file too", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/**/*.test.ts"]),
      "vitest.bundle.config.ts": configSource(["tests/b.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 1, output);
  assert.equal(stdout, "");
});

test("select-config answers none when no config selects the file", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/**/*.test.ts"], ["tests/b.test.ts"]),
      "vitest.bundle.config.ts": configSource(["tests/a.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 1, output);
  assert.equal(stdout, "");
});

test("select-config does not take another path that ends with the file path", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/other.test.ts"]),
      "vitest.deep.config.ts": configSource(["deep/tests/a.test.ts"]),
    },
    files: ["tests/other.test.ts", "tests/a.test.ts", "deep/tests/a.test.ts"],
    file: "tests/a.test.ts",
  });
  assert.equal(status, 1, output);
  assert.equal(stdout, "");
});

test("select-config exits 2 when two dedicated configs select the file", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/a.test.ts"]),
      "vitest.one.config.ts": configSource(["tests/b.test.ts"]),
      "vitest.two.config.ts": configSource(["tests/b.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 2, output);
  assert.equal(stdout, "");
  assert.match(output, /vitest\.one\.config\.ts/);
  assert.match(output, /vitest\.two\.config\.ts/);
});

test("select-config exits 2 when Vitest cannot load a dedicated config", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/a.test.ts"]),
      "vitest.broken.config.ts": 'throw new Error("config boom");\n',
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 2, output);
  assert.equal(stdout, "");
  assert.match(output, /vitest\.broken\.config\.ts/);
});

test("select-config does not start Vitest for a package without a dedicated config", () => {
  const { status, stdout, output } = selectConfig({
    configs: { "vitest.config.ts": configSource(["tests/a.test.ts"]) },
    files: tests,
    file: "tests/b.test.ts",
    modules: false,
  });
  assert.equal(status, 1, output);
  assert.equal(stdout, "");
});

const namedConfig = (name, include) =>
  `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { name: ${JSON.stringify(name)}, include: ${JSON.stringify(include)} } });\n`;

test("select-config reads the project prefix of a dedicated config", withVitest, () => {
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": configSource(["tests/**/*.test.ts"], ["tests/b.test.ts"]),
      "vitest.bundle.config.ts": namedConfig("bundle", ["tests/b.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 0, output);
  assert.equal(stdout, "vitest.bundle.config.ts");
});

// Without the `[project]` strip, `[dev]` / `[prod]` miss and the bare-path bundle config wins.
test("select-config keeps a default config whose projects select the file", withVitest, () => {
  const projects =
    'import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { projects: [{ test: { name: "dev", include: ["tests/b.test.ts"] } }, { test: { name: "prod", include: ["tests/b.test.ts"] } }] } });\n';
  const { status, stdout, output } = selectConfig({
    configs: {
      "vitest.config.ts": projects,
      "vitest.bundle.config.ts": configSource(["tests/b.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 1, output);
  assert.equal(stdout, "");
});

test("select-config exits 2 when Vitest cannot load the default config", withVitest, () => {
  const { status, output } = selectConfig({
    configs: {
      "vitest.config.ts": 'throw new Error("default boom");\n',
      "vitest.bundle.config.ts": configSource(["tests/b.test.ts"]),
    },
    files: tests,
    file: "tests/b.test.ts",
  });
  assert.equal(status, 2, output);
  assert.match(output, /the default config/);
});

test("select-config exits 2 when the package directory is missing", () => {
  const missing = join(tmpdir(), "gwen-judge-missing-pkg");
  rmSync(missing, { recursive: true, force: true });
  const result = spawnSync("node", [judgePath, "select-config", "--package", missing, "--file", "tests/a.test.ts"], {
    encoding: "utf8",
  });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 2, output);
  assert.match(output, /not a readable directory/);
});

test("select-config exits 2 when the file does not exist", () => {
  const { status, output } = selectConfig({
    configs: { "vitest.config.ts": configSource(["tests/a.test.ts"]) },
    files: ["tests/a.test.ts"], file: "tests/none.test.ts", modules: false,
  });
  assert.equal(status, 2, output);
  assert.match(output, /does not exist/);
});
