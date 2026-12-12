import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const GIT_HOOK_VARS = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_INDEX_VERSION",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
  "GIT_NAMESPACE",
  "GIT_QUARANTINE_PATH",
];

// Every line of a fixture has this width, so a git similarity score is a line
// ratio: 100 lines with 15 rewritten imports score R085.
const WIDTH = 64;
const IMPORTS = 15;
const LINES = 100;

/**
 * @param {Record<string, string | undefined>} env
 */
function cleanEnv(env) {
  const next = { ...env };
  for (const key of GIT_HOOK_VARS) delete next[key];
  for (const key of Object.keys(next)) {
    if (key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD") delete next[key];
  }
  return next;
}

/**
 * @param {string} cwd
 * @param {string[]} args
 */
function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: cleanEnv(process.env) });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/**
 * @param {string[]} lines
 */
function fixed(lines) {
  return `${lines
    .map((line) => {
      assert.ok(line.length <= WIDTH, line);
      return line + " ".repeat(WIDTH - line.length);
    })
    .join("\n")}\n`;
}

/**
 * Two test names, then padding. `specifier` is the module path of the
 * IMPORTS import lines: a move that rewrites it keeps every other line.
 *
 * @param {string} tag
 * @param {string} specifier
 * @param {string[]} [bodyLines]
 */
function testLines(tag, specifier, bodyLines = []) {
  const head = ["import test from 'node:test';", "import assert from 'node:assert';"];
  for (let i = 0; i < IMPORTS; i += 1) {
    head.push(`import { sep as s${String(i).padStart(2, "0")} } from "${specifier}";`);
  }
  head.push(`test('${tag} one', () => {});`, `test('${tag} two', () => {});`, ...bodyLines);
  let pad = 0;
  while (head.length < LINES) {
    head.push(`// ${tag}${String(pad).padStart(4, "0")} pad`);
    pad += 1;
  }
  return head;
}

/**
 * @param {string} tag
 * @param {string[]} [bodyLines]
 */
function rewritten(tag, bodyLines = []) {
  return {
    base: fixed(testLines(tag, "node:path")),
    head: fixed(testLines(tag, "path", bodyLines)),
  };
}

/**
 * @typedef {{ from: string, to: string, base: string, head: string, below?: boolean }} Move
 */

const ARCH_FILES = {
  "architecture/map.json": `${JSON.stringify({
    units: [{ id: "@gwenjs/kit", kind: "package", path: "packages/kit", role: "tooling" }],
    rules: [{ id: "edge:x", kind: "edge", from: "@gwenjs/kit", allow: [], record: "8", fix: "x" }],
  })}\n`,
  "architecture/baseline.json": '{"entries":[]}\n',
  "packages/kit/package.json": '{"name":"@gwenjs/kit"}\n',
};

// The Red proof row and the table of a body with no test of its own.
const CONTRACT_BODY = [
  "## Acceptance -> test",
  "",
  "| Acceptance | Test |",
  "| --- | --- |",
  "| line | pure move |",
  "",
  "## Red proof",
  "",
  "| Test file | Command | Failing line |",
  "| --- | --- | --- |",
  "| scripts/other.mjs | git diff | AssertionError |",
  "",
  "## Breaking changes",
  "",
  "None.",
  "",
  "## Blast radius",
  "",
  "None.",
  "",
].join("\n");

/**
 * Move each pair, assert git scores it (below 90 % when `below`, R100 else),
 * then run verify-red.sh (the one of `script`, this repo's by default). With
 * `withContract`, a `gh` that prints nothing and exits 0 (a PR with no label)
 * is first on PATH, and check-pr-contract.mjs runs on the same fixture.
 *
 * @param {Move[]} moves
 * @param {string} [script]
 * @param {boolean} [withContract]
 */
function runMoves(moves, script = join(root, "scripts/verify-red.sh"), withContract = false) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-keep-"));
  try {
    git(dir, ["init", "-b", "base"]);
    git(dir, ["config", "core.autocrlf", "false"]);
    git(dir, ["config", "user.name", "fixture"]);
    git(dir, ["config", "user.email", "fixture@example.com"]);
    writeFileSync(join(dir, "README.md"), "base\n");
    if (withContract) {
      // The architecture inputs check-pr-contract.mjs reads once a test file moved.
      for (const [rel, text] of Object.entries(ARCH_FILES)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        writeFileSync(join(dir, rel), text);
      }
    }
    for (const move of moves) {
      mkdirSync(dirname(join(dir, move.from)), { recursive: true });
      writeFileSync(join(dir, move.from), move.base);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    for (const move of moves) {
      rmSync(join(dir, move.from));
      mkdirSync(dirname(join(dir, move.to)), { recursive: true });
      writeFileSync(join(dir, move.to), move.head);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "move"]);
    const scores = git(dir, ["diff", "--name-status", "-M", "base...HEAD"]);
    for (const move of moves) {
      const row = scores.split("\n").find((line) => line.endsWith(`\t${move.from}\t${move.to}`));
      const score = Number(/^R(\d+)\t/.exec(row ?? "")?.[1] ?? Number.NaN);
      assert.ok(move.below ? score >= 50 && score < 90 : score === 100, scores);
    }
    const bin = join(dir, ".fake-bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(bin, "gh"), 0o755);
    const path = withContract ? `${bin}:${process.env.PATH ?? ""}` : (process.env.PATH ?? "");
    /** @type {{ status: number | null, stdout: string, stderr: string } | null} */
    let contract = null;
    if (withContract) {
      writeFileSync(join(dir, "body.md"), CONTRACT_BODY);
      const done = spawnSync(
        process.execPath,
        [join(root, "scripts/check-pr-contract.mjs"), "--body-file", "body.md", "--title", "t"],
        { cwd: dir, encoding: "utf8", env: cleanEnv({ ...process.env, PATH: path, HYGIENE_BASE: "base" }) },
      );
      contract = { status: done.status, stdout: done.stdout, stderr: done.stderr };
    }
    const result = spawnSync("bash", [script], {
      cwd: dir,
      encoding: "utf8",
      env: cleanEnv({
        ...process.env,
        PATH: path,
        HYGIENE_BASE: "base",
        GH_TOKEN: "",
        GITHUB_TOKEN: "",
        PR_NUMBER: "",
        PR_REPO: "",
      }),
      maxBuffer: 16 * 1024 * 1024,
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}`, contract };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} tag
 * @param {string} name
 * @param {string[]} [bodyLines]
 * @returns {Move}
 */
function belowMove(tag, name, bodyLines) {
  return {
    from: `packages/alpha/${name}.test.mjs`,
    to: `packages/beta/${name}.test.mjs`,
    ...rewritten(tag, bodyLines),
    below: true,
  };
}

test("verify-red keeps one moved test file below 90 %", () => {
  const { status, output } = runMoves([belowMove("solo", "solo")]);
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: KEEP-ONLY packages\/beta\/solo\.test\.mjs/);
  assert.doesNotMatch(output, /verify-red: NOT RED /);
  assert.doesNotMatch(output, /(?:ℹ|#) pass /);
  // One byte-identical move through V3 (check-pr-contract.mjs) and V4 (verify-red.sh)
  // with a `gh` that prints no label: KEEP-ONLY, and the label skip stays off.
  const identical = fixed(testLines("same", "path"));
  const same = {
    from: "packages/kit/tests/same.test.mjs",
    to: "packages/kit/tests/unit/same.test.mjs",
    base: identical,
    head: identical,
  };
  const both = runMoves([same], undefined, true);
  assert.equal(both.contract?.status, 0, `${both.contract?.stdout}\n${both.contract?.stderr}`);
  assert.equal(both.contract?.stdout.trim().split("\n").at(-1), "PR contract ok");
  assert.equal(both.status, 0, both.output);
  assert.match(both.output, /verify-red: KEEP-ONLY packages\/kit\/tests\/unit\/same\.test\.mjs/);
  assert.doesNotMatch(both.output, /verify-red: skip \(label no-red-check\)/);
});

test("verify-red keeps two moved test files with rewritten imports", () => {
  const { status, output } = runMoves([belowMove("left", "left"), belowMove("right", "right")]);
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: KEEP-ONLY packages\/beta\/left\.test\.mjs/);
  assert.match(output, /verify-red: KEEP-ONLY packages\/beta\/right\.test\.mjs/);
  assert.doesNotMatch(output, /verify-red: NOT RED /);
});

test("verify-red judges a moved file with one changed assertion and keeps its sibling", () => {
  const changed = belowMove("edit", "edit");
  changed.base = fixed(testLines("edit", "node:path", ["assert.equal(1, 1);"]));
  changed.head = fixed(testLines("edit", "path", ["assert.equal(2, 2);"]));
  const { status, output } = runMoves([changed, belowMove("sib", "sib")]);
  assert.equal(status, 1, output);
  assert.match(output, /verify-red: NOT RED packages\/beta\/edit\.test\.mjs :: edit one/);
  assert.doesNotMatch(output, /verify-red: KEEP-ONLY packages\/beta\/edit\.test\.mjs/);
  assert.match(output, /verify-red: KEEP-ONLY packages\/beta\/sib\.test\.mjs/);
});

test("verify-red treats a partly matched moved file as new", () => {
  const partly = belowMove("part", "part", ["assert.ok(true);"]);
  partly.base = fixed(testLines("part", "node:path"));
  const { status, output } = runMoves([partly, belowMove("sib", "sib")]);
  assert.equal(status, 1, output);
  assert.match(output, /verify-red: NOT RED packages\/beta\/part\.test\.mjs :: part one/);
  assert.match(output, /verify-red: NOT RED packages\/beta\/part\.test\.mjs :: part two/);
  assert.doesNotMatch(output, /verify-red: KEEP-ONLY packages\/beta\/part\.test\.mjs/);
  assert.match(output, /verify-red: KEEP-ONLY packages\/beta\/sib\.test\.mjs/);
});

test("verify-red exits 2 when the move proof fails", () => {
  const scripts = mkdtempSync(join(tmpdir(), "gwen-verify-red-scripts-"));
  try {
    for (const name of ["verify-red.sh", "verify-red-judge.mjs"]) {
      copyFileSync(join(root, "scripts", name), join(scripts, name));
    }
    writeFileSync(join(scripts, "verify-red-moved.mjs"), "process.exit(1);\n");
    const identical = fixed(testLines("same", "path"));
    const { status, output } = runMoves(
      [
        belowMove("solo", "solo"),
        {
          from: "packages/alpha/same.test.mjs",
          to: "packages/beta/same.test.mjs",
          base: identical,
          head: identical,
        },
      ],
      join(scripts, "verify-red.sh"),
    );
    assert.equal(status, 2, output);
    assert.doesNotMatch(output, /verify-red: KEEP-ONLY/);
  } finally {
    rmSync(scripts, { recursive: true, force: true });
  }
});

test("verify-red header and CLAUDE.md state the matched file rule", () => {
  const script = readFileSync(join(root, "scripts/verify-red.sh"), "utf8");
  const header = script.split("\nset -u")[0] ?? "";
  const doc = readFileSync(join(root, "CLAUDE.md"), "utf8");
  const paragraph =
    doc.split("\n").find((line) => line.startsWith("`scripts/verify-red.sh` runs")) ?? "";
  for (const text of [header, paragraph]) {
    assert.match(text, /moveProof/);
    assert.match(text, /KEEP-ONLY/);
    assert.match(text, /90 %/);
    assert.match(text, /previous path/);
  }
});
