import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { evaluateCiStatus } from "./check-ci-status-needs.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Agent hygiene runs "Scanner unit tests" with no install (.github/workflows/ci.yml:941).
// A missing picomatch returns null only when this repo has no node_modules.
async function loadPicomatch() {
  try {
    const loaded = await import("picomatch");
    return loaded.default;
  } catch (error) {
    const missing =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ERR_MODULE_NOT_FOUND";
    if (missing && !existsSync(join(root, "node_modules"))) return null;
    throw error;
  }
}

const picomatch = await loadPicomatch();

// Without the finder the tests fail on their assertions, not on this import.
const { allocReach, unheldPackages } = existsSync(join(root, "scripts/alloc-reach.mjs"))
  ? await import("./alloc-reach.mjs")
  : { allocReach: () => [], unheldPackages: () => [] };

// A git hook exports these. Fixture git must use `cwd`, not the parent repo.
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

/**
 * @param {Record<string, string | undefined>} env
 */
function withoutGitHookEnv(env) {
  const next = { ...env };
  for (const key of GIT_HOOK_VARS) delete next[key];
  return next;
}

function readCi() {
  return readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
}

function onBlock(yaml) {
  const start = yaml.indexOf("\non:\n");
  const end = yaml.indexOf("\njobs:\n");
  assert.ok(start !== -1 && end > start);
  return yaml.slice(start, end);
}

test("pull request runs for every base", () => {
  const on = onBlock(readCi());
  assert.match(on, /push:\n {4}branches: \[main, v1-alpha, "hardening\/\*\*"\]/);
  assert.match(on, /pull_request:\n/);
  assert.doesNotMatch(on, /pull_request:\n {4}branches:/);
});

/**
 * @param {string} yaml
 * @param {string} key
 * @returns {string | null}
 */
function concurrencyValue(yaml, key) {
  const lines = yaml.split(/\r?\n/);
  let inBlock = false;
  for (const line of lines) {
    if (line === "concurrency:") {
      inBlock = true;
      continue;
    }
    if (inBlock && line !== "" && !/^ /.test(line)) break;
    if (!inBlock) continue;
    const prefix = `  ${key}:`;
    if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return null;
}

/**
 * @param {string} yaml
 * @param {string} eventName
 * @returns {boolean}
 */
function cancelsInProgress(yaml, eventName) {
  const raw = concurrencyValue(yaml, "cancel-in-progress");
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "${{ github.event_name == 'pull_request' }}") return eventName === "pull_request";
  if (raw === '${{ github.event_name == "pull_request" }}') return eventName === "pull_request";
  return false;
}

// Exact concurrency.group text. The tests also evaluate the file's value for given events.
const CONCURRENCY_GROUP =
  "${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}${{ (github.event_name == 'schedule' || github.event.inputs.miri_full == 'true') && '-miri' || '' }}";

test("cancels an in-progress run for the same ref", () => {
  const yaml = readCi();
  assert.equal(concurrencyValue(yaml, "group"), CONCURRENCY_GROUP);
  assert.equal(cancelsInProgress(yaml, "pull_request"), true);
  assert.equal(cancelsInProgress(yaml, "push"), false);
  const first = concurrencyOf(yaml, { ...PUSH_RUN, sha: "a1", run_id: 1 });
  assert.deepEqual(concurrencyOf(yaml, { ...PUSH_RUN, sha: "b2", run_id: 2 }), first);
  assert.deepEqual(first, { group: "CI-refs/heads/v1-alpha", cancel: false });
});

/**
 * The `==` of GitHub Actions: text ignores case, other types compare as numbers.
 *
 * @param {unknown} left
 * @param {unknown} right
 */
function looseEquals(left, right) {
  if (typeof left === "string" && typeof right === "string")
    return left.toLowerCase() === right.toLowerCase();
  return Number(left) === Number(right);
}

/**
 * Evaluates one expression of ci.yml for the `github` context of an event.
 * It knows `==`, `!=`, `&&`, `||`, parentheses, quoted text, `true`, `always()`
 * and `github.*` fields (null when missing). Anything else fails the test.
 *
 * @param {string} source
 * @param {Record<string, unknown>} github
 * @returns {unknown}
 */
function evaluateExpression(source, github) {
  const tokens =
    source.match(/'(?:[^']|'')*'|==|!=|&&|\|\||\(|\)|always\(\)|[A-Za-z_][\w.-]*|\S/g) ?? [];
  let at = 0;
  const or = () => {
    let value = and();
    while (tokens[at] === "||") {
      at++;
      const right = and();
      value = value || right;
    }
    return value;
  };
  const and = () => {
    let value = equality();
    while (tokens[at] === "&&") {
      at++;
      const right = equality();
      value = value && right;
    }
    return value;
  };
  const equality = () => {
    let value = operand();
    while (tokens[at] === "==" || tokens[at] === "!=") {
      const negate = tokens[at++] === "!=";
      value = looseEquals(value, operand()) !== negate;
    }
    return value;
  };
  const operand = () => {
    const token = tokens[at++] ?? "";
    if (token === "(") {
      const value = or();
      assert.equal(tokens[at++], ")", source);
      return value;
    }
    if (token.startsWith("'")) return token.slice(1, -1).replaceAll("''", "'");
    if (token === "true" || token === "always()") return true;
    assert.match(token, /^github(\.[\w-]+)+$/, `unsupported "${token}" in: ${source}`);
    return token
      .split(".")
      .slice(1)
      .reduce((node, key) => node?.[key] ?? null, github);
  };
  const result = or();
  assert.equal(at, tokens.length, `unread text in: ${source}`);
  return result;
}

const PUSH_RUN = { workflow: "CI", event_name: "push", ref: "refs/heads/v1-alpha", event: {} };

/**
 * A pull_request run. GitHub gives a merged pull request the ref of its base.
 *
 * @param {number} number
 * @param {{ draft?: boolean, merged?: boolean }} [state]
 */
function pullRequestRun(number, { draft = false, merged = false } = {}) {
  return {
    workflow: "CI",
    event_name: "pull_request",
    ref: merged ? "refs/heads/v1-alpha" : `refs/pull/${number}/merge`,
    event: { pull_request: { number, draft, merged } },
  };
}

/**
 * @param {string} yaml
 * @param {Record<string, unknown>} github
 */
function concurrencyOf(yaml, github) {
  /** @param {string} key */
  const text = (key) =>
    (concurrencyValue(yaml, key) ?? "").replace(/\$\{\{(.*?)\}\}/g, (_, source) =>
      String(evaluateExpression(source, github) ?? ""),
    );
  return { group: text("group"), cancel: text("cancel-in-progress") === "true" };
}

/**
 * @param {string} yaml
 * @param {string} id
 * @param {Record<string, unknown>} github
 */
function jobRuns(yaml, id, github) {
  const condition = jobIf(jobBlock(yaml, id))
    .trim()
    .replace(/^if:\s*/, "");
  return Boolean(evaluateExpression(condition, github));
}

test("a pull request run and a push run never share a concurrency group", () => {
  const yaml = readCi();
  const push = concurrencyOf(yaml, PUSH_RUN).group;
  assert.notEqual(concurrencyOf(yaml, pullRequestRun(2080, { merged: true })).group, push);
  assert.notEqual(concurrencyOf(yaml, pullRequestRun(2080)).group, push);
});

test("a pull request keeps one concurrency group before and after its merge", () => {
  const yaml = readCi();
  const open = concurrencyOf(yaml, { ...pullRequestRun(2080), sha: "a1", run_id: 1 });
  assert.deepEqual(concurrencyOf(yaml, { ...pullRequestRun(2080), sha: "b2", run_id: 2 }), open);
  assert.equal(open.cancel, true);
  assert.equal(concurrencyOf(yaml, pullRequestRun(2080, { merged: true })).group, open.group);
  assert.notEqual(concurrencyOf(yaml, pullRequestRun(2081)).group, open.group);
});

test("an event on a merged pull request runs no job", () => {
  const yaml = readCi();
  /** @param {Record<string, unknown>} github */
  const runs = (github) => ({
    changes: jobRuns(yaml, "changes", github),
    status: jobRuns(yaml, "ci-status", github),
  });
  assert.deepEqual(runs(pullRequestRun(2080, { merged: true })), { changes: false, status: false });
  assert.deepEqual(runs(pullRequestRun(2080)), { changes: true, status: true });
  assert.deepEqual(runs(pullRequestRun(2080, { draft: true })), { changes: false, status: true });
  assert.deepEqual(runs(PUSH_RUN), { changes: true, status: true });

  // Every other job is skipped with `changes`: it needs it, and nothing in its `if` overrides that.
  /** @param {string} id @returns {string[]} */
  const needs = (id) =>
    /^ {4}needs: \[([^\]]*)\]$/m.exec(jobBlock(yaml, id))?.[1]?.split(", ") ?? [];
  /** @param {string} id @returns {boolean} */
  const needsChanges = (id) => needs(id).some((need) => need === "changes" || needsChanges(need));
  const others = jobIds(yaml).filter((id) => id !== "changes" && id !== "ci-status");
  assert.ok(others.length > 0);
  for (const id of others) {
    assert.equal(needsChanges(id), true, `${id} does not need changes`);
    assert.doesNotMatch(
      jobIf(jobBlock(yaml, id)),
      /always\(|failure\(|cancelled\(|!(?!=)|[>|]-?$/,
      id,
    );
  }
});

test("runs verify-red against the pull request base", () => {
  const yaml = readCi();
  assert.match(yaml, /scripts\/verify-red\.sh/);
  assert.match(yaml, /HYGIENE_BASE:\s*origin\/\$\{\{\s*github\.base_ref\s*\}\}/);
  const script = readFileSync(join(root, "scripts/verify-red.sh"), "utf8");
  assert.match(script, /grep -qx 'no-red-check'/);
});

/**
 * The lines of one job in ci.yml.
 *
 * @param {string} yaml
 * @param {string} id
 * @returns {string}
 */
function jobBlock(yaml, id) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.indexOf(`  ${id}:`);
  if (start === -1) return "";
  let end = start + 1;
  while (
    end < lines.length &&
    !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[end] ?? "") &&
    !/^\S/.test(lines[end] ?? "")
  )
    end++;
  return lines.slice(start, end).join("\n");
}

test("verify-red runs after the rust job with the WASM artifacts", () => {
  const yaml = readCi();
  const ids = [...yaml.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)].map((m) => m[1] ?? "");
  const owners = ids.filter((id) => jobBlock(yaml, id).includes("scripts/verify-red.sh"));
  assert.equal(owners.length, 1, `jobs running verify-red: ${owners.join(", ")}`);
  const job = jobBlock(yaml, owners[0] ?? "");
  assert.match(job, /needs: \[[^\]]*\brust\b[^\]]*\]/);
  assert.match(job, /fetch-depth: 0/);
  for (const [name, path] of [
    ["core-wasm", "packages/core/wasm/"],
    ["physics3d-build-tools", "packages/physics3d/build-tools/"],
    ["physics3d-wasm-bvh", "packages/physics3d/wasm/bvh/"],
    ["physics3d-fracture-wasm", "packages/physics3d-fracture/wasm/"],
  ]) {
    assert.match(job, new RegExp(`name: ${name}\\n\\s+path: ${path.replace(/\//g, "\\/")}`));
    assert.match(jobBlock(yaml, "rust"), new RegExp(`name: ${name}\\n`));
  }
  const status = spawnSync("node", [join(root, "scripts/check-ci-status-needs.mjs")], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(status.status, 0, `${status.stdout}${status.stderr}`);
});

/**
 * @param {string} dir
 * @param {string[]} args
 */
function git(dir, args) {
  const result = spawnSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    env: withoutGitHookEnv({
      ...process.env,
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.com",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.com",
    }),
  });
  assert.equal(result.status, 0, result.stderr);
}

/**
 * @param {string} source
 * @param {string} base
 * @param {{ file?: string, seed?: (dir: string) => void, headSeed?: (dir: string) => void, pathPrefix?: string, env?: Record<string, string> }} [options]
 */
function runVerifyRed(source, base, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-fixture-"));
  const file = options.file ?? "added.test.mjs";
  try {
    git(dir, ["init", "-b", "base"]);
    writeFileSync(join(dir, "README.md"), "base\n");
    if (options.seed) options.seed(dir);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    if (options.headSeed) options.headSeed(dir);
    const dest = join(dir, file);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, source);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "add test"]);
    const env = {
      ...process.env,
      HYGIENE_BASE: base,
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      PR_NUMBER: "",
      PR_REPO: "",
    };
    if (options.pathPrefix) env.PATH = `${options.pathPrefix}:${env.PATH ?? ""}`;
    if (options.env) Object.assign(env, options.env);
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD") delete env[key];
    }
    return spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("verify-red fails a test that passes on the base", () => {
  assert.match(readCi(), /scripts\/verify-red\.sh/);
  const result = runVerifyRed(
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "test('passes on the base', () => {",
      "  assert.equal(1, 1);",
      "});",
      "",
    ].join("\n"),
    "base",
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.doesNotMatch(output, /skipping running files/);
  // node 22 prints "# pass 1" (tap). node 24 prints "ℹ pass 1" (spec).
  assert.match(output, /(?:ℹ|#) pass 1/);
  assert.notEqual(result.status, 0);
  assert.match(output, /NOT RED added\.test\.mjs/);
});

test("verify-red asks gh for the pull request number", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-gh-"));
  const argsFile = join(dir, "gh-args.txt");
  try {
    git(dir, ["init", "-b", "base"]);
    writeFileSync(join(dir, "README.md"), "base\n");
    git(dir, ["add", "README.md"]);
    git(dir, ["commit", "-m", "base"]);
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "gh"),
      ["#!/bin/sh", 'printf "%s\\n" "$@" > "$GH_ARGS_FILE"', "exit 1", ""].join("\n"),
    );
    chmodSync(join(bin, "gh"), 0o755);
    git(dir, ["checkout", "-b", "change"]);
    writeFileSync(
      join(dir, "added.test.mjs"),
      ["import test from 'node:test';", "test('unused', () => {});", ""].join("\n"),
    );
    git(dir, ["add", "added.test.mjs"]);
    git(dir, ["commit", "-m", "add test"]);
    const env = {
      ...process.env,
      HYGIENE_BASE: "base",
      GH_TOKEN: "fixture",
      GITHUB_TOKEN: "",
      PR_NUMBER: "4242",
      PR_REPO: "gwenjs/gwen",
      GH_ARGS_FILE: argsFile,
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD") delete env[key];
    }
    spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    const args = readFileSync(argsFile, "utf8");
    assert.match(args, /4242/);
    assert.match(args, /gwenjs\/gwen/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-red accepts a test that fails on the base", () => {
  assert.match(readCi(), /HYGIENE_BASE:\s*origin\/\$\{\{\s*github\.base_ref\s*\}\}/);
  const result = runVerifyRed(
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "test('fails on the base', () => {",
      "  assert.equal(1, 2);",
      "});",
      "",
    ].join("\n"),
    "base",
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.doesNotMatch(output, /skipping running files/);
  assert.match(output, /1 !== 2/);
  assert.equal(result.status, 0, output);
  assert.match(output, /RED added\.test\.mjs/);
});

test("verify-red does not treat one passing test as red when another fails", () => {
  const result = runVerifyRed(
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "test('stays green', () => {",
      "  assert.equal(1, 1);",
      "});",
      "test('fails on the base', () => {",
      "  assert.equal(1, 2);",
      "});",
      "",
    ].join("\n"),
    "base",
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /stays green/);
  assert.notEqual(result.status, 0, output);
  assert.match(output, /NOT RED added\.test\.mjs :: stays green/);
});

test("verify-red runs a node:test file that quotes a vitest import with node", () => {
  const result = runVerifyRed(
    [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "const fixture = [\"import { it } from 'vitest';\", \"it('x', () => {});\"];",
      "test('fails on the base', () => {",
      "  assert.equal(fixture.length, 3);",
      "});",
      "",
    ].join("\n"),
    "base",
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.doesNotMatch(output, /pnpm install/);
  assert.equal(result.status, 0, output);
  assert.match(output, /verify-red: RED added\.test\.mjs/);
});

test("verify-red counts a new test red when its new module is missing on the base", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-load-"));
  try {
    git(dir, ["init", "-b", "base"]);
    writeFileSync(join(dir, "README.md"), "base\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    mkdirSync(join(dir, "lib"));
    writeFileSync(join(dir, "lib/answer.mjs"), "export const answer = 42;\n");
    writeFileSync(
      join(dir, "lib/answer.test.mjs"),
      [
        "import assert from 'node:assert/strict';",
        "import test from 'node:test';",
        "import { answer } from './answer.mjs';",
        "test('answers 42', () => {",
        "  assert.equal(answer, 42);",
        "});",
        "",
      ].join("\n"),
    );
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "add module and test"]);
    const env = {
      ...process.env,
      HYGIENE_BASE: "base",
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      PR_NUMBER: "",
      PR_REPO: "",
    };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD") delete env[key];
    }
    const result = spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /FAIL answers 42 \(base load error/);
    assert.match(output, /verify-red: RED lib\/answer\.test\.mjs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Base: README only. Head adds every file in `files` (paths relative to the
 * repo root). Runs verify-red.sh with the base as HYGIENE_BASE.
 *
 * @param {Record<string, string>} files
 */
function runVerifyRedWithAdded(files) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-added-"));
  try {
    git(dir, ["init", "-b", "base"]);
    writeFileSync(join(dir, "README.md"), "base\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "add files"]);
    const env = {
      ...process.env,
      HYGIENE_BASE: "base",
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      PR_NUMBER: "",
      PR_REPO: "",
    };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD") delete env[key];
    }
    const result = spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("verify-red judges a test on the base with the test fixture the PR adds", () => {
  const { status, output } = runVerifyRedWithAdded({
    "tests/fixtures/helper.mjs": "export const value = 1;\n",
    "tests/added.test.mjs": [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "import { value } from './fixtures/helper.mjs';",
      "test('passes with the fixture', () => {",
      "  assert.equal(value, 1);",
      "});",
      "",
    ].join("\n"),
  });
  assert.match(output, /NOT RED tests\/added\.test\.mjs :: passes with the fixture/);
  assert.notEqual(status, 0, output);
});

test("verify-red counts red a test that fails on the base with the fixture the PR adds", () => {
  const { status, output } = runVerifyRedWithAdded({
    "tests/helpers/helper.mjs": "export const value = 1;\n",
    "tests/added.test.mjs": [
      "import assert from 'node:assert/strict';",
      "import { existsSync } from 'node:fs';",
      "import test from 'node:test';",
      "import { value } from './helpers/helper.mjs';",
      "test('needs the head', () => {",
      "  assert.equal(existsSync(new URL('../lib/answer.mjs', import.meta.url)), true);",
      "  assert.equal(value, 1);",
      "});",
      "",
    ].join("\n"),
    "lib/answer.mjs": "export const answer = 42;\n",
  });
  assert.doesNotMatch(output, /base load error/);
  assert.match(output, /verify-red: RED tests\/added\.test\.mjs/);
  assert.equal(status, 0, output);
});

test("verify-red does not copy a later test file onto the base with the fixtures", () => {
  const { status, output } = runVerifyRedWithAdded({
    "tests/fixtures/helper.mjs": "export const value = 1;\n",
    "tests/a.test.mjs": [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "import { value } from './fixtures/helper.mjs';",
      "test('fails on the base', () => {",
      "  assert.equal(value, 2);",
      "});",
      "",
    ].join("\n"),
    "tests/b.test.mjs": [
      "import test from 'node:test';",
      "test('passes on the base', () => {});",
      "",
    ].join("\n"),
  });
  // a.test.mjs is judged on the base with the fixture, b.test.mjs stays new.
  assert.match(output, /copied test-support file tests\/fixtures\/helper\.mjs onto the base/);
  assert.doesNotMatch(output, /copied test-support file tests\/[ab]\.test\.mjs/);
  assert.doesNotMatch(output, /base load error/);
  assert.match(output, /verify-red: RED tests\/a\.test\.mjs/);
  assert.match(output, /NOT RED tests\/b\.test\.mjs :: passes on the base/);
  assert.notEqual(status, 0, output);
});

test("verify-red does not copy a production module the PR adds onto the base", () => {
  const { status, output } = runVerifyRedWithAdded({
    "packages/demo/src/helpers/answer.mjs": "export const answer = 42;\n",
    "packages/demo/tests/fixtures/helper.mjs":
      "export { answer } from '../../src/helpers/answer.mjs';\n",
    "packages/demo/tests/answer.test.mjs": [
      "import assert from 'node:assert/strict';",
      "import test from 'node:test';",
      "import { answer } from './fixtures/helper.mjs';",
      "test('answers 42', () => {",
      "  assert.equal(answer, 42);",
      "});",
      "",
    ].join("\n"),
  });
  // The fixture is copied, the src/ module it re-exports is not: the file
  // still does not load on the base and is run on the head.
  assert.match(
    output,
    /copied test-support file packages\/demo\/tests\/fixtures\/helper\.mjs onto the base/,
  );
  assert.doesNotMatch(output, /copied test-support file packages\/demo\/src\//);
  assert.match(output, /FAIL answers 42 \(base load error/);
  assert.match(output, /verify-red: RED packages\/demo\/tests\/answer\.test\.mjs/);
  assert.equal(status, 0, output);
});

test("verify-red does not count a wasm file as red when it cannot run", () => {
  const result = runVerifyRed(
    ["import { it } from 'vitest';", "it('passes on the base', () => {});", ""].join("\n"),
    "base",
    { file: "packages/core/tests/integration-wasm/added.test.ts" },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 2, output);
  assert.match(output, /not verifiable/);
  assert.doesNotMatch(output, /verify-red: RED /);
});

test("verify-red runs an excluded bench file", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-fake-pnpm-"));
  fakePnpmDirs.push(dir);
  const bin = join(dir, "pnpm");
  writeFileSync(
    bin,
    [
      "#!/bin/sh",
      'out=""',
      'prev=""',
      'config=""',
      'for arg in "$@"; do',
      '  if [ "$prev" = "--outputFile" ]; then',
      '    out="$arg"',
      "  fi",
      '  if [ "$prev" = "--config" ]; then',
      '    config="$arg"',
      "  fi",
      '  prev="$arg"',
      "done",
      'case "$*" in',
      "  *vitest*)",
      '    if [ -n "$config" ] && [ -n "$out" ]; then',
      '      printf \'%s\\n\' \'{"testResults":[{"assertionResults":[{"fullName":"bench gate fails on the base","status":"failed"}]}]}\' > "$out"',
      "      exit 0",
      "    fi",
      '    echo "No test files found" >&2',
      "    exit 1",
      "    ;;",
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  const result = runVerifyRed(
    [
      "import { test } from 'vitest';",
      "test('bench gate fails on the base', () => {",
      "  throw new Error('red');",
      "});",
      "",
    ].join("\n"),
    "base",
    {
      file: "packages/core/bench/added.test.ts",
      seed(repo) {
        mkdirSync(join(repo, "packages/core"), { recursive: true });
        writeFileSync(join(repo, "packages/core/package.json"), '{"name":"@gwenjs/core"}\n');
      },
      pathPrefix: dir,
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /verify-red: RED packages\/core\/bench\/added\.test\.ts/);
});

test("verify-red bench config aliases workspace packages to source", () => {
  const dir = mkdtempSync(join(tmpdir(), "gwen-fake-pnpm-"));
  fakePnpmDirs.push(dir);
  const bin = join(dir, "pnpm");
  writeFileSync(
    bin,
    [
      "#!/bin/sh",
      'out=""',
      'prev=""',
      'config=""',
      'for arg in "$@"; do',
      '  if [ "$prev" = "--outputFile" ]; then',
      '    out="$arg"',
      "  fi",
      '  if [ "$prev" = "--config" ]; then',
      '    config="$arg"',
      "  fi",
      '  prev="$arg"',
      "done",
      'case "$*" in',
      "  *vitest*)",
      '    if [ -n "$config" ] && [ -n "$out" ]; then',
      '      cat "$config" >&2',
      '      printf \'%s\\n\' \'{"testResults":[{"assertionResults":[{"fullName":"bench gate fails on the base","status":"failed"}]}]}\' > "$out"',
      "      exit 0",
      "    fi",
      '    echo "No test files found" >&2',
      "    exit 1",
      "    ;;",
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  const result = runVerifyRed(
    [
      "import { test } from 'vitest';",
      "test('bench gate fails on the base', () => {",
      "  throw new Error('red');",
      "});",
      "",
    ].join("\n"),
    "base",
    {
      file: "packages/core/bench/added.test.ts",
      seed(repo) {
        mkdirSync(join(repo, "packages/core"), { recursive: true });
        writeFileSync(join(repo, "packages/core/package.json"), '{"name":"@gwenjs/core"}\n');
      },
      pathPrefix: dir,
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /gwenSourceAliases\(\)/);
  assert.match(output, /vitest\.aliases\.ts/);
  assert.equal(result.status, 0, output);
});

test("verify-red does not count a passing wasm test as red", () => {
  const wasmFile = "packages/core/tests/integration-wasm/added.test.ts";
  const result = runVerifyRed(
    ["import { it } from 'vitest';", "it('passes on the base', () => {});", ""].join("\n"),
    "base",
    {
      file: wasmFile,
      seed(dir) {
        mkdirSync(join(dir, "packages/core/wasm/light"), { recursive: true });
        writeFileSync(join(dir, "packages/core/package.json"), "{}\n");
        writeFileSync(join(dir, "packages/core/vitest.wasm.config.ts"), "export default {};\n");
        writeFileSync(join(dir, "packages/core/wasm/light/gwen_core_bg.wasm"), "wasm\n");
      },
      pathPrefix: writeFakePnpm(),
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /passes on the base/);
  assert.notEqual(result.status, 0, output);
  assert.match(output, /NOT RED packages\/core\/tests\/integration-wasm\/added\.test\.ts/);
});

const fakePnpmDirs = [];

function writeFakePnpm() {
  const dir = mkdtempSync(join(tmpdir(), "gwen-fake-pnpm-"));
  fakePnpmDirs.push(dir);
  const bin = join(dir, "pnpm");
  writeFileSync(
    bin,
    [
      "#!/bin/sh",
      'out=""',
      'prev=""',
      'for arg in "$@"; do',
      '  if [ "$prev" = "--outputFile" ]; then',
      '    out="$arg"',
      "  fi",
      '  prev="$arg"',
      "done",
      'case "$*" in',
      "  *vitest.wasm.config.ts*)",
      '    if [ -n "$out" ]; then',
      '      printf \'%s\\n\' \'{"testResults":[{"assertionResults":[{"fullName":"passes on the base","status":"passed"}]}]}\' > "$out"',
      "    fi",
      "    exit 0",
      "    ;;",
      "  *vitest*)",
      '    echo "No test files found" >&2',
      "    exit 1",
      "    ;;",
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  return dir;
}

/**
 * Run verify-red.sh in a clean checkout of this repository's HEAD, as the CI
 * job does: real pnpm, no node_modules, no WASM artifacts.
 *
 * @param {Record<string, string>} files paths relative to the repo root
 * @returns {{ status: number | null, output: string }}
 */
function runVerifyRedOnRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-repo-"));
  rmSync(dir, { recursive: true, force: true });
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  assert.equal(head.status, 0, head.stderr);
  const base = head.stdout.trim();
  git(root, ["worktree", "add", "--detach", dir, base]);
  try {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "--no-verify", "-m", "fixture"]);
    const env = {
      ...process.env,
      HYGIENE_BASE: base,
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      PR_NUMBER: "",
      PR_REPO: "",
    };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key.startsWith("VITEST") || key === "NODE_CHANNEL_FD") {
        delete env[key];
      }
    }
    const result = spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", dir], { cwd: root });
    rmSync(dir, { recursive: true, force: true });
  }
}

test("verify-red runs a real Vitest file without WASM or a build", () => {
  const file = "packages/core/tests/verify-red-fixture.test.ts";
  const { status, output } = runVerifyRedOnRepo({
    [file]: [
      "import { describe, expect, it } from 'vitest';",
      "import { defineComponent, Types } from '@gwenjs/core';",
      "",
      "describe('verify-red fixture', () => {",
      "  it('fails on the base', () => {",
      "    const Probe = defineComponent({ name: 'VerifyRedProbe', schema: { x: Types.f32 } });",
      "    expect(Probe.name).toBe('not the base');",
      "  });",
      "});",
      "",
    ].join("\n"),
  });
  assert.doesNotMatch(output, /build:ts/);
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: RED packages\/core\/tests\/verify-red-fixture\.test\.ts/);
});

const demoRoot = '{"private":true,"scripts":{"build:ts":"node build-ts.mjs"}}\n';
const demoPkg = `${JSON.stringify({ name: "demo", private: true, type: "module", devDependencies: { vitest: "4.1.2" } })}\n`;
const demoWs = 'packages:\n  - "packages/*"\n';
const demoCfg = (body) =>
  `import { defineConfig } from "vitest/config";\nexport default defineConfig({ test: { ${body} } });\n`;
const passDist = `import { expect, it } from "vitest";\nimport { existsSync } from "node:fs";\nit("passes on the base when dist exists", () => { expect(existsSync("dist/built.js")).toBe(true); });\n`;
const failBase = `import { expect, it } from "vitest";\nit("fails on the base", () => { expect(1).toBe(2); });\n`;
const noDist = `import { expect, it } from "vitest";\nimport { existsSync } from "node:fs";\nit("sees no package dist", () => { expect(existsSync("dist")).toBe(false); });\n`;
const passBuild = `import { mkdirSync, writeFileSync } from "node:fs";\nmkdirSync("packages/demo/dist", { recursive: true });\nwriteFileSync("packages/demo/dist/built.js", "");\n`;
let demoLockText = null;

function demoLock() {
  if (demoLockText !== null) return demoLockText;
  const dir = mkdtempSync(join(tmpdir(), "gwen-vr-lock-"));
  try {
    mkdirSync(join(dir, "packages/demo"), { recursive: true });
    writeFileSync(join(dir, "package.json"), demoRoot);
    writeFileSync(join(dir, "pnpm-workspace.yaml"), demoWs);
    writeFileSync(join(dir, "packages/demo/package.json"), demoPkg);
    // The repo lock gives pnpm its versions: the fixture installs from the repo store.
    writeFileSync(join(dir, "pnpm-lock.yaml"), readFileSync(join(root, "pnpm-lock.yaml"), "utf8"));
    const ran = spawnSync(
      "pnpm",
      ["install", "--lockfile-only", "--ignore-scripts", "--prefer-offline"],
      {
        cwd: dir,
        encoding: "utf8",
        env: withoutGitHookEnv(process.env),
      },
    );
    assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
    demoLockText = readFileSync(join(dir, "pnpm-lock.yaml"), "utf8");
    return demoLockText;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runDedicated(build, files) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-vr-ded-"));
  const env0 = withoutGitHookEnv(process.env);
  try {
    git(dir, ["init", "-b", "base"]);
    mkdirSync(join(dir, "packages/demo"), { recursive: true });
    writeFileSync(join(dir, "package.json"), demoRoot);
    writeFileSync(join(dir, "pnpm-workspace.yaml"), demoWs);
    writeFileSync(join(dir, "pnpm-lock.yaml"), demoLock());
    writeFileSync(join(dir, "build-ts.mjs"), build);
    writeFileSync(join(dir, "packages/demo/package.json"), demoPkg);
    writeFileSync(
      join(dir, "packages/demo/vitest.config.ts"),
      demoCfg(
        'include: ["tests/**/*.test.ts"], exclude: ["tests/bundle.test.ts", "tests/bundle-again.test.ts"]',
      ),
    );
    writeFileSync(
      join(dir, "packages/demo/vitest.bundle.config.ts"),
      demoCfg('name: "bundle", include: ["tests/bundle.test.ts", "tests/bundle-again.test.ts"]'),
    );
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "--no-verify", "-m", "base"]);
    const base = spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8", env: env0 });
    assert.equal(base.status, 0, base.stderr);
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "--no-verify", "-m", "fixture"]);
    const env = {
      ...env0,
      HYGIENE_BASE: base.stdout.trim(),
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      PR_NUMBER: "",
      PR_REPO: "",
    };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key.startsWith("VITEST") || key === "NODE_CHANNEL_FD")
        delete env[key];
    }
    const result = spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    const listed = spawnSync("git", ["worktree", "list", "--porcelain"], {
      cwd: dir,
      encoding: "utf8",
      env: env0,
    });
    for (const line of (listed.stdout ?? "").split("\n")) {
      if (!line.startsWith("worktree ") || line.slice("worktree ".length) === dir) continue;
      const wt = line.slice("worktree ".length);
      spawnSync("git", ["worktree", "remove", "--force", wt], { cwd: dir, env: env0 });
      rmSync(wt, { recursive: true, force: true });
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildHits(output) {
  const hits = output.match(/verify-red: pnpm build:ts in /g);
  return hits ? hits.length : 0;
}

test("verify-red runs a dedicated-config file after one build of the base and keeps a test that passes there not red", () => {
  const { status, output } = runDedicated(passBuild, {
    "packages/demo/tests/bundle.test.ts": passDist,
  });
  assert.match(output, /runs with packages\/demo\/vitest\.bundle\.config\.ts/);
  assert.match(
    output,
    /NOT RED packages\/demo\/tests\/bundle\.test\.ts :: passes on the base when dist exists/,
  );
  assert.equal(buildHits(output), 1, output);
  assert.equal(status, 1, output);
});

test("verify-red judges a dedicated-config test that fails on the base red", () => {
  const { status, output } = runDedicated(passBuild, {
    "packages/demo/tests/bundle.test.ts": failBase,
  });
  assert.match(output, /verify-red: RED packages\/demo\/tests\/bundle\.test\.ts/);
  assert.equal(status, 0, output);
});

test("verify-red exits 2 when the base build fails", () => {
  const { status, output } = runDedicated("process.exit(1);\n", {
    "packages/demo/tests/bundle.test.ts": failBase,
  });
  assert.match(output, /pnpm build:ts failed on the base/);
  assert.equal(status, 2, output);
});

test("verify-red removes the base dist after a dedicated-config group", () => {
  const { status, output } = runDedicated(passBuild, {
    "packages/demo/tests/bundle-again.test.ts": passDist,
    "packages/demo/tests/bundle.test.ts": passDist,
    "packages/demo/tests/plain.test.ts": noDist,
  });
  assert.match(output, /NOT RED packages\/demo\/tests\/plain\.test\.ts :: sees no package dist/);
  assert.match(
    output,
    /NOT RED packages\/demo\/tests\/bundle\.test\.ts :: passes on the base when dist exists/,
  );
  assert.equal(buildHits(output), 2, output);
  assert.equal(status, 1, output);
});

test("verify-red counts a real Vitest file red when it imports a module the PR adds", () => {
  // A production module (under src/): never copied onto the base.
  const { status, output } = runVerifyRedOnRepo({
    "packages/core/src/verify-red-fixture-lib.ts": "export const answer = 42;\n",
    "packages/core/tests/verify-red-fixture.test.ts": [
      "import { expect, it } from 'vitest';",
      "import { answer } from '../src/verify-red-fixture-lib';",
      "",
      "it('answers 42', () => {",
      "  expect(answer).toBe(42);",
      "});",
      "",
    ].join("\n"),
  });
  assert.equal(status, 0, output);
  assert.match(output, /FAIL answers 42 \(base load error/);
  assert.match(output, /verify-red: RED packages\/core\/tests\/verify-red-fixture\.test\.ts/);
});

test("verify-red runs a real Vitest file on the base with the fixture the PR adds", () => {
  const { status, output } = runVerifyRedOnRepo({
    "packages/core/tests/fixtures/verify-red-fixture-lib.ts": "export const answer = 42;\n",
    "packages/core/tests/verify-red-fixture.test.ts": [
      "import { expect, it } from 'vitest';",
      "import { answer } from './fixtures/verify-red-fixture-lib.js';",
      "",
      "it('answers 42', () => {",
      "  expect(answer).toBe(42);",
      "});",
      "",
    ].join("\n"),
  });
  assert.match(output, /NOT RED packages\/core\/tests\/verify-red-fixture\.test\.ts :: answers 42/);
  assert.notEqual(status, 0, output);
});

test("verify-red runs an example test with its example:test config and counts it red", () => {
  // Each name fails on a correct run: source alias, harness config, example cwd.
  const file = "examples/platformer-2d/tests/verify-red-fixture.test.ts";
  const { status, output } = runVerifyRedOnRepo({
    [file]: [
      "import { expect, it } from 'vitest';",
      "import { defineComponent, Types } from '@gwenjs/core';",
      "",
      "it('reads core from source', () => {",
      "  const Probe = defineComponent({ name: 'VerifyRedExampleProbe', schema: { x: Types.f32 } });",
      "  expect(Probe.name).toBe('not the base');",
      "});",
      "",
      "it('runs with the example:test config', ({ task }) => {",
      "  expect(task.timeout).not.toBe(60000);",
      "});",
      "",
      "it('runs in the example directory', () => {",
      "  expect(process.cwd().endsWith('examples/platformer-2d')).toBe(false);",
      "});",
      "",
    ].join("\n"),
  });
  assert.equal(status, 0, output);
  assert.match(
    output,
    /verify-red: RED examples\/platformer-2d\/tests\/verify-red-fixture\.test\.ts/,
  );
  assert.match(output, /FAIL reads core from source/);
  assert.match(output, /FAIL runs with the example:test config/);
  assert.match(output, /FAIL runs in the example directory/);
  assert.doesNotMatch(output, /not verifiable/);
  assert.doesNotMatch(output, /Cannot find package/);
});

test("verify-red removes the example wrapper when the script is killed during vitest", async () => {
  // The base run cannot load the file (a load error), so the run on this checkout writes the wrapper
  // and blocks in vitest. The fake pnpm tells the two runs apart by the worktree path of the base.
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-kill-"));
  const marker = join(dir, "vitest-started");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "pnpm"),
    [
      "#!/bin/sh",
      '[ "$1" = install ] && exit 0',
      'out=""; prev=""',
      'for arg in "$@"; do [ "$prev" = "--outputFile" ] && out="$arg"; prev="$arg"; done',
      'case "$PWD" in',
      "  /tmp/gwen-verify-red.*)",
      '    printf \'%s\' \'{"testResults":[{"status":"failed","message":"Cannot find module","assertionResults":[]}]}\' > "$out"',
      "    exit 0 ;;",
      "esac",
      `: > ${JSON.stringify(marker)}`,
      "exec sleep 120",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "pnpm"), 0o755);
  const repo = join(dir, "repo");
  const wrapper = join(repo, "examples/demo/vr-example.config.mjs");
  mkdirSync(join(repo, "examples/_harness"), { recursive: true });
  mkdirSync(join(repo, "examples/demo/tests"), { recursive: true });
  git(repo, ["init", "-b", "base"]);
  writeFileSync(join(repo, "examples/_harness/vitest.config.mjs"), "export default {};\n");
  writeFileSync(
    join(repo, "examples/demo/package.json"),
    JSON.stringify({
      name: "demo",
      scripts: { "example:test": "vitest run --config ../_harness/vitest.config.mjs" },
    }),
  );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "base"]);
  git(repo, ["checkout", "-b", "change"]);
  writeFileSync(
    join(repo, "examples/demo/tests/added.test.ts"),
    "import { it } from 'vitest';\nit('is new', () => {});\n",
  );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "add test"]);
  const env = {
    ...withoutGitHookEnv(process.env),
    HYGIENE_BASE: "base",
    GH_TOKEN: "",
    GITHUB_TOKEN: "",
    PR_NUMBER: "",
    PR_REPO: "",
    // mktemp files of the killed script land in dir, which the finally below removes.
    TMPDIR: dir,
  };
  env.PATH = `${bin}:${env.PATH ?? ""}`;
  const child = spawn("bash", [join(root, "scripts/verify-red.sh")], {
    cwd: repo,
    env,
    detached: true,
    stdio: "ignore",
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  try {
    for (let tries = 0; !existsSync(marker) && tries < 600; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(existsSync(wrapper), true, "vitest never started on this checkout");
    process.kill(-child.pid, "SIGTERM");
    await closed;
    assert.equal(existsSync(wrapper), false, "the wrapper stays in the checkout after the kill");
  } finally {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // the group is already gone: nothing to kill
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify-red documents that a changed Playwright spec is not verifiable", () => {
  const script = readFileSync(join(root, "scripts/verify-red.sh"), "utf8");
  const header = script.slice(0, script.indexOf("\nset -u"));
  assert.match(header, /Playwright/);
  assert.match(header, /e2e\/\*\.spec\.ts/);
  assert.match(header, /exits? 2/);
});

test("verify-red reports not verifiable when a test needs a WASM build", () => {
  const file = "packages/physics3d-fracture/tests/voronoi-fracture.test.ts";
  const current = readFileSync(join(root, file), "utf8");
  const { status, output } = runVerifyRedOnRepo({
    [file]: `${current}\nit('verify-red fixture needs the fracture wasm', () => {\n  expect(1).toBe(1);\n});\n`,
  });
  assert.equal(status, 2, output);
  assert.match(output, /does not load on the head either/);
  assert.doesNotMatch(output, /verify-red: RED /);
});

/**
 * Parses a tsconfig file, which is JSONC: `//` and `/* *\/` comments outside
 * strings are dropped before JSON.parse.
 *
 * @param {string} file
 * @returns {any}
 */
function readJsonc(file) {
  const text = readFileSync(file, "utf8");
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else {
      out += char;
    }
  }
  return JSON.parse(out);
}

test("pnpm typecheck includes the core and renderer test projects", () => {
  const rootPackage = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const typecheck = rootPackage.scripts.typecheck;
  assert.match(typecheck, /tsconfig\.test\.json/);
  const core = readJsonc(join(root, "packages/core/tsconfig.test.json"));
  const renderer = readJsonc(join(root, "packages/renderer-core/tsconfig.test.json"));
  assert.ok(core.include.includes("tests"));
  assert.ok(renderer.include.includes("tests"));
  assert.ok(Array.isArray(core.exclude));
  assert.ok(core.exclude.every((item) => item.endsWith(".ts")));
  for (const file of [
    "tests/integration-wasm/p1-error-policy.test.ts",
    "tests/integration-wasm/p54-stale-physics-handles.test.ts",
    "tests/integration-wasm/wasm-errors.test.ts",
  ]) {
    assert.ok(!core.exclude.includes(file), `${file} is excluded from the test typecheck`);
  }
  assert.ok(Array.isArray(renderer.exclude));
  assert.ok(renderer.exclude.every((item) => item.endsWith(".ts")));
});

test("verify-red prints KEEP-ONLY for a changed file with no new test name", () => {
  const kept = ["import test from 'node:test';", "test('kept', () => {});", ""].join("\n");
  const result = runVerifyRed(`${kept}// a comment changes the file\n`, "base", {
    seed(dir) {
      writeFileSync(join(dir, "added.test.mjs"), kept);
    },
  });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /verify-red: KEEP-ONLY added\.test\.mjs/);
  assert.doesNotMatch(output, /verify-red: RED /);
  assert.doesNotMatch(output, /every checked test group failed on the base/);
});

/**
 * The env map of one step of one job, read from the YAML lines.
 *
 * @param {string} yaml
 * @param {string} job
 * @param {string} step
 * @returns {Record<string, string>}
 */
function stepEnv(yaml, job, step) {
  const lines = jobBlock(yaml, job).split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `- name: ${step}`);
  assert.notEqual(start, -1, `${job} has no step ${step}`);
  const indent = (lines[start] ?? "").indexOf("-");
  /** @type {Record<string, string>} */
  const env = {};
  let inEnv = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line.trim() === "") continue;
    const depth = line.length - line.trimStart().length;
    if (depth <= indent) break;
    if (depth === indent + 2) {
      inEnv = line.trim() === "env:";
      continue;
    }
    if (!inEnv) continue;
    const match = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (match) env[match[1] ?? ""] = match[2] ?? "";
  }
  return env;
}

/**
 * Resolve the HYGIENE_BASE value of a step for one event, as Actions would.
 *
 * @param {string} value
 * @param {'pull_request' | 'push'} event
 * @returns {string}
 */
function resolveBase(value, event) {
  const baseRef = event === "pull_request" ? "main" : "";
  const conditional = value.match(
    /^\$\{\{\s*github\.event_name\s*==\s*'pull_request'\s*&&\s*format\('origin\/\{0\}',\s*github\.base_ref\)\s*\|\|\s*'([^']*)'\s*\}\}$/,
  );
  if (conditional) return event === "pull_request" ? `origin/${baseRef}` : (conditional[1] ?? "");
  return value.replace(/\$\{\{\s*github\.base_ref\s*\}\}/g, baseRef);
}

test("the diff hygiene step diffs against the pull request base", () => {
  const yaml = readCi();
  const hygiene = stepEnv(yaml, "agent-hygiene", "Diff hygiene");
  assert.ok("HYGIENE_BASE" in hygiene, JSON.stringify(hygiene));
  assert.equal(resolveBase(hygiene.HYGIENE_BASE ?? "", "pull_request"), "origin/main");
  assert.equal(resolveBase(hygiene.HYGIENE_BASE ?? "", "push"), "origin/v1-alpha");
  const contractStep = stepEnv(yaml, "agent-hygiene", "PR contract");
  assert.equal(resolveBase(contractStep.HYGIENE_BASE ?? "", "pull_request"), "origin/main");
  const red = stepEnv(yaml, "verify-red", "Verify red");
  assert.equal(resolveBase(red.HYGIENE_BASE ?? "", "pull_request"), "origin/main");
});

test("verify-red warns instead of blocking a helper test name that passes in the base run", () => {
  const helper = [
    "import test from 'node:test';",
    "export function conformance() {",
    "  test('shared case', () => {});",
    "}",
    "",
  ].join("\n");
  const base = [
    "import test from 'node:test';",
    "import { conformance } from './helper.mjs';",
    "conformance();",
    "test('old', () => {});",
    "",
  ].join("\n");
  const result = runVerifyRed(`${base}test('new', () => { throw new Error('red'); });\n`, "base", {
    seed(dir) {
      writeFileSync(join(dir, "helper.mjs"), helper);
      writeFileSync(join(dir, "added.test.mjs"), base);
    },
  });
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /passes in the base run: shared case/);
  assert.match(output, /verify-red: RED added\.test\.mjs/);
});

const crateToml = [
  "[package]",
  'name = "verify-red-demo"',
  'version = "0.1.0"',
  'edition = "2021"',
  "",
  "[workspace]",
  "",
].join("\n");

/**
 * @param {string} dir
 * @param {string} lib
 */
function writeCrate(dir, lib) {
  mkdirSync(join(dir, "crates/demo/src"), { recursive: true });
  writeFileSync(join(dir, "crates/demo/Cargo.toml"), crateToml);
  writeFileSync(join(dir, "crates/demo/src/lib.rs"), lib);
}

test("verify-red blocks a new Cargo integration test that passes on the base", () => {
  const result = runVerifyRed(
    ["#[test]", "fn one_is_one() {", "    assert_eq!(verify_red_demo::one(), 1);", "}", ""].join(
      "\n",
    ),
    "base",
    {
      file: "crates/demo/tests/added.rs",
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 1, output);
  assert.match(output, /verify-red: NOT RED crates\/demo\/tests\/added\.rs :: one_is_one/);
});

test("verify-red counts a Cargo integration test red when it does not compile on the base", () => {
  const result = runVerifyRed(
    ["#[test]", "fn two_is_two() {", "    assert_eq!(verify_red_demo::two(), 2);", "}", ""].join(
      "\n",
    ),
    "base",
    {
      file: "crates/demo/tests/added.rs",
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
      },
      headSeed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n\npub fn two() -> i32 {\n    2\n}\n");
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /FAIL two_is_two \(base load error/);
  assert.match(output, /verify-red: RED crates\/demo\/tests\/added\.rs/);
});

test("verify-red prints KEEP-ONLY for a new inline Rust test it cannot judge by name", () => {
  const lib = "pub fn one() -> i32 {\n    1\n}\n";
  const result = runVerifyRed(
    `${lib}\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn inline_one() {\n        assert_eq!(super::one(), 1);\n    }\n}\n`,
    "base",
    {
      file: "crates/demo/src/lib.rs",
      seed(dir) {
        writeCrate(dir, lib);
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(
    output,
    /verify-red: KEEP-ONLY crates\/demo\/src\/lib\.rs \(inline Rust tests: not verifiable by test name\)/,
  );
  assert.doesNotMatch(output, /verify-red: RED /);
});

test("verify-red runs the base and the head Cargo builds in separate target dirs", () => {
  const target = mkdtempSync(join(tmpdir(), "gwen-verify-red-target-"));
  try {
    const result = runVerifyRed(
      ["#[test]", "fn two_is_two() {", "    assert_eq!(verify_red_demo::two(), 2);", "}", ""].join(
        "\n",
      ),
      "base",
      {
        file: "crates/demo/tests/added.rs",
        seed(dir) {
          writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
        },
        headSeed(dir) {
          writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n\npub fn two() -> i32 {\n    2\n}\n");
        },
        env: { CARGO_TARGET_DIR: target },
      },
    );
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /verify-red: RED crates\/demo\/tests\/added\.rs/);
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
});

test("verify-red keeps a Cargo test file with only wasm tests as KEEP-ONLY", () => {
  for (const source of [
    [
      "use wasm_bindgen_test::*;",
      "",
      "#[wasm_bindgen_test]",
      "fn wasm_only() {",
      "    assert_eq!(1, 1);",
      "}",
      "",
    ],
    [
      '#[cfg(target_arch = "wasm32")]',
      "#[test]",
      "fn wasm_gated() {",
      "    assert_eq!(1, 1);",
      "}",
      "",
    ],
  ]) {
    const result = runVerifyRed(source.join("\n"), "base", {
      file: "crates/demo/tests/wasm.rs",
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
      },
    });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status, 0, `${source.join("\n")}\n${output}`);
    assert.match(
      output,
      /verify-red: KEEP-ONLY crates\/demo\/tests\/wasm\.rs \(wasm-only Rust tests: not verifiable natively\)/,
    );
  }
});

test("verify-red still fails another passing test when a Cargo file runs no test", () => {
  const result = runVerifyRed(
    ["#[cfg(any())]", "#[test]", "fn never_built() {", "    assert_eq!(1, 1);", "}", ""].join("\n"),
    "base",
    {
      file: "crates/demo/tests/gated.rs",
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
      },
      headSeed(dir) {
        writeFileSync(
          join(dir, "added.test.mjs"),
          [
            "import assert from 'node:assert/strict';",
            "import test from 'node:test';",
            "test('passes on the base', () => {",
            "  assert.equal(1, 1);",
            "});",
            "",
          ].join("\n"),
        );
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 1, output);
  assert.match(
    output,
    /verify-red: KEEP-ONLY crates\/demo\/tests\/gated\.rs \(no test runs natively on the base or the head\)/,
  );
  assert.match(output, /verify-red: NOT RED added\.test\.mjs/);
});

test("verify-red installs the same pinned Rust toolchain as the rust job", () => {
  const yaml = readCi();
  const toolchain = (id) => {
    const lines = jobBlock(yaml, id).split(/\r?\n/);
    const start = lines.findIndex((line) => /^\s*- uses: dtolnay\/rust-toolchain@/.test(line));
    if (start === -1) return null;
    const out = [(lines[start] ?? "").trim()];
    for (let i = start + 1; i < lines.length && !/^\s*- /.test(lines[i] ?? ""); i++)
      out.push((lines[i] ?? "").trim());
    // An `if:` gate is not part of the pin.
    return out.filter((line) => line !== "" && !line.startsWith("if:")).join("\n");
  };
  const rust = toolchain("rust");
  assert.ok(rust, "rust job has no toolchain step");
  assert.equal(toolchain("verify-red"), rust);
});

const oldNative = [
  "#[test]",
  "fn old_native() {",
  "    assert_eq!(verify_red_demo::one(), 1);",
  "}",
  "",
].join("\n");

test("verify-red keeps a wasm-only test added to an existing Cargo test file", () => {
  const result = runVerifyRed(
    `${oldNative}\n#[cfg(target_arch = "wasm32")]\n#[test]\nfn new_wasm() {}\n`,
    "base",
    {
      file: "crates/demo/tests/existing.rs",
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
        mkdirSync(join(dir, "crates/demo/tests"), { recursive: true });
        writeFileSync(join(dir, "crates/demo/tests/existing.rs"), oldNative);
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(
    output,
    /verify-red: KEEP-ONLY crates\/demo\/tests\/existing\.rs \(wasm-only Rust tests: not verifiable natively\)/,
  );
  assert.doesNotMatch(output, /NOT RED/);
});

test("verify-red counts a failing test added to an existing Cargo test file red", () => {
  const result = runVerifyRed(
    `${oldNative}\n#[test]\nfn new_red() {\n    assert_eq!(verify_red_demo::one(), 2);\n}\n`,
    "base",
    {
      file: "crates/demo/tests/existing.rs",
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
        mkdirSync(join(dir, "crates/demo/tests"), { recursive: true });
        writeFileSync(join(dir, "crates/demo/tests/existing.rs"), oldNative);
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /KEEP old_native/);
  assert.match(output, /FAIL new_red/);
  assert.match(output, /verify-red: RED crates\/demo\/tests\/existing\.rs/);
});

// The verify-red job's dtolnay/rust-toolchain step writes CARGO_TERM_COLOR=always
// to GITHUB_ENV (CI run 37808189647, PR #146): the script must read Cargo
// output with that variable set.
const coloredCargo = { CARGO_TERM_COLOR: "always", CLICOLOR_FORCE: "1" };

test("verify-red counts a Cargo test red when it does not compile on the base with CARGO_TERM_COLOR=always", () => {
  const result = runVerifyRed(
    ["#[test]", "fn two_is_two() {", "    assert_eq!(verify_red_demo::two(), 2);", "}", ""].join(
      "\n",
    ),
    "base",
    {
      file: "crates/demo/tests/added.rs",
      env: coloredCargo,
      seed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n");
      },
      headSeed(dir) {
        writeCrate(dir, "pub fn one() -> i32 {\n    1\n}\n\npub fn two() -> i32 {\n    2\n}\n");
      },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(result.status, 0, output);
  assert.match(output, /FAIL two_is_two \(base load error: error\[E0425\]/);
  assert.match(output, /verify-red: RED crates\/demo\/tests\/added\.rs/);
});

test("the verify-red job gets CARGO_TERM_COLOR from its toolchain step and the script turns it off", () => {
  const lines = readCi().split("\n");
  const start = lines.findIndex((line) => /^ {2}verify-red:\s*$/.test(line));
  assert.ok(start >= 0);
  let end = start + 1;
  while (end < lines.length && !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[end] ?? "")) end++;
  assert.match(lines.slice(start, end).join("\n"), /dtolnay\/rust-toolchain@/);
  const script = readFileSync(join(root, "scripts/verify-red.sh"), "utf8");
  const cargoRuns = script
    .split("\n")
    .filter((line) => /\bcargo test\b/.test(line) && !/^\s*#/.test(line));
  assert.ok(cargoRuns.length > 0);
  for (const line of cargoRuns) assert.match(line, /CARGO_TERM_COLOR=never/, line);
});

/** Deny set from issue #80. `-D warnings` makes each deny fail the job. */
const RUST_LINT_DENY = [
  "unsafe_op_in_unsafe_fn",
  "unwrap_used",
  "expect_used",
  "panic",
  "todo",
  "unimplemented",
  "unreachable",
  "undocumented_unsafe_blocks",
  "missing_safety_doc",
  "allow_attributes_without_reason",
];

test("rust-lint job runs fmt and the clippy deny set and ci-status reads it", () => {
  const yaml = readCi();
  const job = jobBlock(yaml, "rust-lint");
  assert.match(job, /cargo fmt --all --check/);
  assert.match(job, /cargo clippy --workspace --all-targets -- -D warnings/);
  assert.match(job, /cargo clippy -p gwen-core --all-targets --features physics2d -- -D warnings/);
  assert.match(job, /cargo clippy -p gwen-core --all-targets --features physics3d -- -D warnings/);
  assert.match(
    job,
    /cargo clippy -p gwen-core --all-targets --features build-tools -- -D warnings/,
  );
  assert.match(
    job,
    /cargo clippy -p gwen-core --lib --target wasm32-unknown-unknown -- -D warnings/,
  );
  assert.match(
    job,
    /cargo clippy -p gwen-core --lib --target wasm32-unknown-unknown --features physics2d -- -D warnings/,
  );
  assert.match(
    job,
    /cargo clippy -p gwen-core --lib --target wasm32-unknown-unknown --features physics3d -- -D warnings/,
  );
  const status = jobBlock(yaml, "ci-status");
  assert.match(status, /(?:needs:\s*\[[^\]]*rust-lint|^\s+- rust-lint$)/m);
  assert.match(status, /needs\['rust-lint'\]\.result/);
  // The pinned dtolnay action rejects an empty toolchain input. It does not
  // read rust-toolchain.toml unless that input is set to the same channel.
  // The bench job runs cargo for the solver presets. Without this pin, rustup
  // blocks inside execFileSync and the job hits the six-hour cancel.
  // rust-toolchain.toml also asks for rustfmt and clippy. Two parallel cargo
  // processes download those components and the rename races. The action
  // installs them once when `components` is set.
  for (const id of ["rust", "rust-lint", "storage-bench", "verify-red", "bench"]) {
    const block = jobBlock(yaml, id);
    assert.match(block, /toolchain:\s*"1\.99\.0"/, id);
    assert.match(block, /components:\s*rustfmt,\s*clippy/, id);
  }
  const cargo = readFileSync(join(root, "Cargo.toml"), "utf8");
  for (const lint of RUST_LINT_DENY) {
    assert.match(cargo, new RegExp(`^${lint}\\s*=\\s*"deny"`, "m"), lint);
  }
});

/**
 * One key of the `on:` block, from its line to the next key.
 *
 * @param {string} on
 * @param {string} key
 * @returns {string}
 */
function onKeyBlock(on, key) {
  const lines = on.split("\n");
  const start = lines.findIndex((line) => line === `  ${key}:`);
  assert.ok(start !== -1, key);
  let end = start + 1;
  while (end < lines.length && !/^ {2}[A-Za-z0-9_-]+:/.test(lines[end] ?? "")) end++;
  return lines.slice(start, end).join("\n");
}

/**
 * Env lines of the "Resolve mode" step.
 *
 * @param {string} yaml
 * @returns {string[]}
 */
function resolveModeEnv(yaml) {
  const lines = jobBlock(yaml, "changes").split("\n");
  const nameAt = lines.findIndex((line) => line === "      - name: Resolve mode");
  assert.ok(nameAt !== -1, "Resolve mode step is missing");
  const envAt = lines.findIndex((line, index) => index > nameAt && line === "        env:");
  assert.ok(envAt !== -1 && envAt > nameAt, "Resolve mode env is missing");
  /** @type {string[]} */
  const body = [];
  for (let i = envAt + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.startsWith("          ")) break;
    body.push(line);
  }
  return body;
}

/**
 * Shell of the "Resolve mode" step, YAML indent removed.
 *
 * @param {string} yaml
 * @returns {string}
 */
function resolveModeScript(yaml) {
  const lines = jobBlock(yaml, "changes").split("\n");
  const nameAt = lines.findIndex((line) => line === "      - name: Resolve mode");
  assert.ok(nameAt !== -1, "Resolve mode step is missing");
  const runAt = lines.findIndex((line, index) => index > nameAt && line === "        run: |");
  assert.ok(runAt !== -1 && runAt > nameAt, "Resolve mode run is missing");
  /** @type {string[]} */
  const body = [];
  for (let i = runAt + 1; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (line === "") {
      body.push("");
      continue;
    }
    if (!line.startsWith("          ")) break;
    body.push(line.slice(10));
  }
  assert.ok(body.some((line) => line.includes('>> "$GITHUB_OUTPUT"')));
  return `${body.join("\n")}\n`;
}

/**
 * @param {string} script
 * @param {Record<string, string>} env
 * @returns {Record<string, string>}
 */
function runResolveMode(script, env) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-resolve-mode-"));
  const output = join(dir, "github-output.txt");
  try {
    writeFileSync(join(dir, "resolve.sh"), script);
    const result = spawnSync("bash", ["resolve.sh"], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, ...env, GITHUB_OUTPUT: output },
    });
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    /** @type {Record<string, string>} */
    const outputs = {};
    const text = existsSync(output) ? readFileSync(output, "utf8") : "";
    for (const line of text.split("\n")) {
      if (line === "") continue;
      const eq = line.indexOf("=");
      assert.ok(eq > 0, line);
      outputs[line.slice(0, eq)] = line.slice(eq + 1);
    }
    return outputs;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * @param {string} yaml
 * @returns {string[]}
 */
function jobIds(yaml) {
  const marker = "\njobs:\n";
  const start = yaml.indexOf(marker);
  assert.ok(start !== -1);
  return [...yaml.slice(start + marker.length).matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)].map(
    (match) => match[1] ?? "",
  );
}

const MIRI_FULL_PHYSICS_COMMANDS = [
  "cargo +${{ env.MIRI_TOOLCHAIN }} miri test -p gwen-core --features physics2d --test physics_step_miri --test physics2d_events",
  "cargo +${{ env.MIRI_TOOLCHAIN }} miri test -p gwen-core --features physics3d --test physics_step_miri --test physics3d_events",
];

const MIRI_SHARDS = [
  "rust-miri-full",
  "rust-miri-full-archetype",
  "rust-miri-full-rest",
  "rust-miri-full-direction",
  "rust-miri-full-tail",
];

/**
 * @param {string} job
 * @returns {string[]}
 */
function miriRunLines(job) {
  return [...job.matchAll(/^ {8}run: (.+)$/gm)].map((match) => match[1] ?? "");
}

/**
 * The gwen-core targets one job runs: "lib" for `--lib`, the binary name for `--test <name>`.
 * @param {string} job
 * @returns {string[]}
 */
function gwenCoreTargets(job) {
  const targets = [];
  for (const command of miriRunLines(job)) {
    if (!command.includes("-p gwen-core")) continue;
    for (const match of command.matchAll(/ --(lib|test)(?: ([A-Za-z0-9_]+))?(?= |$)/g)) {
      targets.push(match[1] === "lib" ? "lib" : (match[2] ?? ""));
    }
  }
  return targets;
}

/**
 * The `#[test]` function names of crates/gwen-core/tests/module_direction.rs.
 * @returns {string[]}
 */
function moduleDirectionTests() {
  const lines = readFileSync(
    join(root, "crates/gwen-core/tests/module_direction.rs"),
    "utf8",
  ).split("\n");
  const names = [];
  lines.forEach((line, index) => {
    if (line.trim() !== "#[test]") return;
    const found = (lines[index + 1] ?? "").match(/^fn ([A-Za-z0-9_]+)\(/);
    assert.ok(found, `no test function after line ${index + 1}`);
    names.push(found[1] ?? "");
  });
  return names;
}

test("ci.yml runs the full Miri job by schedule and manual dispatch only", () => {
  const on = onBlock(readCi());
  assert.match(on, /schedule:\n {4}- cron: "0 6 \* \* 1"/);
  const dispatch = onKeyBlock(on, "workflow_dispatch");
  assert.match(dispatch, /^ {4}inputs:\n {6}miri_full:\n/m);
  assert.match(dispatch, /description: run only the full Miri job/);
  assert.match(dispatch, /type: boolean/);
  assert.match(dispatch, /default: true/);
  assert.match(on, /push:\n {4}branches: \[main, v1-alpha, "hardening\/\*\*"\]/);
  const pull = onKeyBlock(on, "pull_request");
  assert.match(pull, /pull_request:/);
  assert.equal(pull.includes("\n    branches:"), false);
  assert.equal(pull.includes("\n    paths:"), false);
  assert.equal(on.split("\n").filter((line) => line === "  schedule:").length, 1);
  assert.equal(on.split("\n").filter((line) => line === "  workflow_dispatch:").length, 1);
});

test("Resolve mode never selects the Miri job for a pull request or a push", () => {
  const yaml = readCi();
  assert.ok(
    resolveModeEnv(yaml).includes("          MIRI_FULL: ${{ github.event.inputs.miri_full }}"),
  );
  const script = resolveModeScript(yaml);
  const pull = runResolveMode(script, {
    EVENT: "pull_request",
    CODE: "true",
    RUST: "true",
    ROOT: "true",
    STACK: "true",
    MIRI_FULL: "",
  });
  assert.equal(pull.miri_full, "false");
  assert.equal(pull.miri_only, "false");
  assert.equal(pull.full, "false");
  assert.equal(pull.code, "true");
  assert.equal(pull.rust, "true");
  assert.equal(pull.root, "true");
  assert.equal(pull.stack, "true");
  const push = runResolveMode(script, {
    EVENT: "push",
    CODE: "false",
    RUST: "false",
    ROOT: "false",
    STACK: "false",
    MIRI_FULL: "",
  });
  assert.equal(push.miri_full, "false");
  assert.equal(push.miri_only, "false");
  assert.equal(push.full, "true");
  assert.equal(push.code, "true");
  assert.equal(push.rust, "true");
  assert.equal(push.root, "true");
  assert.equal(push.stack, "true");
  const dispatched = runResolveMode(script, {
    EVENT: "workflow_dispatch",
    CODE: "false",
    RUST: "false",
    ROOT: "false",
    STACK: "false",
    MIRI_FULL: "",
  });
  assert.equal(dispatched.miri_full, "false");
  assert.equal(dispatched.full, "true");
  const unticked = runResolveMode(script, {
    EVENT: "workflow_dispatch",
    CODE: "false",
    RUST: "false",
    ROOT: "false",
    STACK: "false",
    MIRI_FULL: "false",
  });
  assert.equal(unticked.miri_full, "false");
  assert.equal(unticked.miri_only, "false");
  assert.equal(unticked.full, "true");
  assert.equal(unticked.code, "true");
  assert.equal(unticked.rust, "true");
  assert.equal(unticked.root, "true");
  assert.equal(unticked.stack, "true");
  const called = runResolveMode(script, {
    EVENT: "workflow_call",
    CODE: "false",
    RUST: "false",
    ROOT: "false",
    STACK: "false",
    MIRI_FULL: "",
  });
  assert.equal(called.miri_full, "false");
  assert.equal(called.full, "true");
});

test("Resolve mode runs only the Miri job for a schedule and a miri dispatch", () => {
  const yaml = readCi();
  assert.ok(
    resolveModeEnv(yaml).includes("          MIRI_FULL: ${{ github.event.inputs.miri_full }}"),
  );
  const script = resolveModeScript(yaml);
  for (const env of [
    { EVENT: "schedule", MIRI_FULL: "" },
    { EVENT: "workflow_dispatch", MIRI_FULL: "true" },
  ]) {
    const outputs = runResolveMode(script, {
      EVENT: env.EVENT,
      MIRI_FULL: env.MIRI_FULL,
      CODE: "true",
      RUST: "true",
      ROOT: "true",
      STACK: "true",
    });
    assert.equal(outputs.miri_full, "true", env.EVENT);
    assert.equal(outputs.miri_only, "true", env.EVENT);
    assert.equal(outputs.full, "false", env.EVENT);
    assert.equal(outputs.code, "false", env.EVENT);
    assert.equal(outputs.rust, "false", env.EVENT);
    assert.equal(outputs.root, "false", env.EVENT);
    assert.equal(outputs.stack, "false", env.EVENT);
  }
});

test("Resolve mode runs the Allocation gate on a pull request that touches core TS or Rust", () => {
  const yaml = readCi();
  const script = resolveModeScript(yaml);
  const pull = (rust, alloc) =>
    runResolveMode(script, {
      EVENT: "pull_request",
      CODE: "true",
      RUST: rust,
      ROOT: "false",
      STACK: "false",
      ALLOC: alloc,
      MIRI_FULL: "",
    }).alloc;
  assert.equal(pull("false", "true"), "true", "core TS only");
  assert.equal(pull("true", "false"), "true", "Rust only");
  assert.equal(pull("false", "false"), "false", "neither");
  const run = (EVENT, MIRI_FULL) =>
    runResolveMode(script, {
      EVENT,
      CODE: "false",
      RUST: "false",
      ROOT: "false",
      STACK: "false",
      ALLOC: "false",
      MIRI_FULL,
    }).alloc;
  assert.equal(run("push", ""), "true", "push");
  assert.equal(run("schedule", ""), "false", "schedule");
  assert.equal(run("workflow_dispatch", "true"), "false", "miri dispatch");
  const changes = jobBlock(yaml, "changes");
  const owner = filterOwner(changes, "alloc");
  assert.equal(owner.quantifier, "some");
  assert.ok((owner.filters.alloc ?? []).includes("packages/core/src/**"));
  assert.ok(
    resolveModeEnv(yaml).includes(`          ALLOC: \${{ steps.${owner.id}.outputs.alloc }}`),
  );
  if (picomatch) {
    // The rust job the gate needs runs on `code`: a core TS file must select both.
    const file = ["packages/core/src/actor/runtime/place.ts"];
    assert.equal(matches("alloc", file), true);
    assert.equal(matches("code", file), true);
  }
  const lines = jobBlock(yaml, "alloc-gate").split("\n");
  assert.equal(
    lines.find((line) => /^ {4}if:/.test(line)),
    "    if: needs.changes.outputs.alloc == 'true'",
  );
  assert.ok(lines.includes("    needs: [changes, rust]"));
  assert.deepEqual(
    lines.filter((line) => /^ {8}if:/.test(line)),
    [],
    "the job gates itself, not each step",
  );
  assert.ok(
    jobBlock(yaml, "rust").split("\n").includes("    if: needs.changes.outputs.code == 'true'"),
  );
});

test("the Allocation gate filter lists physics3d source", () => {
  const changes = jobBlock(readCi(), "changes");
  const owner = filterOwner(changes, "alloc");
  assert.ok((owner.filters.alloc ?? []).includes("packages/physics3d/src/**"));
  if (picomatch) {
    const file = ["packages/physics3d/src/plugin/index.ts"];
    assert.equal(matches("alloc", file), true);
    assert.equal(matches("code", file), true);
  }
});

test("the alloc filter lists camera-core source", () => {
  const owner = filterOwner(jobBlock(readCi(), "changes"), "alloc");
  assert.ok((owner.filters.alloc ?? []).includes("packages/camera-core/src/**"));
  if (picomatch) {
    const file = ["packages/camera-core/src/camera-path.ts"];
    assert.equal(matches("alloc", file), true);
    assert.equal(matches("code", file), true);
  }
});

test("a source change in renderer-core, math or schema starts the Allocation gate", () => {
  const owner = filterOwner(jobBlock(readCi(), "changes"), "alloc");
  for (const name of ["renderer-core", "math", "schema"]) {
    assert.ok((owner.filters.alloc ?? []).includes(`packages/${name}/src/**`), name);
    if (picomatch) {
      const file = [`packages/${name}/src/index.ts`];
      assert.equal(matches("alloc", file), true, name);
      assert.equal(matches("code", file), true, name);
    }
  }
});

test("the alloc filter holds every package an allocation bench runs", () => {
  const owner = filterOwner(jobBlock(readCi(), "changes"), "alloc");
  const reach = allocReach(root);
  assert.ok(reach.includes("core"), "the benches run core");
  const unheld = unheldPackages(reach, owner.filters.alloc ?? []);
  assert.deepEqual(unheld, [], `the alloc filter does not hold: ${unheld.join(", ")}`);
});

/**
 * Writes a made-up repository, then returns the packages its allocation benches run.
 * @param {Record<string, string>} files sources by path
 * @param {Record<string, object>} manifests fields of `package.json`, by package folder
 * @returns {string[]}
 */
function reachOf(files, manifests) {
  const dir = mkdtempSync(join(tmpdir(), "alloc-reach-"));
  try {
    const all = { ...files };
    for (const [name, fields] of Object.entries(manifests))
      all[`packages/${name}/package.json`] = JSON.stringify({ name: `@gwenjs/${name}`, ...fields });
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    return allocReach(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the alloc reach names a package that a new bench imports", () => {
  const reach = reachOf(
    {
      "packages/a/bench/alloc/old.gate.ts": 'import { a } from "@gwenjs/a";\n',
      "packages/a/bench/alloc/new.gate.ts": 'import { b } from "@gwenjs/b/testing";\n',
    },
    { a: {}, b: {}, unused: {} },
  );
  assert.deepEqual(unheldPackages(reach, ["packages/a/src/**"]), ["b"]);
  assert.deepEqual(unheldPackages(reach, ["packages/a/src/**", "packages/b/**"]), []);
});

test("the alloc reach names a package reached through another package", () => {
  const reach = reachOf(
    { "packages/a/bench/alloc/x.gate.ts": 'import { a } from "@gwenjs/a";\n' },
    {
      a: { dependencies: { "@gwenjs/b": "*" } },
      b: { peerDependencies: { "@gwenjs/c": "*", vitest: "*" } },
      c: { dependencies: { "@gwenjs/a": "*" } },
    },
  );
  assert.deepEqual(reach, ["a", "b", "c"]);
});

test("the alloc reach ignores a type-only import", () => {
  const bench = [
    'import type { A } from "@gwenjs/typed";',
    'export type { B } from "@gwenjs/exported";',
    'import {\n  type C,\n  type D,\n} from "@gwenjs/braced";',
    'type E = typeof import("@gwenjs/queried");',
    "/**",
    ' * await import("@gwenjs/commented");',
    " */",
    '// await import("@gwenjs/commented");',
    'import { f, type G } from "@gwenjs/valued";',
  ];
  const reach = reachOf(
    { "packages/a/bench/alloc/x.gate.ts": bench.join("\n") },
    { a: {}, typed: {}, exported: {}, braced: {}, queried: {}, commented: {}, valued: {} },
  );
  assert.deepEqual(reach, ["valued"]);
});

test("the alloc reach ignores a development dependency", () => {
  const reach = reachOf(
    { "packages/a/bench/alloc/x.gate.ts": 'import { a } from "@gwenjs/a";\n' },
    {
      a: { dependencies: { "@gwenjs/run": "*" }, devDependencies: { "@gwenjs/dev": "*" } },
      run: {},
      dev: {},
    },
  );
  assert.deepEqual(reach, ["a", "run"]);
});

test("the alloc reach follows a local helper, a dynamic import, a new URL and #gwen", () => {
  const reach = reachOf(
    {
      "packages/x/bench/alloc/x.gate.ts": [
        'import { world } from "../../tests/support/world.js";',
        'import { system } from "#gwen/core";',
        'import "@gwenjs/side";',
        "import {\n  one, // the first\n  two,\n} from '@gwenjs/multi';",
        'const SOURCE = new URL("../../src/code.ts", import.meta.url);',
        'const lazy = await import("@gwenjs/lazy");',
      ].join("\n"),
      "packages/x/tests/support/world.ts": 'export * from "../../../y/src";\n',
      "packages/x/src/code.ts": "export const code = 1;\n",
      "packages/y/src/index.ts": 'import { z } from "@gwenjs/undeclared";\n',
    },
    { x: {}, y: {}, core: {}, side: {}, multi: {}, lazy: {}, undeclared: {} },
  );
  assert.deepEqual(reach, ["core", "lazy", "multi", "side", "undeclared", "x", "y"]);
});

test("the alloc filter lists the integration package and every gate folder", () => {
  const owner = filterOwner(jobBlock(readCi(), "changes"), "alloc");
  const globs = owner.filters.alloc ?? [];
  // Exact asserts stay outside the picomatch guard: without node_modules they still run.
  assert.ok(globs.includes("packages/*/bench/alloc/**"), "gate folders");
  assert.ok(globs.includes("packages/*/vitest.alloc.config.ts"), "alloc configs");
  assert.ok(globs.includes("packages/integration/**"), "integration package");
  if (picomatch) {
    for (const file of [
      "packages/physics2d/vitest.alloc.config.ts",
      "packages/physics2d/bench/alloc/x.gate.ts",
      "packages/physics3d/bench/alloc/x.gate.ts",
      "packages/integration/bench/alloc/smoke.gate.ts",
      "packages/integration/tests/integration-wasm/physics2d-smoke.test.ts",
    ]) {
      assert.equal(matches("alloc", [file]), true, file);
      assert.equal(matches("code", [file]), true, file);
    }
    // A docs-only diff selects no alloc run.
    assert.equal(matches("alloc", ["docs/index.md", "docs/fr/index.md"]), false);
  }
});

/**
 * Runs the select step's `git diff` blocks on a fixture and returns the `$GITHUB_OUTPUT` text.
 * @param {string[]} changed files the fixture branch changes
 * @param {{ before?: string, after?: string }} [around] shell lines run before and after the blocks
 * @returns {string}
 */
function selectOutputs(changed, around = {}) {
  const select = stepText(jobBlock(readCi(), "ts-plan"), "Select packages").split("\n");
  const from = select.findIndex((line) => line.includes('-- packages/core)"'));
  const to = select.findIndex((line) => line.trim() === "FILTERS=$filters");
  assert.ok(from !== -1 && to > from, "the diff blocks of the select step");
  const dir = mkdtempSync(join(tmpdir(), "select-outputs-"));
  try {
    const run = (cmd, args) => {
      const result = spawnSync(cmd, args, {
        cwd: dir,
        encoding: "utf8",
        env: withoutGitHookEnv({ ...process.env, BASE: "main", GITHUB_OUTPUT: join(dir, "out") }),
      });
      assert.equal(result.status, 0, result.stderr);
    };
    const git = (...args) =>
      run("git", [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ]);
    git("init", "-q", "-b", "main");
    writeFileSync(join(dir, "base.txt"), "base\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "-b", "feature");
    for (const file of changed) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), "changed\n");
    }
    git("add", "-A");
    git("commit", "-q", "-m", "change");
    writeFileSync(join(dir, "out"), "");
    run("bash", [
      "-c",
      `set -euo pipefail\n${around.before ?? ""}\n${select.slice(from, to).join("\n")}\n${around.after ?? ""}\n`,
    ]);
    return readFileSync(join(dir, "out"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the Test WASM step runs on an integration diff", () => {
  const lines = readCi().split("\n");
  const diff = lines.filter(
    (line) => line.includes("git diff --name-only") && line.includes("-- packages/integration)"),
  );
  assert.equal(diff.length, 1, "one separate integration diff block");
  assert.equal(
    diff[0]?.trim(),
    'if [ -n "$(git diff --name-only "origin/$BASE...HEAD" -- packages/integration)" ]; then',
  );
  assert.equal(
    selectOutputs(["packages/integration/tests/a.test.ts"]).includes("physics=true"),
    true,
  );
  // The physics diff line stays as it is, and a docs-only diff selects no Test WASM.
  assert.ok(
    lines.some(
      (line) =>
        line.trim() ===
        'if [ -n "$(git diff --name-only "origin/$BASE...HEAD" -- packages/physics2d packages/physics3d)" ]; then',
    ),
  );
  assert.equal(selectOutputs(["docs/index.md"]).includes("physics=true"), false);
  assert.equal(selectOutputs(["packages/physics3d/src/a.ts"]).includes("physics=true"), true);
});

test("integration fixtures select the vite tests", () => {
  // The vite tests read the moved fixtures by path, and vite does not depend on integration.
  const filtersAfter = (changed) =>
    selectOutputs(changed, {
      before: 'filters="--filter ...[origin/main...HEAD] --filter !gwen"',
      after: 'printf "filters=%s\\n" "$filters" >> "$GITHUB_OUTPUT"',
    });
  const fixture = filtersAfter(["packages/integration/tests/fixtures/variant-guard/a/error.json"]);
  assert.match(fixture, /^filters=.*--filter @gwenjs\/vite$/m);
  assert.equal(
    filtersAfter(["packages/integration/tests/a.test.ts"]).includes("@gwenjs/vite"),
    false,
  );
  assert.equal(filtersAfter(["docs/index.md"]).includes("@gwenjs/vite"), false);
});

/**
 * @param {string} file
 * @returns {number}
 */
function countRustTests(file) {
  const source = readFileSync(join(root, "crates/gwen-core/tests", file), "utf8");
  return source.split("\n").filter((line) => line.trim() === "#[test]").length;
}

test("rust-miri-physics runs the nine step tests with physics2d and physics3d", () => {
  const job = jobBlock(readCi(), "rust-miri-physics");
  const commands = [...job.matchAll(/^ {8}run: (.+)$/gm)].map((match) => match[1] ?? "");
  for (const command of MIRI_FULL_PHYSICS_COMMANDS) {
    assert.ok(commands.includes(command), `rust-miri-physics has no step running: ${command}`);
  }
  // 7 tests of physics_step_miri (both features), 6 event tests in 2D and 8 in 3D.
  assert.equal(
    countRustTests("physics_step_miri.rs") +
      countRustTests("physics2d_events.rs") +
      countRustTests("physics3d_events.rs"),
    21,
  );
});

test("rust-miri-full-archetype runs archetype_storage alone", () => {
  const ci = readCi();
  for (const id of MIRI_SHARDS) assert.notEqual(jobBlock(ci, id), "", `${id} job is missing`);
  const job = jobBlock(ci, "rust-miri-full-archetype");
  assert.equal(miriRunLines(job).length, 1);
  assert.deepEqual(gwenCoreTargets(job), ["archetype_storage"]);
  for (const id of MIRI_SHARDS.filter((other) => other !== "rust-miri-full-archetype")) {
    assert.equal(gwenCoreTargets(jobBlock(ci, id)).includes("archetype_storage"), false, id);
  }
});

test("rust-miri-full-direction runs every module_direction test exactly once in small groups", () => {
  const job = jobBlock(readCi(), "rust-miri-full-direction");
  assert.notEqual(job, "", "rust-miri-full-direction job is missing");
  assert.match(job, /^ {6}fail-fast: false$/m);
  assert.deepEqual(
    miriRunLines(job).map((command) => command.split(" -p gwen-core ")[1]),
    ["--test module_direction -- --exact ${{ matrix.tests }}"],
  );
  const groups = [...job.matchAll(/^ {12}tests: (.+)$/gm)].map((match) =>
    (match[1] ?? "").split(" "),
  );
  assert.ok(groups.length > 1, "the module_direction tests are not split");
  for (const group of groups) {
    // 4 tests at the slowest 12 minutes seen in run 49488483597 is 48 minutes, under the 82.
    assert.ok(group.length <= 4, `a group of ${group.length} tests: ${group.join(" ")}`);
  }
  assert.deepEqual(groups.flat().sort(), moduleDirectionTests().sort());
});

test("rust-miri-full-rest runs the binaries before module_direction and tail the ones after", () => {
  const ci = readCi();
  const rest = gwenCoreTargets(jobBlock(ci, "rust-miri-full-rest"));
  const tail = gwenCoreTargets(jobBlock(ci, "rust-miri-full-tail"));
  assert.ok(rest.length > 0 && tail.length > 0, "a shard is empty");
  assert.ok(
    rest.every((name) => name < "module_direction"),
    "rest runs a binary after module_direction",
  );
  assert.ok(
    tail.every((name) => name > "module_direction"),
    "tail runs a binary before module_direction",
  );
});

test("the rest and tail comments give the number of binaries they run", () => {
  const ci = readCi();
  for (const id of ["rust-miri-full-rest", "rust-miri-full-tail"]) {
    const job = jobBlock(ci, id);
    const said = job.match(/^ {4}# Shard \d of 5: the (\d+) binaries /m)?.[1];
    assert.equal(Number(said), gwenCoreTargets(job).length, id);
  }
});

test("rust-miri-full shards keep 82 minutes at most, disable isolation and take deterministic floats", () => {
  const ci = readCi();
  for (const id of MIRI_SHARDS) {
    const job = jobBlock(ci, id);
    assert.notEqual(job, "", `${id} job is missing`);
    const timeout = job.match(/timeout-minutes:\s*(\d+)/);
    assert.ok(timeout, `${id}: timeout-minutes is missing`);
    assert.ok(Number(timeout[1]) <= 82, `${id}: ${timeout[1]} minutes is over 82`);
    const steps = job.split(/\n {6}- /).filter((step) => step.includes("-p gwen-core"));
    assert.ok(steps.length > 0, `${id} runs no gwen-core binary`);
    for (const step of steps) {
      assert.match(
        step,
        /^ {8}env:\n {10}MIRIFLAGS: -Zmiri-disable-isolation -Zmiri-deterministic-floats$/m,
        id,
      );
      const why = [...step.matchAll(/^ {8}# (.+)$/gm)].map((match) => match[1] ?? "").join(" ");
      assert.match(why, /random error to float/, `${id}: the flag has no reason`);
    }
    assert.equal(job.split("MIRIFLAGS:").length - 1, steps.length, `${id}: only those steps`);
  }
});

test("rust-miri-full shards share the miri_full trigger and are in ci-status", () => {
  const ci = readCi();
  const status = jobBlock(ci, "ci-status");
  for (const id of MIRI_SHARDS) {
    const job = jobBlock(ci, id);
    assert.notEqual(job, "", `${id} job is missing`);
    assert.match(job, /^ {4}if: needs\.changes\.outputs\.miri_full == 'true'$/m, id);
    assert.match(job, /^ {4}needs: \[changes\]$/m, id);
    assert.match(status, new RegExp(`needs: \\[[^\\]]*\\b${id}\\b[^\\]]*\\]`), id);
    assert.ok(status.includes(`needs['${id}'].result`), `${id} is not in the result loop`);
  }
});

test("rust-miri-physics runs the two physics legs on the miri_full trigger", () => {
  const job = jobBlock(readCi(), "rust-miri-physics");
  assert.notEqual(job, "", "rust-miri-physics job is missing");
  assert.match(job, /^ {4}name: Miri physics full$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.miri_full == 'true'$/m);
  assert.match(job, /^ {4}needs: \[changes\]$/m);
  assert.deepEqual(
    [...job.matchAll(/^ {8}run: (.+)$/gm)].map((match) => match[1] ?? ""),
    MIRI_FULL_PHYSICS_COMMANDS,
  );
  assert.doesNotMatch(job, /MIRIFLAGS|-Zmiri-/);
  assert.equal(
    job.includes("prefix-key: v1-miri-full-"),
    false,
    "the job has its own cache prefix",
  );
});

test("rust-miri-physics timeout is twice the wall measured on a run with the event tests", () => {
  const job = jobBlock(readCi(), "rust-miri-physics");
  const wall = job.match(/^ {4}# Wall (\d+)s: .*\brun (\d{9,})\b/m);
  assert.ok(wall, "the wall comment with a run id is missing");
  const seconds = Number(wall[1]);
  assert.notEqual(seconds, 129, "129 s is the wall of the run without the event tests");
  const found = job.match(/2 \* ceil\((\d+)\/60\) = (\d+)\./);
  assert.ok(found, "the timeout comment is missing");
  assert.equal(Number(found[1]), seconds);
  const minutes = 2 * Math.ceil(seconds / 60);
  assert.equal(Number(found[2]), minutes);
  const timeout = job.match(/timeout-minutes:\s*(\d+)/);
  assert.ok(timeout, "timeout-minutes is missing");
  assert.equal(Number(timeout[1]), minutes);
  assert.doesNotMatch(job, /leaves out|expected escalation/);
});

test("ci-status waits for rust-miri-physics", () => {
  const status = jobBlock(readCi(), "ci-status");
  assert.match(status, /needs: \[[^\]]*\brust-miri-physics\b[^\]]*\]/);
  assert.match(status, /needs\['rust-miri-physics'\]\.result/);
});

const MIRI_FILES_JOB = "rust-miri-physics-files";

test("rust-miri-physics-files runs one job per leg of miri-lists", async () => {
  const ci = readCi();
  const job = jobBlock(ci, MIRI_FILES_JOB);
  assert.notEqual(job, "", `${MIRI_FILES_JOB} job is missing`);
  const { LEGS } = await import("./miri-lists.mjs");
  assert.match(job, /^ {4}name: Miri physics files \$\{\{ matrix\.leg \}\}$/m);
  assert.match(job, /^ {4}needs: \[changes\]$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.miri_full == 'true'$/m);
  assert.equal(
    job.match(/^ {4}strategy:\n(?: {6}.*\n)+/m)?.[0],
    [
      "    strategy:",
      "      fail-fast: false",
      "      max-parallel: 8",
      "      matrix:",
      "        include:",
      ...LEGS.flatMap((leg) => [
        `          - leg: ${leg.name}`,
        `            feature: ${leg.feature}`,
      ]),
      "",
    ].join("\n"),
  );
  const physics = jobBlock(ci, "rust-miri-physics");
  const pins = (block) =>
    [...block.matchAll(/^\s*(?:- )?(?:uses|MIRI_TOOLCHAIN|toolchain|components): .+$/gm)].map(
      (match) => match[0],
    );
  assert.deepEqual(pins(job), pins(physics));
  assert.match(job, /^ {4}timeout-minutes: 50$/m);
  assert.match(job, /^ {10}prefix-key: v1-miri-physics-files-\$\{\{ matrix\.feature \}\}-/m);
  assert.deepEqual(miriRunLines(job), ["node scripts/miri-lists.mjs --run ${{ matrix.leg }}"]);
  assert.equal([...job.matchAll(/^\s*(?:- )?run:/gm)].length, 1, "the job has one run");
  const step = job.split(/\n {6}- /).find((block) => /^ {8}run: /m.test(block)) ?? "";
  assert.match(
    step,
    /^ {8}env:\n {10}MIRIFLAGS: -Zmiri-disable-isolation -Zmiri-deterministic-floats$/m,
  );
  const why = [...step.matchAll(/^ {8}# (.+)$/gm)].map((match) => match[1] ?? "").join(" ");
  assert.match(why, /read source files/);
  assert.match(why, /random error to float/);
});

test("the miri files job comment gives the times of run 51733709707", () => {
  const job = jobBlock(readCi(), MIRI_FILES_JOB);
  const comment = [...job.matchAll(/^ {4}# (.+)$/gm)].map((match) => match[1] ?? "").join(" ");
  for (const fact of [
    "run 51733709707",
    "2d 1525 s",
    "2d-one-way-long 1556 s",
    "2d-one-way 1392 s",
    "3d 1170 s",
    "3d-magnitude 610 s",
    "3d-collider 842 s",
    "3d-floats 759 s",
    "3d-island 865 s",
    "3d-one-way-turned 740 s",
    "3d-one-way 452 s",
    "build-tools 103 s",
  ]) {
    assert.ok(comment.includes(fact), `the job comment does not say: ${fact}`);
  }
  assert.doesNotMatch(comment, /No CI time yet/);
});

test("ci-status waits for rust-miri-physics-files", () => {
  const status = jobBlock(readCi(), "ci-status");
  assert.match(status, /needs: \[[^\]]*\brust-miri-physics-files\b[^\]]*\]/);
  assert.match(status, /needs\['rust-miri-physics-files'\]\.result/);
});

const MIRI_BUILD_JOB = "rust-miri-physics-build";

test("rust-miri-physics-build has one 2D leg and two 3D legs without fail-fast", () => {
  const job = jobBlock(readCi(), MIRI_BUILD_JOB);
  assert.match(
    job,
    /^ {4}name: Miri physics build \$\{\{ matrix\.feature \}\} \$\{\{ matrix\.leg \}\}$/m,
  );
  assert.equal(
    job.match(/^ {4}strategy:\n(?: {6}.*\n)+/m)?.[0],
    [
      "    strategy:",
      "      fail-fast: false",
      "      matrix:",
      "        include:",
      "          - leg: all",
      "            feature: physics2d",
      '            filter: ""',
      "          - leg: solver",
      "            feature: physics3d",
      '            filter: "-- --exact solver_iterations_capped"',
      "          - leg: rest",
      "            feature: physics3d",
      '            filter: "-- --skip solver_iterations_capped"',
      "",
    ].join("\n"),
  );
});

test("rust-miri-physics-build runs the build test file of its feature with that feature", () => {
  const job = jobBlock(readCi(), MIRI_BUILD_JOB);
  assert.deepEqual(miriRunLines(job), [
    `${MIRI_CARGO} --features \${{ matrix.feature }} --test \${{ matrix.feature }}_build \${{ matrix.filter }}`,
  ]);
  assert.equal([...job.matchAll(/^\s*(?:- )?run:/gm)].length, 1, "the job has one run");
});

test("the test that rust-miri-physics-build runs alone exists in physics3d_build.rs", () => {
  const job = jobBlock(readCi(), MIRI_BUILD_JOB);
  const name = job.match(/-- --exact (\w+)/)?.[1];
  assert.ok(name, "no leg runs one test alone");
  assert.ok(job.includes(`-- --skip ${name}"`), "the other leg does not skip that test");
  const source = readFileSync(join(root, "crates/gwen-core/tests/physics3d_build.rs"), "utf8");
  // --exact on a name that no test has runs 0 tests and passes.
  assert.match(source, new RegExp(`^#\\[test\\]\\r?\\nfn ${name}\\(`, "m"));
  // --skip takes every name that contains the text: a second one would run in no leg.
  const tests = [...source.matchAll(/^#\[test\]\r?\nfn (\w+)/gm)].map((match) => match[1] ?? "");
  assert.deepEqual(
    tests.filter((found) => found.includes(name)),
    [name],
  );
});

test("rust-miri-physics-build gives deterministic floats to its miri step only", () => {
  const job = jobBlock(readCi(), MIRI_BUILD_JOB);
  const step = job.split(/\n {6}- /).find((block) => /^ {8}run: /m.test(block)) ?? "";
  assert.match(step, /^ {8}env:\n {10}MIRIFLAGS: -Zmiri-deterministic-floats$/m);
  assert.equal(job.split("MIRIFLAGS").length - 1, 1, "no other MIRIFLAGS in the job");
  const why = [...step.matchAll(/^ {8}# (.+)$/gm)].map((match) => match[1] ?? "").join(" ");
  assert.match(why, /bit for bit/);
  assert.match(why, /random/);
});

test("rust-miri-physics-build starts on miri_full with the pins of the physics job and its own cache", () => {
  const ci = readCi();
  const job = jobBlock(ci, MIRI_BUILD_JOB);
  const physics = jobBlock(ci, "rust-miri-physics");
  assert.match(job, /^ {4}needs: \[changes\]$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.miri_full == 'true'$/m);
  const pins = (block) =>
    [...block.matchAll(/^\s*(?:- )?(?:uses|MIRI_TOOLCHAIN|toolchain|components): .+$/gm)].map(
      (match) => match[0],
    );
  assert.deepEqual(pins(job), pins(physics));
  const prefixes = (block) =>
    [...block.matchAll(/^ {10}prefix-key: (.+)$/gm)].map((match) => match[1] ?? "");
  const own = prefixes(job);
  assert.equal(own.length, 1, "the job has one prefix-key");
  assert.equal(prefixes(ci).filter((prefix) => prefix === own[0]).length, 1, "no other job");
  // rust-cache does not read the matrix: without it the two legs share one key.
  assert.match(own[0] ?? "", /\$\{\{ matrix\.feature \}\}/);
});

test("rust-miri-physics-build keeps the physics job limit and says where its times come from", () => {
  const ci = readCi();
  const job = jobBlock(ci, MIRI_BUILD_JOB);
  const limit = /^ {4}timeout-minutes: (\d+)$/m;
  assert.equal(job.match(limit)?.[1], "50");
  assert.equal(job.match(limit)?.[1], jobBlock(ci, "rust-miri-physics").match(limit)?.[1]);
  const comment = [...job.matchAll(/^ {4}# (.+)$/gm)].map((match) => match[1] ?? "").join(" ");
  for (const fact of [
    "1475s",
    "run 49488483597",
    "CI run 51665363436",
    "2D 15 min 36 s",
    "3D in one leg 48 min 30 s of 50",
    "solver_iterations_capped 28 min 12 s",
    "The split legs have no CI time yet",
  ]) {
    assert.ok(comment.includes(fact), `the timeout comment does not say: ${fact}`);
  }
});

test("ci-status waits for rust-miri-physics-build", () => {
  const status = jobBlock(readCi(), "ci-status");
  assert.match(status, /needs: \[[^\]]*\brust-miri-physics-build\b[^\]]*\]/);
  assert.match(status, /needs\['rust-miri-physics-build'\]\.result/);
});

test("ci.yml names no Rapier 0.22 Miri stop", () => {
  const yaml = readCi();
  assert.doesNotMatch(yaml, /rapier[23]d-0\.22/);
  assert.doesNotMatch(yaml, /parry3d-0\.17\.6/);
  assert.doesNotMatch(jobBlock(yaml, "rust-miri-full"), /No physics legs/);
});

test("rust job runs the physics alloc gates with --release", () => {
  const job = jobBlock(readCi(), "rust");
  const steps = job.split(/\n {6}- /);
  for (const command of [
    "cargo test -p gwen-core --release --features physics2d --test physics_step_alloc",
    "cargo test -p gwen-core --release --features physics3d --test physics3d_step_alloc",
  ]) {
    const step = steps.find((candidate) =>
      candidate.split("\n").some((line) => line.trim() === `run: ${command}`),
    );
    assert.ok(step, `rust has no step running: ${command}`);
    assert.match(step, /^ {8}if: needs\.changes\.outputs\.rust == 'true'$/m);
  }
});

test("no other job can start in a miri-only run", () => {
  const yaml = readCi();
  const exempt = new Set([
    "changes",
    "rust-miri-full",
    "rust-miri-full-archetype",
    "rust-miri-full-rest",
    "rust-miri-full-direction",
    "rust-miri-full-tail",
    "rust-miri-physics",
    "rust-miri-physics-build",
    "rust-miri-physics-files",
    "ci-status",
    "agent-hygiene",
  ]);
  const ids = jobIds(yaml).filter((id) => !exempt.has(id));
  assert.ok(ids.includes("lint"));
  const gate =
    /^if: needs\.changes\.outputs\.(code|rust|root|full|stack|alloc|scripts|bench|capacity|storage) == 'true'$/;
  // The matrix narrows the stack gate: a push run must not wait for a plugin repository.
  const matrixGate = "if: needs.changes.outputs.stack == 'true' && github.event_name != 'push'";
  const testsGate =
    "if: needs.changes.outputs.code == 'true' && needs.ts-plan.outputs.shards != '0'";
  for (const id of ids) {
    const ifLine = jobBlock(yaml, id)
      .split("\n")
      .find((line) => /^ {4}if:/.test(line));
    assert.ok(ifLine, `${id} has no if`);
    if (id === "plugin-conformance-matrix") assert.equal(ifLine.trim(), matrixGate, id);
    else if (id === "typescript-tests") assert.equal(ifLine.trim(), testsGate, id);
    else assert.match(ifLine.trim(), gate, id);
  }
  const hygiene = jobBlock(yaml, "agent-hygiene")
    .split("\n")
    .find((line) => /^ {4}if:/.test(line));
  assert.equal(
    hygiene?.trim(),
    "if: needs.changes.result == 'success' && needs.changes.outputs.miri_only != 'true'",
  );
});

test("a Miri run does not share a concurrency group with a push", () => {
  const yaml = readCi();
  const group = concurrencyValue(yaml, "group");
  assert.equal(group, CONCURRENCY_GROUP);
  assert.equal(
    concurrencyValue(yaml, "cancel-in-progress"),
    "${{ github.event_name == 'pull_request' }}",
  );
  assert.match(group ?? "", /github\.event_name == 'schedule'/);
  assert.match(group ?? "", /github\.event\.inputs\.miri_full == 'true'/);
  assert.match(group ?? "", /'-miri'/);
  const push = concurrencyOf(yaml, PUSH_RUN).group;
  const monday = { ...PUSH_RUN, event_name: "schedule" };
  const dispatch = {
    ...PUSH_RUN,
    event_name: "workflow_dispatch",
    event: { inputs: { miri_full: "true" } },
  };
  assert.notEqual(concurrencyOf(yaml, monday).group, push);
  assert.notEqual(concurrencyOf(yaml, dispatch).group, push);
});

test("rust-miri timeout is twice the cold wall in whole minutes", () => {
  const job = jobBlock(readCi(), "rust-miri");
  const found = job.match(/2 \* ceil\((\d+)\/60\) = (\d+)/);
  assert.ok(found, "the comment is missing");
  const seconds = Number(found[1]);
  const minutes = Number(found[2]);
  assert.equal(minutes, 2 * Math.ceil(seconds / 60));
  const timeout = job.match(/timeout-minutes:\s*(\d+)/);
  assert.ok(timeout);
  assert.equal(Number(timeout[1]), minutes);
});

const MIRI_CARGO = "cargo +${{ env.MIRI_TOOLCHAIN }} miri test -p gwen-core";

test("rust-miri-step runs the step tests on x86_64 under Stacked Borrows", () => {
  const ci = readCi();
  const job = jobBlock(ci, "rust-miri-step");
  assert.notEqual(job, "", "rust-miri-step job is missing");
  assert.match(job, /^ {4}runs-on: ubuntu-latest$/m);
  for (const line of job.split("\n")) {
    if (!/^ {4}runs-on:/.test(line)) continue;
    assert.doesNotMatch(line, /aarch64|ubuntu-24\.04-arm/);
  }
  assert.match(job, /^ {4}needs: \[changes\]$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.rust == 'true'$/m);
  assert.equal(job.includes("MIRIFLAGS"), false);
  for (const command of [
    `${MIRI_CARGO} --features physics2d --test physics_step_miri`,
    `${MIRI_CARGO} --features physics3d --test physics_step_miri`,
    `${MIRI_CARGO} --features physics3d --test physics3d_overlap_bulk`,
  ]) {
    assert.ok(job.includes(`run: ${command}\n`), command);
  }
  assert.equal(ci.split("-Zmiri-tree-borrows").length - 1, 0, "no -Zmiri-tree-borrows in ci.yml");
  // Only the full shards and the physics files legs disable isolation: they read source files.
  for (const id of ["rust-miri", "rust-miri-step", "rust-miri-physics"]) {
    assert.equal(
      jobBlock(ci, id).includes("-Zmiri-disable"),
      false,
      `${id}: no -Zmiri-disable flag`,
    );
  }
  assert.equal(
    ci.split("-Zmiri-disable").length - 1,
    [...MIRI_SHARDS, "rust-miri-physics-files"].reduce(
      (sum, id) => sum + jobBlock(ci, id).split("-Zmiri-disable").length - 1,
      0,
    ),
    "-Zmiri-disable appears only in the rust-miri-full shards and the physics files legs",
  );
  assert.doesNotMatch(jobBlock(ci, "rust-miri"), /MIRIFLAGS/);
  const status = jobBlock(ci, "ci-status");
  assert.match(status, /needs: \[[^\]]*\brust-miri-step\b[^\]]*\]/);
  assert.match(status, /needs\['rust-miri-step'\]\.result/);
});

test("rust-miri-step timeout is twice the cold wall in whole minutes", () => {
  const job = jobBlock(readCi(), "rust-miri-step");
  const found = job.match(/2 \* ceil\((\d+)\/60\) = (\d+)/);
  assert.ok(found, "the comment is missing");
  const seconds = Number(found[1]);
  const minutes = Number(found[2]);
  assert.equal(minutes, 2 * Math.ceil(seconds / 60));
  const timeout = job.match(/timeout-minutes:\s*(\d+)/);
  assert.ok(timeout, "timeout-minutes is missing");
  assert.equal(Number(timeout[1]), minutes);
});

test("rust-miri runs the lib unsafe_site_ tests for no feature, physics2d and physics3d", () => {
  const job = jobBlock(readCi(), "rust-miri");
  for (const command of [
    `${MIRI_CARGO} --lib unsafe_site_`,
    `${MIRI_CARGO} --features physics2d --lib unsafe_site_`,
    `${MIRI_CARGO} --features physics3d --lib unsafe_site_`,
  ]) {
    assert.ok(job.includes(`run: ${command}\n`), command);
  }
});

test("glue-shape job runs only the lock check on the core-wasm artifact", () => {
  const yaml = readCi();
  const job = jobBlock(yaml, "glue-shape");
  assert.notEqual(job, "", "glue-shape job is missing");
  assert.match(job, /needs: \[(?:changes, )?rust\]/);
  assert.match(job, /name: core-wasm\n\s+path: packages\/core\/wasm\//);
  assert.match(job, /run: node scripts\/wasm-interface\.mjs --check\n/);
  assert.equal(job.includes("wasm-factory-golden"), false, "golden check still named");
  assert.match(job, /timeout-minutes:/);
  const status = jobBlock(yaml, "ci-status");
  assert.match(status, /needs\['glue-shape'\]\.result/);
});

test("stack-pack runs after rust, packs and uploads stack-tarballs", () => {
  const job = jobBlock(readCi(), "stack-pack");
  assert.match(job, /needs: \[[^\]]*\bchanges\b[^\]]*\]/);
  assert.match(job, /needs: \[[^\]]*\brust\b[^\]]*\]/);
  const packAt = job.indexOf("run: node scripts/stack/pack.mjs --out stack");
  const buildAt = job.indexOf("run: pnpm build:ts");
  assert.equal(buildAt >= 0 && packAt > buildAt, true);
  for (const [name, artifactPath] of [
    ["physics3d-build-tools", "packages/physics3d/build-tools/"],
    ["physics3d-wasm-bvh", "packages/physics3d/wasm/bvh/"],
    ["physics3d-fracture-wasm", "packages/physics3d-fracture/wasm/"],
    ["core-wasm", "packages/core/wasm/"],
  ]) {
    const found = new RegExp(
      `name: ${name}\\n\\s+path: ${artifactPath.replace(/\//g, "\\/")}`,
    ).exec(job);
    assert.ok(found, name);
    assert.equal(found.index < packAt, true, name);
  }
  assert.match(job, /uses: actions\/upload-artifact@/);
  assert.match(job, /name: stack-tarballs\n\s+path: stack\/\n\s+retention-days: 7\n/);
});

test("stack-pack runs only when the change can impact the packed output", () => {
  const yaml = readCi();
  const job = jobBlock(yaml, "stack-pack");
  assert.match(job, /if: needs\.changes\.outputs\.stack == 'true'/);
  assert.doesNotMatch(job, /needs\.changes\.outputs\.code/);

  const changes = jobBlock(yaml, "changes");
  assert.match(changes, /^ {6}stack: \$\{\{ steps\.mode\.outputs\.stack \}\}$/m);
  const modeAt = changes.indexOf("name: Resolve mode");
  assert.equal(modeAt >= 0, true);
  const mode = changes.slice(modeAt);
  assert.match(mode, /STACK: \$\{\{ steps\.filter_every\.outputs\.stack \}\}/);
  const nonPr = mode.indexOf('if [ "$EVENT" != "pull_request" ]; then');
  const stackTrue = mode.indexOf('echo "stack=true" >> "$GITHUB_OUTPUT"');
  const elseAt = mode.indexOf("\n          else\n");
  const stackFromFilter = mode.indexOf('echo "stack=$STACK" >> "$GITHUB_OUTPUT"');
  assert.equal(
    nonPr >= 0 && stackTrue > nonPr && elseAt > stackTrue && stackFromFilter > elseAt,
    true,
  );

  const lines = changes.split("\n");
  const header = lines.indexOf("            stack:");
  assert.notEqual(header, -1);
  /** @type {string[]} */
  const patterns = [];
  for (let index = header + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith("              - '")) break;
    assert.equal(line.endsWith("'"), true);
    patterns.push(line.slice("              - '".length, -1));
  }
  const positive = patterns.filter((pattern) => !pattern.startsWith("!"));
  assert.equal(positive.length, 1);
  assert.equal(patterns[0], positive[0]);
  const pattern = positive[0] ?? "";
  assert.equal(pattern.includes("packages/**"), true);
  assert.equal(pattern.includes("crates/**"), true);
  assert.equal(pattern.includes("scripts/stack/**"), true);
  assert.equal(pattern.includes(".github/workflows/ci.yml"), true);
  assert.equal(patterns[1], "!**/*.md");
});

test("stack-pack has a timeout-minutes", () => {
  const job = jobBlock(readCi(), "stack-pack");
  const found = job.match(/timeout-minutes:\s*(\d+)/);
  assert.ok(found);
  const minutes = Number(found[1]);
  assert.equal(Number.isInteger(minutes) && minutes > 0, true);
});

test("ci-status needs and reads stack-pack", () => {
  const report = evaluateCiStatus(readCi());
  assert.deepEqual(report.missing, []);
  assert.deepEqual(report.unread, []);
  assert.equal(report.jobs.includes("stack-pack"), true);
});

const CONFORMANCE_WORKFLOW = ".github/workflows/plugin-conformance.yml";
const SELFTEST_DIR = ".github/selftest/plugin";
// installSatellite (scripts/stack/registry.mjs) rewrites these to the stack stamp.
const STACK_PLACEHOLDER = "1.0.0-integration.0.g0000000";

/**
 * The lines below `header` (exact line, indentation included) that are indented deeper.
 *
 * @param {string} yaml
 * @param {string} header
 * @returns {string}
 */
function childLines(yaml, header) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.indexOf(header);
  if (start === -1) return "";
  const depth = header.length - header.trimStart().length;
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end] ?? "";
    if (line.trim() !== "" && line.length - line.trimStart().length <= depth) break;
    end++;
  }
  return lines.slice(start + 1, end).join("\n");
}

/**
 * The steps of one job, one string per `- ` item.
 *
 * @param {string} job
 * @returns {string[]}
 */
function jobSteps(job) {
  /** @type {string[]} */
  const steps = [];
  for (const line of childLines(job, "    steps:").split("\n")) {
    if (line.startsWith("      - ")) steps.push(line);
    else if (steps.length > 0) steps[steps.length - 1] += `\n${line}`;
  }
  return steps;
}

/**
 * The shell text of every `run:` key, block scalars included.
 *
 * @param {string} yaml
 * @returns {string[]}
 */
function runTexts(yaml) {
  const lines = yaml.split(/\r?\n/);
  /** @type {string[]} */
  const runs = [];
  for (let index = 0; index < lines.length; index++) {
    const found = /^(\s*)(?:- )?run:\s*(.*)$/.exec(lines[index] ?? "");
    if (!found) continue;
    const value = found[2] ?? "";
    if (!/^[|>](?:[-+]?\d*|\d+[-+])$/.test(value)) {
      runs.push(value);
      continue;
    }
    const depth = (found[1] ?? "").length;
    /** @type {string[]} */
    const body = [];
    while (index + 1 < lines.length) {
      const next = lines[index + 1] ?? "";
      if (next.trim() !== "" && next.length - next.trimStart().length <= depth) break;
      body.push(next);
      index++;
    }
    runs.push(body.join("\n"));
  }
  return runs;
}

/** @returns {string} */
function readConformanceWorkflow() {
  const file = join(root, CONFORMANCE_WORKFLOW);
  assert.equal(existsSync(file), true, CONFORMANCE_WORKFLOW);
  return readFileSync(file, "utf8");
}

/** @param {string} step @returns {string} */
function stepIf(step) {
  return /^ {8}if: (.*)$/m.exec(step)?.[1] ?? "";
}

// Every condition a stack step may carry: a look-alike such as `inputs.stack-from-current-run`
// alone or `!inputs.stack` would run it, or skip it, on the wrong path.
const STACK_CONDITIONS = [
  "inputs.stack",
  "inputs.stack && !inputs.stack-from-current-run",
  "inputs.stack && inputs.stack-from-current-run",
  "always() && inputs.stack",
  "${{ !cancelled() && inputs.stack && inputs.repository == '' }}",
];

// Escaped: the outer bash keeps "$PROFILE" as text, and the harness shell reads it from env.
const STACK_CHECK_CMD = String.raw`--cmd "pnpm exec gwen-conformance check --profile \"\$PROFILE\" --lockfile-base HEAD"`;

test("plugin-conformance.yml checks the profile input in its first step, on every path", () => {
  const first = jobSteps(jobBlock(readConformanceWorkflow(), "conformance"))[0] ?? "";
  assert.doesNotMatch(first, /^ {8}if:/m);
  const lines = first.split("\n").map((line) => line.trim());
  for (const line of ['case "$PROFILE" in', "plugin | package | kit) ;;"]) {
    assert.equal(lines.includes(line), true, line);
  }
  assert.match(first, /^\s*\*\).*\bexit 1 ;;$/m);
});

test("plugin-conformance.yml is workflow_call, pins verdaccio 6.10.6 and SHA-pins every action", () => {
  const yaml = readConformanceWorkflow();
  const triggers = [...childLines(yaml, "on:").matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]);
  assert.deepEqual(triggers, ["workflow_call"]);
  const uses = [...yaml.matchAll(/^\s*(?:- )?uses:\s*(.*)$/gm)].map((m) => m[1] ?? "");
  assert.notEqual(uses.length, 0);
  for (const value of uses) {
    assert.doesNotMatch(value, /^\.\//, value);
    assert.match(value, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+$/, value);
  }
  // The pin lives in the stack harness once; a comment there names the same version.
  const registry = readFileSync(join(root, "scripts/stack/registry.mjs"), "utf8");
  assert.equal(registry.split('"verdaccio@6.10.6"').length - 1, 1);
  const versions = [...registry.matchAll(/verdaccio@([^\s"'`]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(versions)], ["6.10.6"]);
  assert.match(yaml, /scripts\/stack\/registry\.mjs" run /);
  assert.doesNotMatch(yaml, /verdaccio@/);
});

const CONFORMANCE_INPUTS = [
  ["gwen-ref", "string", "v1-alpha"],
  ["stack", "boolean", "true"],
  ["stack-from-current-run", "boolean", "false"],
  ["profile", "string", "plugin"],
  ["publish", "string", '""'],
  ["node-version", "string", '"22"'],
  ["working-directory", "string", '"."'],
  ["repository", "string", '""'],
  ["ref", "string", '""'],
];

test("plugin-conformance.yml declares its inputs, the optional stack-token secret and read-only permissions", () => {
  const yaml = readConformanceWorkflow();
  const call = childLines(yaml, "  workflow_call:");
  const inputs = childLines(call, "    inputs:");
  const names = [...inputs.matchAll(/^ {6}([\w-]+):$/gm)].map((m) => m[1]);
  assert.deepEqual(
    names,
    CONFORMANCE_INPUTS.map(([name]) => name),
  );
  for (const [name, type, value] of CONFORMANCE_INPUTS) {
    const input = childLines(inputs, `      ${name}:`).split("\n");
    assert.equal(input.includes(`        type: ${type}`), true, name);
    assert.equal(input.includes(`        default: ${value}`), true, name);
  }
  const secrets = childLines(call, "    secrets:");
  assert.deepEqual(
    [...secrets.matchAll(/^ {6}([\w-]+):$/gm)].map((m) => m[1]),
    ["stack-token"],
  );
  assert.equal(
    childLines(secrets, "      stack-token:").split("\n").includes("        required: false"),
    true,
  );
  assert.equal(childLines(yaml, "permissions:").trim(), "contents: read");
  const jobs = [...childLines(yaml, "jobs:").matchAll(/^ {2}([\w-]+):$/gm)].map((m) => m[1]);
  assert.deepEqual(jobs, ["conformance"]);
  const job = jobBlock(yaml, "conformance");
  assert.match(job, /^ {4}name: conformance$/m);
  assert.match(job, /^ {4}timeout-minutes: [1-9]\d*$/m);
  assert.doesNotMatch(job, /^ {4}permissions:/m);
});

test("plugin-conformance.yml downloads stack-tarballs from the latest green run, or from this run for the self-test", () => {
  const steps = jobSteps(jobBlock(readConformanceWorkflow(), "conformance"));
  const downloads = steps.filter((step) => step.includes("actions/download-artifact@"));
  assert.equal(downloads.length, 2);
  for (const step of downloads) assert.match(step, /^ {10}name: stack-tarballs$/m);
  const otherRun = downloads.find((step) => /^ {10}run-id:/m.test(step)) ?? "";
  const thisRun = downloads.find((step) => step !== otherRun) ?? "";
  assert.match(otherRun, /^ {10}repository: gwenjs\/gwen$/m);
  assert.equal(
    otherRun.includes("          github-token: ${{ secrets.stack-token || github.token }}"),
    true,
  );
  assert.equal(stepIf(otherRun), "inputs.stack && !inputs.stack-from-current-run");
  for (const key of ["repository", "run-id", "github-token"]) {
    assert.doesNotMatch(thisRun, new RegExp(`^\\s+${key}:`, "m"), key);
  }
  assert.equal(stepIf(thisRun), "inputs.stack && inputs.stack-from-current-run");

  const lookups = steps.filter((step) => step.includes("latest-run.mjs"));
  assert.equal(lookups.length, 1);
  const lookup = lookups[0] ?? "";
  const runId = /^ {10}run-id: \$\{\{ steps\.([\w-]+)\.outputs\.run-id \}\}$/m.exec(otherRun);
  assert.ok(runId, "run-id comes from a step output");
  assert.match(lookup, new RegExp(`^ {8}id: ${runId[1]}$`, "m"));
  assert.equal(stepIf(lookup), "inputs.stack && !inputs.stack-from-current-run");
  assert.equal(lookup.includes("GH_TOKEN: ${{ secrets.stack-token || github.token }}"), true);
  const call = 'node .gwen-stack/scripts/stack/latest-run.mjs --branch "$GWEN_REF"';
  assert.equal(lookup.includes(`${call} >> "$GITHUB_OUTPUT"`), true, call);
});

test("plugin-conformance.yml builds before the check and passes --lockfile-base HEAD to that same check call", () => {
  const steps = jobSteps(jobBlock(readConformanceWorkflow(), "conformance"));
  const stackSteps = steps.filter((step) => STACK_CONDITIONS.includes(stepIf(step)));
  const checks = stackSteps.flatMap((step) => step.match(/gwen-conformance check/g) ?? []);
  assert.equal(checks.length, 1);
  const run = stackSteps.find((step) => step.includes('registry.mjs" run')) ?? "";
  assert.equal(run.includes(STACK_CHECK_CMD), true, STACK_CHECK_CMD);
  const buildAt = run.indexOf('--cmd "pnpm build"');
  const checkAt = run.indexOf(STACK_CHECK_CMD);
  assert.equal(buildAt >= 0 && checkAt > buildAt, true);
});

test("the registry entry step ends the conformance job", () => {
  const steps = jobSteps(jobBlock(readConformanceWorkflow(), "conformance"));
  const found = steps.filter((step) => step.includes("registry-entry.mjs"));
  assert.equal(found.length, 1);
  const step = found[0] ?? "";
  assert.equal(steps.at(-1), step);
  assert.equal(stepIf(step), "${{ !cancelled() && inputs.stack && inputs.repository == '' }}");
  assert.deepEqual(runTexts(step), [
    'node .gwen-stack/scripts/stack/registry-entry.mjs --dir "$WORKDIR"',
  ]);
});

test("plugin-conformance.yml skips the stack steps with stack false and installs from the lockfile", () => {
  const steps = jobSteps(jobBlock(readConformanceWorkflow(), "conformance"));
  const stackSteps = steps.filter((step) =>
    /\.gwen-stack|stack-tarballs|registry\.mjs|latest-run\.mjs|stack-manifest/.test(step),
  );
  assert.equal(stackSteps.length >= 5, true);
  for (const step of stackSteps) {
    assert.equal(STACK_CONDITIONS.includes(stepIf(step)), true, step.split("\n")[0]);
  }
  const noStack = steps.filter((step) => stepIf(step) === "inputs.stack == false");
  assert.equal(noStack.length, 1);
  const step = noStack[0] ?? "";
  assert.match(step, /^ {8}working-directory: \$\{\{ inputs\.working-directory \}\}$/m);
  assert.match(step, /pnpm install --frozen-lockfile/);
  assert.match(step, /gwen-conformance check --profile "\$PROFILE"/);
  assert.doesNotMatch(step, /--lockfile-base|--no-frozen-lockfile|registry\.mjs/);
});

test("plugin-conformance.yml passes inputs through env and never through run text", () => {
  const yaml = readConformanceWorkflow();
  // The scan must read the body of every block scalar header (`|-`, `>+`, `|2`), or a run text hides there.
  const sample = [
    "  - run: |-",
    "      echo a",
    "  - run: >+",
    "      echo b",
    "  - run: |2",
    "      echo c",
    "  - run: echo d",
  ].join("\n");
  assert.deepEqual(
    runTexts(sample).map((text) => text.trim()),
    ["echo a", "echo b", "echo c", "echo d"],
  );
  const runs = runTexts(yaml);
  assert.notEqual(runs.length, 0);
  for (const text of runs) assert.doesNotMatch(text, /\$\{\{\s*(?:inputs|secrets)\./);
  const env = childLines(jobBlock(yaml, "conformance"), "    env:")
    .split("\n")
    .map((line) => line.trim());
  for (const line of [
    "PROFILE: ${{ inputs.profile }}",
    "WORKDIR: ${{ inputs.working-directory }}",
    "GWEN_REF: ${{ inputs.gwen-ref }}",
  ]) {
    assert.equal(env.includes(line), true, line);
  }
  // A stale .npmrc in the caller checkout breaks npm publish: the harness runs from RUNNER_TEMP.
  const run = runs.find((text) => text.includes('registry.mjs" run')) ?? "";
  const cdAt = run.indexOf('cd "$RUNNER_TEMP"');
  const callAt = run.indexOf('registry.mjs" run');
  assert.equal(cdAt >= 0 && callAt > cdAt, true);
});

test("plugin-conformance.yml runs the repository tests only behind the profile gate", () => {
  const runs = runTexts(readConformanceWorkflow()).filter((text) =>
    text.includes("gwen-conformance check"),
  );
  assert.equal(runs.length, 2);
  for (const text of runs) {
    const lines = text.split("\n").map((line) => line.trim());
    const gate = lines.indexOf('if [ "$PROFILE" != package ]; then');
    const close = lines.indexOf("fi", gate + 1);
    assert.equal(gate >= 0 && close > gate, true);
    const guarded = lines.slice(gate + 1, close);
    assert.equal(
      guarded.some((line) => line.includes("pnpm test")),
      true,
    );
    assert.equal(
      guarded.some((line) => line.includes("test:wasm")),
      true,
    );
    lines.forEach((line, index) => {
      if (/pnpm test\b|test:wasm/.test(line))
        assert.equal(index > gate && index < close, true, line);
    });
    const checkAt = lines.findIndex((line) => line.includes("gwen-conformance check"));
    assert.equal(checkAt >= 0 && checkAt < gate, true);
  }
});

/**
 * The shell text of the one conformance step that holds `marker`.
 *
 * @param {string} marker
 * @returns {string}
 */
function conformanceRun(marker) {
  const steps = jobSteps(jobBlock(readConformanceWorkflow(), "conformance"));
  const found = steps.filter((step) => step.includes(marker));
  assert.equal(found.length, 1, marker);
  return runTexts(found[0] ?? "")[0] ?? "";
}

const checkStep = () => conformanceRun('case "$PROFILE" in');
const stackStep = () => conformanceRun('registry.mjs" run');
const noStackStep = () => conformanceRun("pnpm install --frozen-lockfile");

/**
 * Runs one step as a runner does (`bash -e`), with `node` and `pnpm` replaced by recorders.
 * `lockfile` is written in the package directory; `seen` is its text when `node` starts.
 *
 * @param {string} script
 * @param {Record<string, string>} env
 * @param {string} [lockfile]
 */
function runStep(script, env, lockfile) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-conformance-step-"));
  try {
    const bin = join(dir, "bin");
    const workspace = join(dir, "workspace");
    const packageDir = join(workspace, "pkg");
    const runnerTemp = join(dir, "runner");
    for (const path of [bin, packageDir, runnerTemp]) mkdirSync(path, { recursive: true });
    const record = 'printf \'%s\\n\' "${0##*/}" "$@" --end-- >> "$CALLS"\n';
    const snapshot = 'cp "$GITHUB_WORKSPACE/$WORKDIR/pnpm-lock.yaml" "$SEEN" 2>/dev/null || true\n';
    writeFileSync(join(bin, "node"), `#!/bin/sh\n${record}${snapshot}`);
    writeFileSync(join(bin, "pnpm"), `#!/bin/sh\n${record}`);
    for (const name of ["node", "pnpm"]) chmodSync(join(bin, name), 0o755);
    const lockPath = join(packageDir, "pnpm-lock.yaml");
    if (lockfile !== undefined) writeFileSync(lockPath, lockfile);
    const calls = join(dir, "calls");
    const seen = join(dir, "seen");
    const result = spawnSync("bash", ["-e", "-c", script], {
      cwd: packageDir,
      encoding: "utf8",
      env: {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        GITHUB_WORKSPACE: workspace,
        WORKDIR: "pkg",
        RUNNER_TEMP: runnerTemp,
        CALLS: calls,
        SEEN: seen,
        ...env,
      },
    });
    const recorded = existsSync(calls) ? readFileSync(calls, "utf8") : "";
    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      workspace,
      runnerTemp,
      calls: recorded
        .split("\n--end--\n")
        .filter(Boolean)
        .map((call) => call.split("\n")),
      seen: existsSync(seen) ? readFileSync(seen, "utf8") : undefined,
      lockfile: existsSync(lockPath) ? readFileSync(lockPath, "utf8") : undefined,
      files: readdirSync(packageDir),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The arguments the harness gets, with the two runner directories named.
 *
 * @param {ReturnType<typeof runStep>} run
 * @returns {string[]}
 */
function harnessArgs(run) {
  assert.equal(run.status, 0, run.output);
  assert.equal(run.calls.length, 1, run.output);
  return (run.calls[0] ?? []).map((arg) =>
    arg.replace(run.workspace, "$WORKSPACE").replace(run.runnerTemp, "$RUNNER_TEMP"),
  );
}

const REPOSITORY_TESTS = ["pnpm test", "pnpm run --if-present test:wasm"];
const HARNESS_CHECK = 'pnpm exec gwen-conformance check --profile "$PROFILE" --lockfile-base HEAD';

/**
 * The harness arguments of a profile that runs the repository tests, with these `--publish` names.
 *
 * @param {string[]} names
 * @returns {string[]}
 */
function pluginHarnessArgs(names) {
  return [
    "node",
    "$WORKSPACE/.gwen-stack/scripts/stack/registry.mjs",
    "run",
    "--out",
    "$RUNNER_TEMP/stack",
    "--satellite",
    "$WORKSPACE/pkg",
    ...names.flatMap((name) => ["--publish", `https://github.com/gwenjs/${name}`]),
    ...["pnpm build", HARNESS_CHECK, ...REPOSITORY_TESTS].flatMap((cmd) => ["--cmd", cmd]),
  ];
}

test("plugin-conformance.yml accepts the profile kit and refuses an unknown one", () => {
  const script = checkStep();
  for (const profile of ["kit", "plugin", "package"]) {
    const run = runStep(script, { PROFILE: profile, PUBLISH: "" });
    assert.equal(run.status, 0, `${profile}: ${run.output}`);
  }
  for (const profile of ["", "framework", "Kit"]) {
    const run = runStep(script, { PROFILE: profile, PUBLISH: "" });
    assert.equal(run.status, 1, profile);
    assert.equal(run.output, `::error::profile must be plugin, package or kit, got '${profile}'\n`);
  }
});

test("plugin-conformance.yml runs the repository tests for the profile kit, on both paths", () => {
  for (const [profile, tests] of [
    ["kit", REPOSITORY_TESTS],
    ["plugin", REPOSITORY_TESTS],
    ["package", []],
  ]) {
    const env = { PROFILE: String(profile), PUBLISH: "" };
    const args = harnessArgs(runStep(stackStep(), env));
    const cmds = args.filter((_, index) => args[index - 1] === "--cmd");
    assert.deepEqual(cmds, ["pnpm build", HARNESS_CHECK, ...tests], `stack ${profile}`);
    const without = runStep(noStackStep(), env);
    assert.equal(without.status, 0, without.output);
    assert.deepEqual(
      without.calls.map((call) => call.join(" ")),
      [
        "pnpm install --frozen-lockfile",
        "pnpm build",
        `pnpm exec gwen-conformance check --profile ${profile}`,
        ...tests,
      ],
      `no stack ${profile}`,
    );
  }
});

test("plugin-conformance.yml declares the publish input, empty, and passes it by env", () => {
  const yaml = readConformanceWorkflow();
  const inputs = childLines(childLines(yaml, "  workflow_call:"), "    inputs:");
  const input = childLines(inputs, "      publish:").split("\n");
  assert.equal(input.includes("        type: string"), true);
  assert.equal(input.includes('        default: ""'), true);
  const env = childLines(jobBlock(yaml, "conformance"), "    env:")
    .split("\n")
    .map((line) => line.trim());
  assert.equal(env.includes("PUBLISH: ${{ inputs.publish }}"), true);
});

test("plugin-conformance.yml publishes each name of publish in order, none when it is empty", () => {
  const lockfile = "lockfileVersion: '9.0'\n";
  /** @param {string} publish */
  const args = (publish) =>
    harnessArgs(runStep(stackStep(), { PROFILE: "plugin", PUBLISH: publish }, lockfile));
  for (const publish of ["", "   "]) {
    assert.deepEqual(args(publish), pluginHarnessArgs([]), `'${publish}'`);
  }
  const names = ["input", "camera2D", "renderer-html", "sprite"];
  assert.deepEqual(args(names.join(" ")), pluginHarnessArgs(names));
  // Any white space separates two names, as in the check of the first step.
  assert.deepEqual(args(" sprite\ninput "), pluginHarnessArgs(["sprite", "input"]));
});

test("plugin-conformance.yml stops on a publish name that is not a repository name", () => {
  const script = checkStep();
  // The step runs where pnpm-lock.yaml is: an unquoted list would turn `*` into that name.
  const lockfile = "lockfileVersion: '9.0'\n";
  /** @param {string} publish */
  const check = (publish) => runStep(script, { PROFILE: "kit", PUBLISH: publish }, lockfile);
  for (const publish of ["", "  ", "input camera2D renderer-html sprite", "input\nsprite"]) {
    const run = check(publish);
    assert.equal(run.status, 0, `'${publish}': ${run.output}`);
  }
  for (const [publish, name] of [
    ["a/b", "a/b"],
    ["a_b", "a_b"],
    ["..", ".."],
    ["x;id", "x;id"],
    ["$(id)", "$(id)"],
    ["*", "*"],
    ["input\na_b", "a_b"],
  ]) {
    const run = check(String(publish));
    assert.equal(run.status, 1, publish);
    assert.equal(run.output, `::error::publish must hold repository names, got '${name}'\n`);
  }
});

const KIT_LOCKFILE = `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      '@gwenjs/core':
        specifier: 1.0.0-integration.1
        version: 1.0.0-integration.1
      typescript:
        specifier: ^6.0.2
        version: 6.0.2
      '@gwenjs/input':
        specifier: 0.1.2
        version: 0.1.2

packages:

  '@gwenjs/core@1.0.0-integration.1':
    resolution: {integrity: sha512-core}

  typescript@6.0.2:
    resolution: {integrity: sha512-ts}

snapshots:

  '@gwenjs/core@1.0.0-integration.1':
    dependencies:
      '@gwenjs/schema': 1.0.0

  '@gwenjs/schema@1.0.0': {}

  typescript@6.0.2: {}

  uses-core@1.0.0(@gwenjs/core@1.0.0-integration.1):
    dependencies:
      '@gwenjs/core': 1.0.0-integration.1
`;

const KIT_LOCKFILE_FORGOTTEN = `lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      typescript:
        specifier: ^6.0.2
        version: 6.0.2

packages:

  typescript@6.0.2:
    resolution: {integrity: sha512-ts}

snapshots:

  typescript@6.0.2: {}

  uses-core@1.0.0(@gwenjs/core@1.0.0-integration.1):
    dependencies:
      '@gwenjs/core': 1.0.0-integration.1
`;

test("plugin-conformance.yml forgets the locked @gwenjs packages only when publish is set", () => {
  /** @param {string} script @param {string} publish */
  const run = (script, publish) => {
    const done = runStep(script, { PROFILE: "kit", PUBLISH: publish }, KIT_LOCKFILE);
    assert.equal(done.status, 0, done.output);
    assert.deepEqual(done.files, ["pnpm-lock.yaml"]);
    return done;
  };
  const published = run(stackStep(), "input");
  assert.equal(published.seen, KIT_LOCKFILE_FORGOTTEN, "when the harness starts");
  assert.equal(published.lockfile, KIT_LOCKFILE_FORGOTTEN);
  for (const publish of ["", "  "]) {
    assert.equal(run(stackStep(), publish).seen, KIT_LOCKFILE, `'${publish}'`);
  }
  // Without the stack the install is frozen: the lockfile stays.
  assert.equal(run(noStackStep(), "input").lockfile, KIT_LOCKFILE);
});

test("plugin-conformance-matrix runs platformer-2d with profile kit and the repositories its peers need", () => {
  const job = jobBlock(readCi(), "plugin-conformance-matrix");
  const include = childLines(childLines(job, "    strategy:"), "        include:")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  assert.deepEqual(include, [
    "- repository: platformer-2d",
    "profile: kit",
    "publish: input camera2D renderer-html sprite",
  ]);
  const inputs = childLines(job, "    with:")
    .split("\n")
    .map((line) => line.trim());
  // An empty profile must never reach the workflow: the other repositories have none in the matrix.
  assert.equal(inputs.includes("profile: ${{ matrix.profile || 'plugin' }}"), true);
  assert.equal(inputs.includes("publish: ${{ matrix.publish || '' }}"), true);
});

test("plugin-conformance-selftest calls the reusable workflow after stack-pack on the fixture", () => {
  const yaml = readCi();
  const job = jobBlock(yaml, "plugin-conformance-selftest");
  assert.match(job, /^ {4}needs: \[changes, stack-pack\]$/m);
  assert.match(job, /^ {4}name: Plugin conformance self-test$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.stack == 'true'$/m);
  assert.match(job, /^ {4}uses: \.\/\.github\/workflows\/plugin-conformance\.yml$/m);
  const inputs = childLines(job, "    with:")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();
  assert.deepEqual(inputs, [
    "gwen-ref: ${{ github.sha }}",
    "stack-from-current-run: true",
    "working-directory: .github/selftest/plugin",
  ]);
  for (const key of ["runs-on", "steps", "timeout-minutes", "permissions"]) {
    assert.doesNotMatch(job, new RegExp(`^ {4}${key}:`, "m"), key);
  }
  assert.equal(
    yaml.indexOf("\n  plugin-conformance-selftest:\n") > yaml.indexOf("\n  stack-pack:\n"),
    true,
  );
});

test("ci-status needs and reads plugin-conformance-selftest", () => {
  const yaml = readCi();
  const report = evaluateCiStatus(yaml);
  assert.equal(report.jobs.includes("plugin-conformance-selftest"), true);
  const unlisted = report.jobs.filter((job) => job !== "ci-status" && !report.needs.includes(job));
  assert.deepEqual(unlisted, []);
  assert.deepEqual(report.unread, []);
  assert.match(jobBlock(yaml, "ci-status"), /needs\['plugin-conformance-selftest'\]\.result/);
});

test("the stack filter matches the self-test fixture and the reusable workflow", () => {
  const step = filterOwner(jobBlock(readCi(), "changes"), "stack");
  const patterns = step.filters.stack ?? [];
  const positive = patterns.filter((pattern) => !pattern.startsWith("!"));
  assert.equal(positive.length, 1);
  const pattern = positive[0] ?? "";
  assert.equal(pattern.includes(".github/selftest/**"), true);
  assert.equal(pattern.includes(".github/workflows/plugin-conformance.yml"), true);
  // Path matches need picomatch; the assertions above still run when it is absent.
  if (picomatch) {
    assert.equal(matches("stack", [".github/selftest/plugin/src/index.ts"]), true);
    assert.equal(matches("stack", [".github/workflows/plugin-conformance.yml"]), true);
    assert.equal(matches("stack", [".github/selftest/plugin/README.md"]), false);
  }
});

const SELFTEST_FILES = [
  "package.json",
  "pnpm-workspace.yaml",
  "vitest.config.mjs",
  "pnpm-lock.yaml",
  "public-api.snap.json",
  "tests/plugin.conformance.test.ts",
  "src/index.ts",
  "src/module.ts",
  "tsconfig.json",
  "README.md",
  "LICENSE",
];

test("the self-test fixture is a standalone plugin package", () => {
  for (const file of SELFTEST_FILES) {
    assert.equal(existsSync(join(root, SELFTEST_DIR, file)), true, file);
  }
  const raw = readFileSync(join(root, SELFTEST_DIR, "package.json"), "utf8");
  assert.doesNotMatch(raw, /workspace:/);
  const pkg = JSON.parse(raw);
  assert.equal(pkg.gwen?.type, "plugin");
  assert.deepEqual(Object.keys(pkg.exports ?? {}), [".", "./module"]);
  // A committed stamp means the harness rewrite was committed with the lockfile.
  const framework = Object.entries(pkg.devDependencies ?? {}).filter(([name]) =>
    name.startsWith("@gwenjs/"),
  );
  assert.equal(
    framework.some(([name]) => name === "@gwenjs/plugin-conformance"),
    true,
  );
  for (const [name, range] of framework) assert.equal(range, STACK_PLACEHOLDER, name);
  const lock = readFileSync(join(root, SELFTEST_DIR, "pnpm-lock.yaml"), "utf8");
  assert.equal(lock.startsWith("lockfileVersion: '9.0'\n"), true);
  const ownWorkspace = readFileSync(join(root, SELFTEST_DIR, "pnpm-workspace.yaml"), "utf8");
  assert.deepEqual(childLines(ownWorkspace, "packages:").trim(), '- "."');
  const workspace = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  const globs = [
    ...childLines(workspace, "packages:").matchAll(/^\s+- ['"]?([^'"\n]+)['"]?$/gm),
  ].map((m) => m[1] ?? "");
  assert.notEqual(globs.length, 0);
  for (const glob of globs) assert.equal(glob.startsWith(".github"), false, glob);
  if (picomatch) assert.equal(picomatch(globs)(SELFTEST_DIR), false);
});

test("the self-test lockfile lists every third-party dependency of @gwenjs/plugin-conformance", () => {
  const lockFile = join(root, SELFTEST_DIR, "pnpm-lock.yaml");
  assert.equal(existsSync(lockFile), true);
  const lock = readFileSync(lockFile, "utf8");
  const pkg = JSON.parse(
    readFileSync(join(root, "packages/plugin-conformance/package.json"), "utf8"),
  );
  const dependencies = Object.entries(pkg.dependencies ?? {});
  assert.notEqual(dependencies.length, 0);
  for (const [name, range] of dependencies) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    assert.match(lock, new RegExp(`^ {2}'?${escaped}@[^:\\s']+'?:`, "m"), name);
    // An exact pin must resolve to that version, or the stack install drifts.
    if (/^\d+\.\d+\.\d+$/.test(String(range))) {
      const pinned = `${escaped}@${String(range).replace(/\./g, "\\.")}`;
      assert.match(lock, new RegExp(`^ {2}'?${pinned}'?:`, "m"), `${name}@${range}`);
    }
  }
});

// The script name is split so this file does not contain it.
const deletedPublishScript = "verdaccio-publish" + ".sh";

test(`${deletedPublishScript} is deleted and verdaccio:publish runs the stack scripts`, () => {
  const scriptPath = join(root, "scripts", deletedPublishScript);
  assert.equal(existsSync(scriptPath), false);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const command = pkg.scripts?.["verdaccio:publish"];
  assert.equal(
    command,
    "pnpm build:ts && node scripts/stack/pack.mjs --out stack && node scripts/stack/registry.mjs publish --out stack",
  );
  const grep = spawnSync("git", ["grep", "-n", "-F", "--", deletedPublishScript], {
    cwd: root,
    encoding: "utf8",
    env: withoutGitHookEnv({ ...process.env }),
  });
  assert.equal(grep.status, 1, grep.stdout);
  assert.equal(grep.stdout, "");
  const control = spawnSync("git", ["grep", "-l", "-F", "--", "verdaccio:publish"], {
    cwd: root,
    encoding: "utf8",
    env: withoutGitHookEnv({ ...process.env }),
  });
  assert.equal(control.status, 0, control.stderr);
  assert.match(control.stdout, /package\.json/);
});

test("verdaccio:start creates the htpasswd directory before starting Verdaccio", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const command = pkg.scripts?.["verdaccio:start"];
  const yaml = readFileSync(join(root, "verdaccio.yaml"), "utf8");
  const found = yaml.match(/^auth:\n {2}htpasswd:\n {4}file:\s*(\S+)\s*$/m);
  assert.ok(found);
  const directory = dirname(found[1]);
  const authDir = directory.startsWith("./") ? directory.slice(2) : directory;
  assert.equal(authDir, ".verdaccio");
  assert.equal(command, `mkdir -p ${authDir} && verdaccio --config ./verdaccio.yaml`);
});

test("verdaccio.yaml does not claim the registry is never used in CI", () => {
  const text = readFileSync(join(root, "verdaccio.yaml"), "utf8");
  assert.equal(text.includes("jamais utilisé en CI"), false);
  assert.equal(text.includes("scripts/stack/"), true);
});

/**
 * Name and run of each step in one job. A folded run block is joined with " && ".
 *
 * @param {string} jobText
 * @returns {{ name: string, run: string }[]}
 */
function namedSteps(jobText) {
  /** @type {{ name: string, run: string }[]} */
  const steps = [];
  /** @type {{ name: string, run: string } | null} */
  let step = null;
  let runBlock = false;
  for (const line of jobText.split("\n")) {
    if (/^ {6}- /.test(line)) {
      if (step) steps.push(step);
      step = { name: "", run: "" };
      runBlock = false;
      const inlineName = /^ {6}- name: (.*)$/.exec(line);
      if (inlineName) step.name = inlineName[1] ?? "";
      continue;
    }
    if (!step) continue;
    const name = /^ {8}name: (.*)$/.exec(line);
    const run = /^ {8}run: ?(.*)$/.exec(line);
    if (name) step.name = name[1] ?? "";
    if (run) {
      if (run[1] === "|" || run[1] === ">") runBlock = true;
      else step.run = run[1] ?? "";
      continue;
    }
    if (runBlock && /^ {10}\S/.test(line)) {
      step.run = step.run ? `${step.run} && ${line.trim()}` : line.trim();
    } else if (runBlock && line.trim() !== "") {
      runBlock = false;
    }
  }
  if (step) steps.push(step);
  return steps;
}

const PLAYWRIGHT_JOBS = ["example-smoke", "browser-wasm", "vite-hmr-e2e"];

test("playwright jobs install no system dependencies or browsers at CI time", () => {
  const bannedNames = new Set([
    "Install Playwright system dependencies",
    "Install Playwright browser",
    "Install Playwright browsers",
  ]);
  for (const id of PLAYWRIGHT_JOBS) {
    const job = jobBlock(readCi(), id);
    assert.notEqual(job, "", `${id} job is absent`);
    const banned = namedSteps(job).filter(
      (step) =>
        bannedNames.has(step.name) ||
        step.run.includes("apt-get") ||
        step.run.includes("install-deps"),
    );
    assert.deepEqual(
      banned.map((step) => step.name),
      [],
      id,
    );
  }
});

const PULL_IMAGE_USES = "./.github/actions/pull-image";

/**
 * The pull-image step of one job: its position among the steps and its `with:` values.
 *
 * @param {string} job
 * @returns {{ at: number, image: string | undefined, home: string | undefined, names: string[] } | null}
 */
function pullImageStep(job) {
  const steps = jobSteps(job);
  const at = steps.findIndex((step) => step.startsWith(`      - uses: ${PULL_IMAGE_USES}`));
  if (at === -1) return null;
  const step = steps[at] ?? "";
  return {
    at,
    image: /^ {10}image: (\S+)\s*$/m.exec(step)?.[1],
    home: /^ {10}home: (\S+)\s*$/m.exec(step)?.[1],
    names: steps.map((text) => text.split("\n")[0] ?? ""),
  };
}

test("playwright jobs run in an image pinned by version and digest", () => {
  const pin = JSON.parse(readFileSync(join(root, "packages/core/package.json"), "utf8"))
    .devDependencies["@playwright/test"];
  assert.match(pin, /^\d+\.\d+\.\d+$/);
  const image = new RegExp(
    `^mcr\\.microsoft\\.com/playwright:v${pin.replace(/\./g, "\\.")}-[a-z0-9]+@sha256:[a-f0-9]{64}$`,
  );
  /** @type {string[]} */
  const images = [];
  for (const id of PLAYWRIGHT_JOBS) {
    const found = pullImageStep(jobBlock(readCi(), id));
    assert.ok(found?.image, `${id} gives no image to the pull-image action`);
    assert.match(found.image, image, id);
    images.push(found.image);
  }
  assert.deepEqual(images, [images[0], images[0], images[0]]);
});

test("playwright jobs call the pull-image action with the pinned image", () => {
  for (const id of PLAYWRIGHT_JOBS) {
    const found = pullImageStep(jobBlock(readCi(), id));
    assert.ok(found, `${id} does not call the pull-image action`);
    assert.ok(found.image, `${id} gives no image to the pull-image action`);
    const checkout = found.names.findIndex((line) => line.includes("actions/checkout@"));
    const setup = found.names.findIndex((line) =>
      line.includes("./.github/actions/setup-node-pnpm"),
    );
    assert.equal(checkout < found.at && found.at < setup, true, `${id} step order`);
  }
  const action = readFileSync(join(root, ".github/actions/pull-image/action.yml"), "utf8");
  assert.match(action, /pull-image\.sh/);
  assert.match(action, /--ipc=host/);
  for (const mount of [
    "$GITHUB_WORKSPACE:$GITHUB_WORKSPACE",
    "$RUNNER_TEMP:$RUNNER_TEMP",
    "$RUNNER_TOOL_CACHE:$RUNNER_TOOL_CACHE",
    "$HOME:$HOME",
  ]) {
    assert.equal(action.includes(mount), true, mount);
  }
});

test("playwright jobs have no container block and keep timeout-minutes 10", () => {
  for (const id of PLAYWRIGHT_JOBS) {
    const job = jobBlock(readCi(), id);
    assert.notEqual(job, "", `${id} job is absent`);
    assert.doesNotMatch(job, /^ {4}container:/m, id);
    assert.match(job, /^ {4}timeout-minutes: 10$/m, id);
  }
});

test("playwright jobs run their steps through a docker exec shell", () => {
  for (const id of PLAYWRIGHT_JOBS) {
    const job = jobBlock(readCi(), id);
    const shell = /^ {8}shell: (.+)$/m.exec(childLines(job, "    defaults:"))?.[1];
    assert.ok(shell, `${id} has no defaults.run.shell`);
    assert.match(shell, /^docker exec /, id);
    for (const forwarded of ["PATH", "CI", "GITHUB_STEP_SUMMARY"]) {
      assert.equal(shell.includes(` -e ${forwarded} `), true, `${id} forwards ${forwarded}`);
    }
    assert.match(shell, / playwright bash .*\{0\}$/, id);
  }
  const action = readFileSync(join(root, ".github/actions/pull-image/action.yml"), "utf8");
  assert.match(action, /--name/);
});

test("browser-wasm passes HOME /root to the container, not to the host job env", () => {
  const job = jobBlock(readCi(), "browser-wasm");
  assert.notEqual(job, "", "browser-wasm job is absent");
  assert.doesNotMatch(childLines(job, "    env:"), /HOME/);
  assert.equal(pullImageStep(job)?.home, "/root");
  assert.equal(
    namedSteps(job).some((step) => step.run === "pnpm --filter @gwenjs/core test:browser"),
    true,
  );
});

const PATHS_FILTER_USES = "dorny/paths-filter@0e4a8c6effa4802afeda77dc8d303f8176d7dfad";

const CODE_PATTERNS = ["**", "!**/*.md", "!docs/**", "!notes/**", "!internals-docs/**"];
const STACK_PATTERNS =
  "{packages/**,crates/**,scripts/stack/**,scripts/fix-dts-extensions.mjs,scripts/build-wasm.sh,pnpm-lock.yaml,pnpm-workspace.yaml,package.json,.github/workflows/ci.yml,.github/actions/**,.github/workflows/plugin-conformance.yml,.github/selftest/**}|!**/*.md|!docs/**".split(
    "|",
  );
const RUST_PATTERNS =
  "crates/**|Cargo.toml|Cargo.lock|deny.toml|wasm-size.json|scripts/**|.github/workflows/ci.yml".split(
    "|",
  );
const ROOT_PATTERNS =
  "pnpm-lock.yaml|pnpm-workspace.yaml|package.json|tsconfig*.json|oxlint.json|.oxfmtrc.json|scripts/**|.github/**".split(
    "|",
  );

/**
 * @typedef {{ id: string, quantifier: string, uses: string, filters: Record<string, string[]> }} FilterStep
 */

/** @param {string} changes @returns {FilterStep[]} */
function changesFilterSteps(changes) {
  const lines = changes.split("\n");
  /** @type {FilterStep[]} */
  const steps = [];
  for (let start = 0; start < lines.length; start++) {
    if (!(lines[start] ?? "").startsWith("      - ")) continue;
    let end = start + 1;
    while (end < lines.length && !(lines[end] ?? "").startsWith("      - ")) end++;
    const block = lines.slice(start, end);
    const usesLine = block.find((line) => /^\s*(?:-\s+)?uses:/.test(line));
    if (!usesLine || !usesLine.includes("dorny/paths-filter@")) continue;
    const idLine = block.find((line) => /^\s+id:/.test(line));
    const quantLine = block.find((line) => /^\s+predicate-quantifier:/.test(line));
    /** @type {Record<string, string[]>} */
    const filters = {};
    const filtersAt = block.findIndex((line) => line.trim() === "filters: |");
    let name = "";
    for (let i = filtersAt + 1; filtersAt !== -1 && i < block.length; i++) {
      const line = block[i] ?? "";
      const named = /^ {12}([A-Za-z0-9_-]+):\s*$/.exec(line);
      if (named) {
        name = named[1] ?? "";
        filters[name] = [];
        continue;
      }
      if (name && line.startsWith("              - '") && line.endsWith("'")) {
        filters[name].push(line.slice("              - '".length, -1));
        continue;
      }
      if (line.trim() === "") continue;
      break;
    }
    steps.push({
      id: idLine ? idLine.trim().replace(/^id:\s*/, "") : "",
      quantifier: quantLine ? quantLine.trim().replace(/^predicate-quantifier:\s*/, "") : "",
      uses: usesLine
        .trim()
        .replace(/^(?:-\s+)?uses:\s*/, "")
        .replace(/\s+#.*$/, ""),
      filters,
    });
    start = end - 1;
  }
  return steps;
}

/** @param {string} changes @param {string} filterName @returns {FilterStep} */
function filterOwner(changes, filterName) {
  const owners = changesFilterSteps(changes).filter((step) =>
    Object.hasOwn(step.filters, filterName),
  );
  assert.equal(owners.length, 1, filterName);
  const step = owners[0];
  assert.ok(step, filterName);
  return step;
}

/** One picomatch per pattern (`{dot: true}`), then the quantifier. Empty files match nothing.
 * @param {readonly string[]} patterns
 * @param {readonly string[]} files
 * @param {string} quantifier
 * @returns {boolean}
 */
function filesMatch(patterns, files, quantifier) {
  assert.ok(picomatch, "picomatch is required to evaluate a paths filter");
  return files.some((file) => {
    const hit = (pattern) => picomatch(pattern, { dot: true })(file);
    if (quantifier === "every") return patterns.every(hit);
    if (quantifier === "some") return patterns.some(hit);
    assert.fail(quantifier);
  });
}

/** @param {string} filterName @param {readonly string[]} files @returns {boolean} */
function matches(filterName, files) {
  const step = filterOwner(jobBlock(readCi(), "changes"), filterName);
  const patterns = step.filters[filterName] ?? [];
  return filesMatch(patterns, files, step.quantifier);
}

test("changes job evaluates the code and stack filters with every", () => {
  const steps = changesFilterSteps(jobBlock(readCi(), "changes"));
  const owners = steps.filter((step) => step.filters.code && step.filters.stack);
  assert.equal(owners.length, 1);
  const step = owners[0];
  assert.ok(step);
  assert.equal(step.quantifier, "every");
  assert.equal(step.uses, PATHS_FILTER_USES);
  assert.deepEqual(Object.keys(step.filters), ["code", "stack"]);
  assert.deepEqual(step.filters.code, CODE_PATTERNS);
  assert.deepEqual(step.filters.stack, STACK_PATTERNS);
  // Path matches need picomatch; the assertions above still run when it is absent.
  if (picomatch) {
    assert.equal(matches("code", ["README.md"]), false);
    assert.equal(matches("code", ["crates/gwen-core/src/lib.rs"]), true);
    assert.equal(matches("code", ["packages/core/src/index.ts"]), true);
    assert.equal(matches("code", ["docs/index.md"]), false);
    assert.equal(matches("stack", ["packages/core/src/index.ts"]), true);
    assert.equal(matches("stack", ["packages/core/README.md"]), false);
    assert.equal(matches("stack", ["docs/index.md"]), false);
  }
});

test("changes job evaluates the rust and root filters with some", () => {
  const steps = changesFilterSteps(jobBlock(readCi(), "changes"));
  const owners = steps.filter((step) => step.filters.rust && step.filters.root);
  assert.equal(owners.length, 1);
  const step = owners[0];
  assert.ok(step);
  assert.equal(step.quantifier, "some");
  assert.equal(step.uses, PATHS_FILTER_USES);
  assert.deepEqual(Object.keys(step.filters), ["rust", "root"]);
  assert.deepEqual(step.filters.rust, RUST_PATTERNS);
  assert.deepEqual(step.filters.root, ROOT_PATTERNS);
});

test("Resolve mode reads each filter output from the step that owns it", () => {
  const yaml = readCi();
  const changes = jobBlock(yaml, "changes");
  const codeId = filterOwner(changes, "code").id;
  const stackId = filterOwner(changes, "stack").id;
  const rustId = filterOwner(changes, "rust").id;
  const rootId = filterOwner(changes, "root").id;
  assert.equal(codeId, stackId);
  assert.equal(rustId, rootId);
  assert.notEqual(codeId, rustId);
  const env = resolveModeEnv(yaml);
  assert.ok(env.includes(`          CODE: \${{ steps.${codeId}.outputs.code }}`));
  assert.ok(env.includes(`          STACK: \${{ steps.${stackId}.outputs.stack }}`));
  assert.ok(env.includes(`          RUST: \${{ steps.${rustId}.outputs.rust }}`));
  assert.ok(env.includes(`          ROOT: \${{ steps.${rootId}.outputs.root }}`));
});

test(
  "rust and root filters match a Rust or workflow file alone and not a doc, with the ci.yml quantifier",
  {
    skip: picomatch === null ? "picomatch is absent and the repo has no node_modules" : false,
  },
  () => {
    assert.equal(matches("rust", ["crates/gwen-core/src/lib.rs"]), true);
    assert.equal(matches("rust", ["docs/index.md"]), false);
    assert.equal(matches("root", ["docs/index.md"]), false);
    assert.equal(matches("rust", [".github/workflows/ci.yml"]), true);
    assert.equal(matches("root", [".github/workflows/ci.yml"]), true);
    assert.equal(matches("rust", []), false);
    assert.equal(matches("root", []), false);
    assert.equal(matches("rust", ["docs/index.md", "crates/gwen-core/src/lib.rs"]), true);
    assert.equal(matches("root", ["pnpm-lock.yaml"]), true);
    assert.equal(matches("rust", ["pnpm-lock.yaml"]), false);
    const rust = filterOwner(jobBlock(readCi(), "changes"), "rust").filters.rust ?? [];
    const file = "crates/gwen-core/src/lib.rs";
    assert.equal(filesMatch(rust, [file], "every"), false);
    assert.equal(filesMatch(rust, [file], "some"), true);
  },
);

test("wasm-capacity is a required job", () => {
  const block = jobBlock(readCi(), "wasm-capacity");
  assert.notEqual(block, "");
  assert.match(block, /ubuntu-24.04-arm/);
  assert.match(block, /os: ubuntu-24.04\n/);
  assert.doesNotMatch(block, /continue-on-error/);
});

// Diff of 2 docs files and 12 package files, both commits on v1-alpha.
// pnpm gives the docs files to the root project, named gwen.
const ROOT_FILTER_RANGE = "3567481a...85e5b3d5";

/**
 * Names of the projects pnpm selects for the given filters, or null when pnpm cannot answer.
 *
 * @param {string[]} filters
 * @returns {string[] | null}
 */
function selectedProjects(filters) {
  const run = spawnSync("pnpm", [...filters, "list", "--depth", "-1", "--json"], {
    cwd: root,
    encoding: "utf8",
    env: withoutGitHookEnv(process.env),
  });
  if (run.error || run.status !== 0) return null;
  return JSON.parse(run.stdout).map((/** @type {{ name: string }} */ project) => project.name);
}

/**
 * Raw text of one step of a job. namedSteps stops at the first indented line of a run block.
 *
 * @param {string} jobText
 * @param {string} name
 * @returns {string}
 */
function stepText(jobText, name) {
  const lines = jobText.split("\n");
  const start = lines.indexOf(`      - name: ${name}`);
  if (start === -1) return "";
  let end = start + 1;
  while (end < lines.length && !/^ {6}- /.test(lines[end] ?? "")) end++;
  return lines.slice(start, end).join("\n");
}

// Seconds from CI run 47844052006. Packages that run did not name stay under 16 s.
const SHARD_SECONDS = {
  "@gwenjs/plugin-conformance": 204,
  "@gwenjs/core": 84,
  "@gwenjs/vite": 60,
  "@gwenjs/physics3d": 38,
  "@gwenjs/docs-check": 30,
  "@gwenjs/app": 24,
  "@gwenjs/physics2d": 19,
};
const SHARD_DEFAULT_SECONDS = 8;
const TYPESCRIPT_TESTS_IF =
  "if: needs.changes.outputs.code == 'true' && needs.ts-plan.outputs.shards != '0'";

/**
 * @param {string} pattern
 * @returns {string[]}
 */
function workspacePackageDirs(pattern) {
  const star = pattern.indexOf("*");
  if (star === -1) return [join(root, pattern)];
  const slash = pattern.lastIndexOf("/", star);
  const parent = slash === -1 ? root : join(root, pattern.slice(0, slash));
  const prefix = pattern.slice(slash + 1, star);
  const suffix = pattern.slice(star + 1);
  if (!existsSync(parent)) return [];
  return readdirSync(parent)
    .filter((name) => name.startsWith(prefix) && name.endsWith(suffix))
    .map((name) => join(parent, name));
}

/** @returns {string[]} */
function gwenPackagesWithTestScript() {
  const yaml = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  const patterns = [...yaml.matchAll(/^ {2}- ['"]([^'"]+)['"]\s*$/gm)].map(
    (match) => match[1] ?? "",
  );
  const names = [];
  for (const pattern of patterns) {
    for (const dir of workspacePackageDirs(pattern)) {
      const file = join(dir, "package.json");
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, "utf8"));
      if (
        typeof pkg.name === "string" &&
        pkg.name.startsWith("@gwenjs/") &&
        typeof pkg.scripts?.test === "string"
      ) {
        names.push(pkg.name);
      }
    }
  }
  return names;
}

/**
 * @param {string[]} args
 * @returns {{ include: { shard: number, projects: string[], filters: string, vitest_shard: string }[] }}
 */
function shardPlan(args) {
  const run = spawnSync(process.execPath, [join(root, "scripts/ts-test-shards.mjs"), ...args], {
    cwd: root,
    encoding: "utf8",
    env: withoutGitHookEnv(process.env),
  });
  assert.equal(run.status, 0, `${args.join(" ")}\n${run.stderr || run.stdout}`);
  const plan = JSON.parse(run.stdout);
  assert.ok(Array.isArray(plan.include), "plan.include is an array");
  return plan;
}

/**
 * @param {{ projects: string[], vitest_shard: string }} entry
 * @returns {number}
 */
function shardSeconds(entry) {
  const total = entry.projects.reduce(
    (sum, name) => sum + (SHARD_SECONDS[name] ?? SHARD_DEFAULT_SECONDS),
    0,
  );
  const parts = entry.vitest_shard === "" ? 1 : Number(entry.vitest_shard.split("/")[1]);
  return total / parts;
}

test("ts-test-shards plans five balanced shards in full mode", () => {
  const plan = shardPlan(["--all", "--count", "5"]);
  assert.equal(plan.include.length, 5);
  assert.deepEqual(
    plan.include.map((entry) => entry.shard),
    [1, 2, 3, 4, 5],
  );
  const seen = new Map();
  for (const entry of plan.include) {
    assert.equal(typeof entry.filters, "string");
    assert.equal(typeof entry.vitest_shard, "string");
    assert.equal(entry.filters, entry.projects.map((name) => `--filter ${name}`).join(" "));
    assert.ok(
      shardSeconds(entry) <= 110,
      `${entry.projects.join(",")} weighs ${shardSeconds(entry)}`,
    );
    for (const name of entry.projects) seen.set(name, (seen.get(name) ?? 0) + 1);
  }
  const expected = gwenPackagesWithTestScript();
  assert.deepEqual([...seen.keys()].sort(), [...expected].sort());
  for (const name of expected) {
    assert.equal(seen.get(name), name === "@gwenjs/plugin-conformance" ? 2 : 1, name);
  }
  const halves = plan.include.filter((entry) => entry.projects[0] === "@gwenjs/plugin-conformance");
  assert.equal(halves.length, 2);
  for (const entry of halves) assert.deepEqual(entry.projects, ["@gwenjs/plugin-conformance"]);
  assert.deepEqual(
    halves.map((entry) => entry.vitest_shard),
    ["1/2", "2/2"],
  );
});

test("ts-test-shards keeps one selected package in one shard", () => {
  const plan = shardPlan(["--selected", "@gwenjs/math"]);
  assert.equal(plan.include.length, 1);
  assert.deepEqual(plan.include[0]?.projects, ["@gwenjs/math"]);
  assert.equal(plan.include[0]?.vitest_shard, "");
});

test("ts-test-shards plans nothing when no package is selected", () => {
  const plan = shardPlan(["--selected", ""]);
  assert.deepEqual(plan, { include: [] });
  const select = stepText(jobBlock(readCi(), "ts-plan"), "Select packages");
  assert.match(select, /echo "shards=/);
  assert.match(select, /include\.length/);
});

test("ts-test-shards drops selected packages without a test script", () => {
  const alone = shardPlan(["--selected", "@gwenjs/fixture-app-hmr"]);
  assert.deepEqual(alone.include, []);
  const mix = shardPlan(["--selected", "@gwenjs/fixture-app-hmr,@gwenjs/math"]);
  assert.deepEqual(
    mix.include.map((entry) => entry.projects),
    [["@gwenjs/math"]],
  );
});

test("ts-test-shards splits plugin-conformance and packs the other selected packages", () => {
  const plan = shardPlan([
    "--selected",
    "@gwenjs/plugin-conformance,@gwenjs/core,@gwenjs/math",
    "--count",
    "5",
  ]);
  assert.equal(plan.include.length, 4);
  assert.deepEqual(
    plan.include.map((entry) => entry.projects),
    [
      ["@gwenjs/plugin-conformance"],
      ["@gwenjs/plugin-conformance"],
      ["@gwenjs/core"],
      ["@gwenjs/math"],
    ],
  );
  assert.deepEqual(
    plan.include.map((entry) => entry.vitest_shard),
    ["1/2", "2/2", "", ""],
  );
  assert.deepEqual(
    plan.include.map((entry) => entry.shard),
    [1, 2, 3, 4],
  );
});

test("ts-test-shards exits when the runner count cannot hold the packages left after a split", () => {
  const selected = "@gwenjs/plugin-conformance,@gwenjs/math,@gwenjs/core";
  const tight = spawnSync(
    process.execPath,
    [join(root, "scripts/ts-test-shards.mjs"), "--selected", selected, "--count", "2"],
    { cwd: root, encoding: "utf8", env: withoutGitHookEnv(process.env) },
  );
  assert.equal(tight.status, 1, tight.stdout);
  assert.match(tight.stderr, /@gwenjs\/core/);
  assert.match(tight.stderr, /@gwenjs\/math/);
  assert.doesNotMatch(tight.stdout, /@gwenjs\/math/);
  const room = shardPlan(["--selected", selected, "--count", "3"]);
  assert.deepEqual(room.include[2]?.projects, ["@gwenjs/core", "@gwenjs/math"]);
});

test("the typescript-tests job runs one vitest per runner after ts-plan", () => {
  const typescript = jobBlock(readCi(), "typescript");
  assert.equal(stepText(typescript, "Test packages"), "");
  assert.match(typescript, /needs: \[[^\]]*ts-plan[^\]]*\]/);
  const typecheck = stepText(typescript, "Typecheck");
  assert.match(typecheck, /needs\.ts-plan\.outputs\.full/);
  assert.match(typecheck, /needs\.ts-plan\.outputs\.filters/);
  assert.match(typecheck, /pnpm \$FILTERS /);
  const wasm = stepText(typescript, "Test WASM");
  assert.match(wasm, /needs\.ts-plan\.outputs\.full == 'true'/);
  assert.match(wasm, /needs\.ts-plan\.outputs\.core == 'true'/);
  const job = jobBlock(readCi(), "typescript-tests");
  assert.notEqual(job, "", "typescript-tests job is absent");
  assert.match(job, /needs: \[[^\]]*\bchanges\b[^\]]*\]/);
  assert.match(job, /needs: \[[^\]]*\blint\b[^\]]*\]/);
  assert.match(job, /needs: \[[^\]]*\brust\b[^\]]*\]/);
  assert.match(job, /needs: \[[^\]]*\bts-plan\b[^\]]*\]/);
  assert.equal(
    job
      .split("\n")
      .find((line) => /^ {4}if:/.test(line))
      ?.trim(),
    TYPESCRIPT_TESTS_IF,
  );
  assert.match(job, /fail-fast: false/);
  assert.match(job, /fromJson\(needs\.ts-plan\.outputs\.plan\)/);
  const buildAt = job.indexOf("run: pnpm build:ts");
  assert.notEqual(buildAt, -1, "no pnpm build:ts step");
  for (const artifact of [
    "physics3d-build-tools",
    "physics3d-wasm-bvh",
    "physics3d-fracture-wasm",
    "core-wasm",
  ]) {
    const at = job.indexOf(`name: ${artifact}\n`);
    assert.ok(at !== -1 && at < buildAt, artifact);
  }
  const step = stepText(job, "Test packages");
  assert.ok(buildAt < job.indexOf("- name: Test packages"));
  assert.match(step, /pnpm \$FILTERS --workspace-concurrency=1 test/);
  assert.match(step, /matrix\.vitest_shard/);
  assert.match(step, /pnpm \$FILTERS --workspace-concurrency=1 test --shard="\$VITEST_SHARD"/);
  assert.doesNotMatch(step, / -- --shard/);
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.match(
    pkg.scripts["test:ts"],
    /(^| )--workspace-concurrency=1( |$)/,
    "test:ts runs one workspace project at a time: four vitest runs on two cores starve the 5 s tests",
  );
});

test("ts-plan selects the pull request packages without the root project", (t) => {
  const job = jobBlock(readCi(), "ts-plan");
  assert.notEqual(job, "", "ts-plan job is absent");
  assert.match(job, /needs: \[changes\]/);
  assert.match(job, /if: needs\.changes\.outputs\.code == 'true'/);
  const select = stepText(job, "Select packages");
  assert.notEqual(select, "", "ts-plan has a Select packages step");
  const base = select.match(/^ +filters="(--filter \.\.\.\[origin\/\$BASE\.\.\.HEAD\][^"]*)"$/m);
  assert.ok(base, "Select packages builds filters= from the changed-since filter");
  assert.match(
    base[1] ?? "",
    /(^| )--filter '?!gwen'?( |$)/,
    "the root project is excluded: its test script reruns the whole suite, and a docs/** change selects it",
  );
  assert.match(select, /pnpm \$FILTERS list --depth -1 --json/);
  assert.match(select, /--selected/);
  assert.match(select, /--all/);
  const typecheck = stepText(jobBlock(readCi(), "typescript"), "Typecheck");
  assert.match(typecheck, /pnpm \$FILTERS /, "Typecheck splits $FILTERS into separate arguments");

  const resolvable = ["3567481a", "85e5b3d5"].every(
    (sha) =>
      spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], {
        cwd: root,
        env: withoutGitHookEnv(process.env),
      }).status === 0,
  );
  const changed = ["--filter", `...[${ROOT_FILTER_RANGE}]`];
  const without = resolvable ? selectedProjects(changed) : null;
  if (without === null) {
    t.diagnostic(
      "pnpm part skipped: the range is not in this checkout or pnpm cannot list the workspace",
    );
    return;
  }
  assert.ok(without.includes("gwen"), "without the exclusion a docs change selects the root");
  const kept = selectedProjects([...changed, "--filter", "!gwen"]);
  assert.ok(kept !== null, "pnpm lists the workspace with the exclusion");
  assert.deepEqual([...kept].sort(), without.filter((name) => name !== "gwen").sort());
});

/**
 * @param {string} tsTestsResult
 * @param {string} [benchResult]
 * @param {string} [viteHmrResult]
 * @returns {string}
 */
function checkAllJobsScript(tsTestsResult, benchResult = "success", viteHmrResult = "success") {
  const text = stepText(jobBlock(readCi(), "ci-status"), "Check all jobs");
  const body = text.replace(/^.*\n\s*run: \|\n/, "");
  return body.replace(/\$\{\{([\s\S]*?)\}\}/g, (_all, expr) => {
    if (expr.includes("typescript-tests")) return tsTestsResult;
    if (expr.includes("needs.bench.result")) return benchResult;
    if (expr.includes("vite-hmr-e2e")) return viteHmrResult;
    return "success";
  });
}

test("bench job needs rust and not typescript", () => {
  const job = jobBlock(readCi(), "bench");
  assert.match(job, /^ {4}needs: \[changes, rust\]$/m);
  assert.doesNotMatch(job, /^ {4}needs:.*\btypescript\b/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.bench == 'true'$/m);
  for (const [result, code] of [
    ["failure", 1],
    ["cancelled", 1],
    ["skipped", 0],
    ["success", 0],
  ]) {
    const run = spawnSync("bash", ["-c", checkAllJobsScript("success", result)], {
      encoding: "utf8",
    });
    assert.equal(run.status, code, `${result}\n${run.stdout}\n${run.stderr}`);
  }
});

test("ci-status fails when a typescript-tests shard fails or is cancelled", () => {
  const status = jobBlock(readCi(), "ci-status");
  assert.match(status, /needs: \[[^\]]*\bts-plan\b/);
  assert.match(status, /needs: \[[^\]]*\btypescript-tests\b/);
  assert.match(status, /needs\['ts-plan'\]\.result/);
  assert.match(status, /needs\['typescript-tests'\]\.result/);
  for (const [result, code] of [
    ["failure", 1],
    ["cancelled", 1],
    ["skipped", 0],
    ["success", 0],
  ]) {
    const run = spawnSync("bash", ["-c", checkAllJobsScript(result)], { encoding: "utf8" });
    assert.equal(run.status, code, `${result}\n${run.stdout}\n${run.stderr}`);
  }
});

test("example-smoke runs platformer-2d, hello-light and hello-3d after rust", () => {
  const job = jobBlock(readCi(), "example-smoke");
  assert.notEqual(job, "", "example-smoke job is absent");
  assert.match(job, /needs: \[[^\]]*\bchanges\b[^\]]*\]/);
  assert.match(job, /needs: \[[^\]]*\brust\b[^\]]*\]/);
  assert.match(job, /if: needs\.changes\.outputs\.code == 'true'/);
  assert.match(job, /fail-fast: false/);
  assert.match(job, /example: \[platformer-2d, hello-light, hello-3d\]/);
});

test("example-smoke downloads the four WASM artifacts, never caches and never continues on error", () => {
  const job = jobBlock(readCi(), "example-smoke");
  assert.notEqual(job, "", "example-smoke job is absent");
  const buildAt = job.indexOf("run: pnpm build:ts");
  assert.notEqual(buildAt, -1, "no pnpm build:ts step");
  for (const [name, artifactPath] of [
    ["physics3d-build-tools", "packages/physics3d/build-tools/"],
    ["physics3d-wasm-bvh", "packages/physics3d/wasm/bvh/"],
    ["physics3d-fracture-wasm", "packages/physics3d-fracture/wasm/"],
    ["core-wasm", "packages/core/wasm/"],
  ]) {
    const found = new RegExp(
      `name: ${name}\\n\\s+path: ${artifactPath.replace(/\//g, "\\/")}`,
    ).exec(job);
    assert.ok(found, name);
    assert.equal(found.index < buildAt, true, name);
  }
  assert.doesNotMatch(job, /continue-on-error/);
  assert.doesNotMatch(job, /actions\/cache@/);
});

test("example-smoke typechecks, builds, checks the output and plays the 2D game", () => {
  const job = jobBlock(readCi(), "example-smoke");
  assert.notEqual(job, "", "example-smoke job is absent");
  const order = [
    "run: pnpm --filter example-${{ matrix.example }} example:typecheck",
    "run: pnpm --filter example-${{ matrix.example }} example:build",
    "run: pnpm --filter example-${{ matrix.example }} example:test",
    "run: pnpm --filter example-platformer-2d example:e2e",
    "run: node examples/_harness/report.mjs ${{ matrix.example }}",
  ].map((step) => job.indexOf(step));
  assert.equal(
    order.every((at) => at >= 0),
    true,
    order.join(),
  );
  assert.equal(order.join(), [...order].sort((a, b) => a - b).join(), order.join());
  assert.match(
    job,
    /if: matrix\.example == 'platformer-2d'\n\s+run: pnpm --filter example-platformer-2d example:e2e/,
  );
  assert.match(job, /GITHUB_STEP_SUMMARY/);
  const read = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));
  const pin = read("packages/core/package.json").devDependencies["@playwright/test"];
  assert.equal(
    read("examples/platformer-2d/package.json").devDependencies["@playwright/test"],
    pin,
  );
});

test("example-smoke has a timeout-minutes", () => {
  const job = jobBlock(readCi(), "example-smoke");
  assert.notEqual(job, "", "example-smoke job is absent");
  const found = job.match(/timeout-minutes:\s*(\d+)/);
  assert.ok(found, "timeout-minutes is absent");
  assert.equal(Number.isInteger(Number(found[1])) && Number(found[1]) > 0, true);
});

test("ci-status needs and reads example-smoke", () => {
  const report = evaluateCiStatus(readCi());
  assert.equal(report.jobs.includes("example-smoke"), true);
  const unlisted = report.jobs.filter((job) => job !== "ci-status" && !report.needs.includes(job));
  assert.deepEqual(unlisted, []);
  assert.deepEqual(report.unread, []);
  assert.match(jobBlock(readCi(), "ci-status"), /needs\['example-smoke'\]\.result/);
});

test("vite-hmr-e2e downloads the four WASM artifacts, builds, then runs the vite Playwright project", () => {
  const job = jobBlock(readCi(), "vite-hmr-e2e");
  assert.notEqual(job, "", "vite-hmr-e2e job is absent");
  assert.match(job, /needs: \[[^\]]*\bchanges\b[^\]]*\]/);
  assert.match(job, /needs: \[[^\]]*\brust\b[^\]]*\]/);
  assert.match(job, /if: needs\.changes\.outputs\.code == 'true'/);
  const buildAt = job.indexOf("run: pnpm build:ts");
  const runAt = job.indexOf("run: pnpm --filter @gwenjs/vite test:browser");
  assert.notEqual(buildAt, -1, "no pnpm build:ts step");
  assert.equal(runAt > buildAt, true, "the HMR tests must run after the build");
  for (const [name, artifactPath] of [
    ["physics3d-build-tools", "packages/physics3d/build-tools/"],
    ["physics3d-wasm-bvh", "packages/physics3d/wasm/bvh/"],
    ["physics3d-fracture-wasm", "packages/physics3d-fracture/wasm/"],
    ["core-wasm", "packages/core/wasm/"],
  ]) {
    const found = new RegExp(
      `name: ${name}\\n\\s+path: ${artifactPath.replace(/\//g, "\\/")}`,
    ).exec(job);
    assert.ok(found, name);
    assert.equal(found.index < buildAt, true, name);
  }
  assert.doesNotMatch(job, /continue-on-error/);
  assert.doesNotMatch(job, /actions\/cache@/);
});

test("ci-status needs and reads vite-hmr-e2e", () => {
  const report = evaluateCiStatus(readCi());
  assert.equal(report.jobs.includes("vite-hmr-e2e"), true);
  const unlisted = report.jobs.filter((job) => job !== "ci-status" && !report.needs.includes(job));
  assert.deepEqual(unlisted, []);
  assert.deepEqual(report.unread, []);
  assert.match(jobBlock(readCi(), "ci-status"), /needs\['vite-hmr-e2e'\]\.result/);
});

/**
 * The faults of the sharded vite-hmr-e2e job, none when its parts run the whole suite once
 *
 * @param {string} yaml
 * @returns {string[]}
 */
function partsFaults(yaml) {
  const job = jobBlock(yaml, "vite-hmr-e2e");
  const strategy = childLines(job, "    strategy:");
  const list = /^ {8}shard: \[([^\]]*)\]$/m.exec(strategy)?.[1] ?? "";
  const parts = list
    .split(",")
    .map(Number)
    .sort((a, b) => a - b);
  const faults = [];
  if (parts.length < 2 || parts.some((part, at) => part !== at + 1)) {
    faults.push(`matrix: shard is [${list}], not 1 to N with N of 2 or more`);
  }
  /** @type {[string, string, RegExp][]} */
  const sharded = [
    [
      "command",
      runTexts(job)
        .filter((text) => text.includes("test:browser"))
        .join("; "),
      /^pnpm --filter @gwenjs\/vite test:browser --shard=(.+)\/(\d+)$/,
    ],
    [
      "job name",
      /^ {4}name: (.*)$/m.exec(job)?.[1] ?? "",
      /^Vite HMR e2e \(Playwright (.+)\/(\d+)\)$/,
    ],
  ];
  for (const [label, text, shape] of sharded) {
    const [, part, total] = shape.exec(text) ?? [];
    if (part === undefined) faults.push(`${label}: "${text}" is not one part of the whole suite`);
    else {
      if (part !== "${{ matrix.shard }}") faults.push(`part number: the ${label} has ${part}`);
      if (Number(total) !== parts.length) {
        faults.push(`total: the ${label} has ${total} for ${parts.length} parts`);
      }
    }
  }
  if (!/^ {6}fail-fast: false$/m.test(strategy)) faults.push("fail-fast: it is not false");
  const limit = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(job)?.[1]);
  if (!(limit <= 10)) faults.push(`limit: ${limit} minutes, not 10 or less`);
  const upload = jobSteps(job).find((step) => step.includes("actions/upload-artifact@")) ?? "";
  if (!/^ {10}name: .*\$\{\{ matrix\.shard \}\}/m.test(upload)) {
    faults.push("artifact: its name does not hold the part");
  }
  return faults;
}

test("vite-hmr-e2e runs in parts that cover the whole suite", () => {
  assert.deepEqual(partsFaults(readCi()), []);
});

test("the vite-hmr-e2e parts check names the cause of a broken matrix", () => {
  const yaml = readCi();
  assert.deepEqual(partsFaults(yaml), []);
  const job = jobBlock(yaml, "vite-hmr-e2e");
  const command = "--shard=${{ matrix.shard }}/4";
  for (const [from, to, cause] of [
    ["shard: [1, 2, 3, 4]", "shard: [1, 3, 4]", /^matrix: /],
    ["shard: [1, 2, 3, 4]", "shard: [1, 2, 3]", /^total: /],
    [command, "--shard=${{ matrix.shard }}/5", /^total: /],
    [command, "--shard=1/4", /^part number: /],
  ]) {
    const broken = yaml.replace(job, () => job.replace(String(from), () => String(to)));
    assert.notEqual(broken, yaml, `${to} was not applied`);
    const faults = partsFaults(broken);
    assert.ok(
      faults.some((fault) => new RegExp(cause).test(fault)),
      `${to}: ${faults.join(" | ")}`,
    );
  }
});

test("ci-status fails when one part of vite-hmr-e2e fails or is cancelled", () => {
  // A matrix job gives one result: one red or cut part makes it `failure` or `cancelled`
  assert.match(jobBlock(readCi(), "vite-hmr-e2e"), /^ {8}shard: \[/m);
  for (const [result, code] of [
    ["failure", 1],
    ["cancelled", 1],
    ["success", 0],
  ]) {
    const script = checkAllJobsScript("success", "success", String(result));
    const run = spawnSync("bash", ["-c", script], { encoding: "utf8" });
    assert.equal(run.status, code, `${result}\n${run.stdout}\n${run.stderr}`);
  }
});

// Official plugin and kit repositories of the matrix: the stack run satellites minus the cli (profile package).
const MATRIX_REPOSITORIES = [
  "input",
  "renderer-html",
  "camera2D",
  "camera3D",
  "renderer-three",
  "renderer-canvas",
  "assets",
  "audio",
  "inspector",
  "sprite",
  "platformer-2d",
];

/** @param {string} job @returns {string[]} */
function matrixRepositories(job) {
  const matrix = childLines(job, "    strategy:");
  const list = /^ {8}repository: \[([^\]]*)\]$/m.exec(matrix)?.[1] ?? "";
  return list
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

test("plugin-conformance-matrix calls the reusable workflow once per repository at integration/hooks", () => {
  const job = jobBlock(readCi(), "plugin-conformance-matrix");
  assert.match(job, /^ {4}uses: \.\/\.github\/workflows\/plugin-conformance\.yml$/m);
  assert.deepEqual(matrixRepositories(job), MATRIX_REPOSITORIES);
  assert.match(childLines(job, "    strategy:"), /^ {6}fail-fast: false$/m);
  const inputs = childLines(job, "    with:")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();
  assert.deepEqual(inputs, [
    "gwen-ref: ${{ github.sha }}",
    "profile: ${{ matrix.profile || 'plugin' }}",
    "publish: ${{ matrix.publish || '' }}",
    "ref: integration/hooks",
    "repository: gwenjs/${{ matrix.repository }}",
    "stack-from-current-run: true",
  ]);
  for (const key of ["runs-on", "steps", "timeout-minutes", "permissions"]) {
    assert.doesNotMatch(job, new RegExp(`^ {4}${key}:`, "m"), key);
  }
});

test("plugin-conformance-matrix runs after stack-pack, when the stack filter is true and never on push", () => {
  const yaml = readCi();
  const job = jobBlock(yaml, "plugin-conformance-matrix");
  assert.match(job, /^ {4}needs: \[changes, stack-pack\]$/m);
  assert.match(
    job,
    /^ {4}if: needs\.changes\.outputs\.stack == 'true' && github\.event_name != 'push'$/m,
  );
  assert.match(job, /^ {4}name: Plugin conformance \(\$\{\{ matrix\.repository \}\}\)$/m);
  assert.equal(
    yaml.indexOf("\n  plugin-conformance-matrix:\n") > yaml.indexOf("\n  stack-pack:\n"),
    true,
  );
});

test("ci-status needs and reads plugin-conformance-matrix", () => {
  const yaml = readCi();
  const report = evaluateCiStatus(yaml);
  assert.equal(report.jobs.includes("plugin-conformance-matrix"), true);
  const unlisted = report.jobs.filter((job) => job !== "ci-status" && !report.needs.includes(job));
  assert.deepEqual(unlisted, []);
  assert.deepEqual(report.unread, []);
  assert.match(jobBlock(yaml, "ci-status"), /needs\['plugin-conformance-matrix'\]\.result/);
});

test("the plugin-conformance matrix lists the stack run satellites that are plugins or kits, nothing else", () => {
  const stackAll = readFileSync(join(root, ".github/workflows/stack-all.yml"), "utf8");
  const published = [
    ...stackAll.matchAll(/--publish https:\/\/github\.com\/gwenjs\/([\w-]+)$/gm),
  ].map((m) => m[1] ?? "");
  assert.notEqual(published.length, 0);
  const plugins = published.filter((name) => name !== "cli");
  const listed = matrixRepositories(jobBlock(readCi(), "plugin-conformance-matrix"));
  assert.deepEqual([...listed].sort(), [...plugins].sort());
  assert.equal(new Set(listed).size, listed.length);
});

const SCRIPT_PATTERNS = [
  "packages/*/src/**",
  "packages/*/package.json",
  "packages/*/tsconfig.test.json",
  "verdaccio.yaml",
  "examples/**",
];

const BENCH_PATTERNS = {
  bench_core: ["packages/core/src/**", "packages/kit/src/**", "packages/core/bench/**"],
  bench_physics2d: [
    "packages/physics2d/src/**",
    "packages/physics-core/src/**",
    "packages/kit/src/**",
    "packages/physics2d/bench/**",
    "packages/physics2d/package.json",
    "packages/physics2d/vitest.config.ts",
  ],
  bench_physics3d: [
    "packages/physics3d/src/**",
    "packages/physics-core/src/**",
    "packages/kit/src/**",
    "packages/physics3d/bench/**",
  ],
};

const CAPACITY_PATTERNS = [
  "packages/schema/src/**",
  "packages/math/src/**",
  "packages/kit/src/**",
  "packages/core/src/**",
];

const STORAGE_PATTERNS = [
  "crates/gwen-core/**",
  "Cargo.toml",
  "Cargo.lock",
  "packages/core/src/**",
  "packages/core/bench/storage-models*",
  "packages/core/bench/storage-models/**",
  "scripts/storage-bench-report.mjs",
];

const SELECTED_OUTPUTS = [
  "scripts",
  "bench",
  "bench_core",
  "bench_physics2d",
  "bench_physics3d",
  "capacity",
  "storage",
];

// Core perf gates and ECS benchmarks — core both read bench_core.
const BENCH_STEP_OUTPUTS = [
  ["Core perf gates", "bench_core"],
  ["ECS benchmarks — core", "bench_core"],
  ["Physics2D benchmarks", "bench_physics2d"],
  ["Physics3D timing gates", "bench_physics3d"],
];

/** @param {string} yaml @param {string} name */
function modePublishes(yaml, name) {
  assert.match(
    jobBlock(yaml, "changes"),
    new RegExp(`^ {6}${name}: \\$\\{\\{ steps\\.mode\\.outputs\\.${name} \\}\\}$`, "m"),
    name,
  );
}

/** @param {readonly string[]} files @returns {Record<string, string>} */
function pullEnv(files) {
  const flag = (name) => (matches(name, files) ? "true" : "false");
  return {
    EVENT: "pull_request",
    CODE: flag("code"),
    RUST: flag("rust"),
    ROOT: flag("root"),
    STACK: flag("stack"),
    ALLOC: flag("alloc"),
    SCRIPTS: flag("scripts"),
    BENCH_CORE: flag("bench_core"),
    BENCH_PHYSICS2D: flag("bench_physics2d"),
    BENCH_PHYSICS3D: flag("bench_physics3d"),
    CAPACITY: flag("capacity"),
    STORAGE: flag("storage"),
    MIRI_FULL: "",
  };
}

/** @param {string} job @returns {string} */
function jobIf(job) {
  return job.split("\n").find((line) => /^ {4}if:/.test(line)) ?? "";
}

test("Resolve mode selects the script tests for a TypeScript-only change and not for a docs-only one", () => {
  const yaml = readCi();
  const changes = jobBlock(yaml, "changes");
  const owner = filterOwner(changes, "scripts");
  assert.equal(owner.quantifier, "some");
  assert.deepEqual(owner.filters.scripts, SCRIPT_PATTERNS);
  assert.ok(
    resolveModeEnv(yaml).includes(`          SCRIPTS: \${{ steps.${owner.id}.outputs.scripts }}`),
  );
  modePublishes(yaml, "scripts");
  if (picomatch) {
    const script = resolveModeScript(yaml);
    const core = runResolveMode(script, pullEnv(["packages/core/src/x.ts"]));
    assert.equal(core.scripts, "true");
    const docs = runResolveMode(script, pullEnv(["docs/index.md"]));
    assert.equal(docs.scripts, "false");
    for (const file of [
      "packages/core/tsconfig.test.json",
      "packages/renderer-core/tsconfig.test.json",
      "packages/camera-core/tsconfig.test.json",
    ]) {
      const out = runResolveMode(script, pullEnv([file]));
      assert.equal(out.scripts, "true", file);
    }
  }
});

test("Script tests runs the no-raw-throw scan for a change in a package source", () => {
  const yaml = readCi();
  const job = jobBlock(yaml, "script-tests");
  assert.equal(jobIf(job), "    if: needs.changes.outputs.scripts == 'true'");
  const steps = job.split(/\n(?= {6}- )/).slice(1);
  const scan = steps.filter((step) => {
    const run = step.split("\n").find((line) => /^ {8}run:/.test(line)) ?? "";
    return run.includes("--filter @gwenjs/schema") && run.includes("tests/no-raw-throw.test.ts");
  });
  assert.equal(scan.length, 1, "one step runs the no-raw-throw scan");
  assert.ok(
    !scan[0].split("\n").some((line) => /^ {8}if:/.test(line)),
    "the scan step has no if of its own",
  );
  assert.ok(existsSync(join(root, "packages/schema/tests/no-raw-throw.test.ts")));
  if (picomatch) {
    const script = resolveModeScript(yaml);
    const vite = runResolveMode(script, pullEnv(["packages/vite/src/transforms/package-build.ts"]));
    assert.equal(vite.scripts, "true");
    const schema = runResolveMode(script, pullEnv(["packages/schema/src/x.ts"]));
    assert.equal(schema.scripts, "true");
    assert.equal(runResolveMode(script, pullEnv(["docs/index.md"])).scripts, "false");
    assert.equal(runResolveMode(script, pullEnv(["packages/x/tests/a.test.ts"])).scripts, "false");
    assert.equal(runResolveMode(script, pullEnv([])).scripts, "false");
  }
});

test("Script tests runs the no-plugin-names scan", () => {
  const job = jobBlock(readCi(), "script-tests");
  const steps = job.split(/\n(?= {6}- )/).slice(1);
  const scan = steps.filter((step) =>
    step.split("\n").some((line) => /^ {8}run: node scripts\/no-plugin-names\.mjs$/.test(line)),
  );
  assert.equal(scan.length, 1, "one step runs the no-plugin-names scan");
  assert.ok(
    !scan[0].split("\n").some((line) => /^ {8}if:/.test(line)),
    "the scan step has no if of its own",
  );
  assert.ok(existsSync(join(root, "scripts/no-plugin-names.mjs")));
});

test("Resolve mode selects only the benchmark steps whose input changed", () => {
  const yaml = readCi();
  const changes = jobBlock(yaml, "changes");
  for (const [name, patterns] of Object.entries(BENCH_PATTERNS)) {
    const owner = filterOwner(changes, name);
    assert.equal(owner.quantifier, "some");
    assert.deepEqual(owner.filters[name], patterns);
    assert.ok(
      resolveModeEnv(yaml).includes(
        `          ${name.toUpperCase()}: \${{ steps.${owner.id}.outputs.${name} }}`,
      ),
      name,
    );
    modePublishes(yaml, name);
  }
  modePublishes(yaml, "bench");
  if (picomatch) {
    const script = resolveModeScript(yaml);
    const core = runResolveMode(script, pullEnv(["packages/core/src/x.ts"]));
    assert.equal(core.bench_core, "true");
    assert.equal(core.bench, "true");
    assert.equal(core.bench_physics2d, "false");
    assert.equal(core.bench_physics3d, "false");
    const physics3d = runResolveMode(script, pullEnv(["packages/physics3d/bench/x.ts"]));
    assert.equal(physics3d.bench_physics3d, "true");
    assert.equal(physics3d.bench, "true");
    assert.equal(physics3d.bench_core, "false");
    assert.equal(physics3d.bench_physics2d, "false");
    const rust = runResolveMode(script, pullEnv(["crates/gwen-core/src/lib.rs"]));
    assert.equal(rust.bench_core, "true");
    assert.equal(rust.bench_physics2d, "true");
    assert.equal(rust.bench_physics3d, "true");
    assert.equal(rust.bench, "true");
  }
});

test("the bench_physics2d filter selects the physics2d manifest and vitest config", () => {
  const yaml = readCi();
  const owner = filterOwner(jobBlock(yaml, "changes"), "bench_physics2d");
  const files = ["packages/physics2d/package.json", "packages/physics2d/vitest.config.ts"];
  for (const file of files) assert.ok(owner.filters.bench_physics2d.includes(file), file);
  if (picomatch) {
    const script = resolveModeScript(yaml);
    for (const file of files) {
      const out = runResolveMode(script, pullEnv([file]));
      assert.equal(out.bench_physics2d, "true", file);
      assert.equal(out.bench, "true", file);
    }
  }
});

test("Resolve mode sets the selected outputs on a push and clears them on a schedule", () => {
  const yaml = readCi();
  for (const name of SELECTED_OUTPUTS) modePublishes(yaml, name);
  const script = resolveModeScript(yaml);
  const quiet = {
    CODE: "false",
    RUST: "false",
    ROOT: "false",
    STACK: "false",
    ALLOC: "false",
    SCRIPTS: "false",
    BENCH_CORE: "false",
    BENCH_PHYSICS2D: "false",
    BENCH_PHYSICS3D: "false",
    CAPACITY: "false",
    STORAGE: "false",
    MIRI_FULL: "",
  };
  const push = runResolveMode(script, { ...quiet, EVENT: "push" });
  for (const name of SELECTED_OUTPUTS) assert.equal(push[name], "true", name);
  const schedule = runResolveMode(script, {
    ...quiet,
    EVENT: "schedule",
    RUST: "true",
    ROOT: "true",
    SCRIPTS: "true",
    BENCH_CORE: "true",
    BENCH_PHYSICS2D: "true",
    BENCH_PHYSICS3D: "true",
    CAPACITY: "true",
    STORAGE: "true",
  });
  for (const name of SELECTED_OUTPUTS) assert.equal(schedule[name], "false", name);
});

test("the Benchmarks job and each bench step read their bench output", () => {
  const job = jobBlock(readCi(), "bench");
  assert.equal(jobIf(job), "    if: needs.changes.outputs.bench == 'true'");
  const steps = jobSteps(job);
  for (const [name, output] of BENCH_STEP_OUTPUTS) {
    const step = steps.find((item) => item.includes(`name: ${name}`));
    assert.ok(step, name);
    assert.equal(stepIf(step), `needs.changes.outputs.${output} == 'true'`, name);
  }
});

test("WASM capacity runs when core TypeScript changes", () => {
  const yaml = readCi();
  assert.equal(
    jobIf(jobBlock(yaml, "wasm-capacity")),
    "    if: needs.changes.outputs.capacity == 'true'",
  );
  const changes = jobBlock(yaml, "changes");
  const owner = filterOwner(changes, "capacity");
  assert.equal(owner.quantifier, "some");
  assert.deepEqual(owner.filters.capacity, CAPACITY_PATTERNS);
  assert.ok(
    resolveModeEnv(yaml).includes(`          CAPACITY: \${{ steps.${owner.id}.outputs.capacity }}`),
  );
  modePublishes(yaml, "capacity");
  if (picomatch) {
    const script = resolveModeScript(yaml);
    assert.equal(runResolveMode(script, pullEnv(["packages/core/src/x.ts"])).capacity, "true");
    assert.equal(runResolveMode(script, pullEnv(["crates/gwen-core/src/lib.rs"])).capacity, "true");
    assert.equal(
      runResolveMode(script, pullEnv(["packages/physics2d/src/x.ts"])).capacity,
      "false",
    );
    assert.equal(runResolveMode(script, pullEnv(["docs/index.md"])).capacity, "false");
  }
});

test("Storage bench runs when its bench inputs change", () => {
  const yaml = readCi();
  assert.equal(
    jobIf(jobBlock(yaml, "storage-bench")),
    "    if: needs.changes.outputs.storage == 'true'",
  );
  const changes = jobBlock(yaml, "changes");
  const owner = filterOwner(changes, "storage");
  assert.equal(owner.quantifier, "some");
  assert.deepEqual(owner.filters.storage, STORAGE_PATTERNS);
  assert.ok(STORAGE_PATTERNS.includes("packages/core/src/**"));
  assert.ok(
    resolveModeEnv(yaml).includes(`          STORAGE: \${{ steps.${owner.id}.outputs.storage }}`),
  );
  modePublishes(yaml, "storage");
  if (picomatch) {
    const script = resolveModeScript(yaml);
    const selected = [
      "packages/core/src/x.ts",
      "packages/core/bench/storage-models/models.ts",
      "packages/core/bench/storage-models.bench.ts",
      "scripts/storage-bench-report.mjs",
      "crates/gwen-core/src/lib.rs",
      "Cargo.toml",
    ];
    for (const file of selected) {
      assert.equal(runResolveMode(script, pullEnv([file])).storage, "true", file);
    }
    assert.equal(
      runResolveMode(script, pullEnv(["crates/gwen-wasm-utils/src/lib.rs"])).storage,
      "false",
    );
    assert.equal(runResolveMode(script, pullEnv(["docs/index.md"])).storage, "false");
    assert.equal(runResolveMode(script, pullEnv(["packages/physics3d/src/x.ts"])).storage, "false");
  }
});

test("plugin-conformance.yml checks out the repository and the ref its caller names", () => {
  const yaml = readConformanceWorkflow();
  const inputs = childLines(childLines(yaml, "  workflow_call:"), "    inputs:");
  for (const name of ["repository", "ref"]) {
    const input = childLines(inputs, `      ${name}:`).split("\n");
    assert.equal(input.includes("        type: string"), true, name);
    assert.equal(input.includes('        default: ""'), true, name);
  }
  const steps = jobSteps(jobBlock(yaml, "conformance"));
  const caller = steps.filter(
    (step) => step.includes("actions/checkout@") && !step.includes("path: .gwen-stack"),
  );
  assert.equal(caller.length, 1);
  assert.match(
    caller[0] ?? "",
    /^ {10}repository: \$\{\{ inputs\.repository \|\| github\.repository \}\}$/m,
  );
  assert.match(caller[0] ?? "", /^ {10}ref: \$\{\{ inputs\.ref \}\}$/m);
  const scripts = steps.filter((step) => step.includes("path: .gwen-stack"));
  assert.equal(scripts.length, 1);
  assert.match(scripts[0] ?? "", /^ {10}repository: gwenjs\/gwen$/m);
});

// Every line of a move fixture has this width, so a git similarity score is a
// line ratio: 90 shared lines and 10 changed lines are R090.
const MOVE_WIDTH = 64;

/**
 * @param {string} text
 */
function moveLine(text) {
  assert.ok(text.length <= MOVE_WIDTH, `${text.length}: ${text}`);
  return text + " ".repeat(MOVE_WIDTH - text.length);
}

/**
 * @param {number} count
 * @param {string} tag
 * @returns {string[]}
 */
function commentLines(count, tag) {
  /** @type {string[]} */
  const lines = [];
  for (let i = 0; i < count; i += 1) lines.push(`// ${tag}${String(i).padStart(4, "0")} pad`);
  return lines;
}

/**
 * @param {string[]} lines
 */
function moveSource(lines) {
  return `${lines.map(moveLine).join("\n")}\n`;
}

/**
 * @param {string} text
 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Move each pair, assert `git diff --name-status -M` shows `score`, then run
 * verify-red.sh. `score` is the token git prints (R090, R100).
 *
 * @param {Array<{ from: string, to: string, base: string, head: string, score: string }>} moves
 * @param {(dir: string) => void} [seed]
 */
function runVerifyRedMoves(moves, seed) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-verify-red-move-"));
  try {
    git(dir, ["init", "-b", "base"]);
    git(dir, ["config", "core.autocrlf", "false"]);
    writeFileSync(join(dir, "README.md"), "base\n");
    if (seed) seed(dir);
    for (const move of moves) {
      const dest = join(dir, move.from);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, move.base);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base"]);
    git(dir, ["checkout", "-b", "change"]);
    for (const move of moves) {
      rmSync(join(dir, move.from));
      const dest = join(dir, move.to);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, move.head);
    }
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "move"]);
    const scored = spawnSync("git", ["diff", "--name-status", "-M", "base...HEAD"], {
      cwd: dir,
      encoding: "utf8",
      env: withoutGitHookEnv(process.env),
    });
    assert.equal(scored.status, 0, scored.stderr);
    for (const move of moves) {
      assert.match(
        scored.stdout,
        new RegExp(`^${move.score}\\t${escapeRegExp(move.from)}\\t${escapeRegExp(move.to)}$`, "m"),
        scored.stdout,
      );
    }
    const env = {
      ...process.env,
      HYGIENE_BASE: "base",
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
      PR_NUMBER: "",
      PR_REPO: "",
    };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST") || key === "NODE_CHANNEL_FD") delete env[key];
    }
    const result = spawnSync("bash", [join(root, "scripts/verify-red.sh")], {
      cwd: dir,
      encoding: "utf8",
      env: withoutGitHookEnv(env),
      maxBuffer: 16 * 1024 * 1024,
    });
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const keptMove = [
  "import test from 'node:test';",
  "test('kept name', () => {});",
  ...commentLines(8, "S"),
];
const plainMove = moveSource(keptMove);

test("verify-red follows a test file moved to another package", () => {
  const { status, output } = runVerifyRedMoves([
    {
      from: "packages/alpha/kept.test.mjs",
      to: "packages/beta/kept.test.mjs",
      base: plainMove,
      head: plainMove,
      score: "R100",
    },
  ]);
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: KEEP-ONLY packages\/beta\/kept\.test\.mjs/);
  assert.doesNotMatch(output, /(?:ℹ|#) pass /);
});

test("verify-red follows a test file moved inside one package", () => {
  const { status, output } = runVerifyRedMoves([
    {
      from: "packages/alpha/kept.test.mjs",
      to: "packages/alpha/moved.test.mjs",
      base: plainMove,
      head: plainMove,
      score: "R100",
    },
  ]);
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: KEEP-ONLY packages\/alpha\/moved\.test\.mjs/);
  assert.doesNotMatch(output, /(?:ℹ|#) pass /);
});

/**
 * 100 equal lines on the base, plus one new test line on the head: R099.
 *
 * @param {string} added
 */
function movedWithNewName(added) {
  const shared = [
    "import test from 'node:test';",
    "test('kept name', () => {});",
    ...commentLines(88, "S"),
    ...commentLines(10, "X"),
  ];
  return {
    base: moveSource(shared),
    head: moveSource([shared[0] ?? "", shared[1] ?? "", added, ...shared.slice(2)]),
  };
}

test("verify-red checks only the new name of a moved test file", () => {
  const file = movedWithNewName("test('new name', () => {});");
  const { status, output } = runVerifyRedMoves([
    {
      from: "packages/alpha/kept.test.mjs",
      to: "packages/beta/kept.test.mjs",
      base: file.base,
      head: file.head,
      score: "R099",
    },
  ]);
  assert.equal(status, 1, output);
  assert.match(output, /verify-red: NOT RED packages\/beta\/kept\.test\.mjs :: new name/);
  assert.doesNotMatch(output, /verify-red: NOT RED packages\/beta\/kept\.test\.mjs :: kept name/);
});

test("verify-red counts red a new name of a moved file that fails on the base", () => {
  const file = movedWithNewName("test('new name', () => { throw 0; });");
  const { status, output } = runVerifyRedMoves([
    {
      from: "packages/alpha/kept.test.mjs",
      to: "packages/beta/kept.test.mjs",
      base: file.base,
      head: file.head,
      score: "R099",
    },
  ]);
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: RED packages\/beta\/kept\.test\.mjs/);
  assert.doesNotMatch(output, /verify-red: NOT RED /);
});

const twoKept = [
  "import test from 'node:test';",
  "test('kept one', () => {});",
  "test('kept two', () => {});",
];

/**
 * @param {number} same
 * @param {number} changed
 * @param {string} fromTag
 * @param {string} toTag
 */
function scoredSameNames(same, changed, fromTag, toTag) {
  const shared = [...twoKept, ...commentLines(same - twoKept.length, "S")];
  return {
    base: moveSource([...shared, ...commentLines(changed, fromTag)]),
    head: moveSource([...shared, ...commentLines(changed, toTag)]),
  };
}

test("verify-red matches a move at R090 and treats R089 as new", () => {
  const at90 = scoredSameNames(90, 10, "A", "B");
  const kept = runVerifyRedMoves([
    {
      from: "packages/alpha/kept.test.mjs",
      to: "packages/beta/kept.test.mjs",
      base: at90.base,
      head: at90.head,
      score: "R090",
    },
  ]);
  assert.equal(kept.status, 0, kept.output);
  assert.match(kept.output, /verify-red: KEEP-ONLY packages\/beta\/kept\.test\.mjs/);
  assert.doesNotMatch(kept.output, /verify-red: NOT RED /);
  const at89 = scoredSameNames(89, 11, "A", "B");
  const fresh = runVerifyRedMoves([
    {
      from: "packages/alpha/kept.test.mjs",
      to: "packages/beta/kept.test.mjs",
      base: at89.base,
      head: at89.head,
      score: "R089",
    },
  ]);
  assert.equal(fresh.status, 1, fresh.output);
  assert.match(fresh.output, /verify-red: NOT RED packages\/beta\/kept\.test\.mjs :: kept one/);
  assert.match(fresh.output, /verify-red: NOT RED packages\/beta\/kept\.test\.mjs :: kept two/);
});

test("verify-red runs a moved file that adds a passing test through an aliased runner", () => {
  const baseLines = [
    "import test from 'node:test';",
    "test('kept', () => {});",
    ...commentLines(96, "S"),
  ];
  const { status, output } = runVerifyRedMoves([
    {
      from: "packages/alpha/x.test.mjs",
      to: "packages/beta/x.test.mjs",
      base: moveSource(baseLines),
      head: moveSource([...baseLines, "const t = test; t('sneaky passes', () => {});"]),
      score: "R098",
    },
  ]);
  assert.equal(status, 1, output);
  assert.match(
    output,
    /verify-red: NOT RED packages\/beta\/x\.test\.mjs :: sneaky passes \(runner name not in source\)/,
  );
  // The old name stays on the previous path. A script that treats the move as a
  // new file marks that name not red too.
  assert.doesNotMatch(output, /verify-red: NOT RED packages\/beta\/x\.test\.mjs :: kept$/m);
});

test("verify-red does not accept a rewritten test file as a move", () => {
  const rewriteShared = commentLines(58, "R");
  const rewriteBase = moveSource([
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    ...rewriteShared,
    "test('kept one', () => { assert.equal(1, 1); });",
    "test('kept two', () => { assert.equal(2, 2); });",
    ...commentLines(38, "A"),
  ]);
  const rewriteHead = moveSource([
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    ...rewriteShared,
    "test('kept one', () => { assert.equal(3, 3); });",
    "test('kept two', () => { assert.equal(4, 4); });",
    ...commentLines(38, "B"),
  ]);
  const control = scoredSameNames(90, 10, "C", "D");
  const { status, output } = runVerifyRedMoves([
    {
      from: "packages/old/body.test.mjs",
      to: "packages/new/body.test.mjs",
      base: rewriteBase,
      head: rewriteHead,
      score: "R060",
    },
    {
      from: "packages/old/control.test.mjs",
      to: "packages/new/control.test.mjs",
      base: control.base,
      head: control.head,
      score: "R090",
    },
  ]);
  assert.match(output, /verify-red: NOT RED packages\/new\/body\.test\.mjs :: kept one/);
  assert.match(output, /verify-red: NOT RED packages\/new\/body\.test\.mjs :: kept two/);
  assert.match(output, /verify-red: KEEP-ONLY packages\/new\/control\.test\.mjs/);
  assert.equal(status, 1, output);
});

/**
 * @param {string} dir
 */
function writeMoveWorkspace(dir) {
  writeFileSync(
    join(dir, "Cargo.toml"),
    ["[workspace]", 'members = ["crates/demo", "crates/other"]', 'resolver = "2"', ""].join("\n"),
  );
  for (const [crate, name] of [
    ["demo", "verify-red-demo"],
    ["other", "verify-red-other"],
  ]) {
    mkdirSync(join(dir, "crates", crate, "src"), { recursive: true });
    writeFileSync(
      join(dir, "crates", crate, "Cargo.toml"),
      ["[package]", `name = "${name}"`, 'version = "0.1.0"', 'edition = "2021"', ""].join("\n"),
    );
    writeFileSync(join(dir, "crates", crate, "src", "lib.rs"), "pub fn one() -> i32 {\n    1\n}\n");
  }
}

test("verify-red follows a Cargo integration test moved between crates", () => {
  const source = [
    "#[test]",
    "fn moved_one() {",
    "    assert_eq!(1, 1);",
    "}",
    ...commentLines(8, "S"),
    "",
  ].join("\n");
  const { status, output } = runVerifyRedMoves(
    [
      {
        from: "crates/demo/tests/moved.rs",
        to: "crates/other/tests/moved.rs",
        base: source,
        head: source,
        score: "R100",
      },
    ],
    writeMoveWorkspace,
  );
  assert.equal(status, 0, output);
  assert.match(output, /verify-red: KEEP-ONLY crates\/other\/tests\/moved\.rs/);
  assert.doesNotMatch(output, /running \d+ test/);
});

test("verify-red documents in the header that a moved test file follows its previous path", () => {
  const script = readFileSync(join(root, "scripts/verify-red.sh"), "utf8");
  const header = script.split("\nset -u")[0] ?? "";
  assert.match(header, /90 %/);
  assert.match(header, /previous path/);
  assert.match(header, /KEEP-ONLY/);
});

test("CLAUDE.md documents that the red check follows a moved test file", () => {
  const doc = readFileSync(join(root, "CLAUDE.md"), "utf8");
  assert.match(doc, /90 %/);
  assert.match(doc, /previous path/);
  assert.match(doc, /KEEP-ONLY/);
});

test("pull_request trigger types hold edited", () => {
  const on = onBlock(readCi());
  assert.match(on, /pull_request:\n {4}types: \[[^\]]*edited[^\]]*\]/);
});

test("PR contract step runs after a failed hygiene step", () => {
  const job = jobBlock(readCi(), "agent-hygiene");
  const step = jobSteps(job).find((item) => item.includes("name: PR contract")) ?? "";
  const condition = stepIf(step);
  assert.match(condition, /always\(\)/);
  assert.match(condition, /github\.event_name == 'pull_request'/);
});

test("Resolve mode on an edited pull request selects the same jobs as synchronize", () => {
  const yaml = readCi();
  assert.match(onBlock(yaml), /pull_request:\n {4}types: \[[^\]]*edited[^\]]*\]/);
  const script = resolveModeScript(yaml);
  const touch = {
    EVENT: "pull_request",
    CODE: "true",
    RUST: "true",
    ROOT: "false",
    STACK: "false",
    ALLOC: "false",
    SCRIPTS: "false",
    BENCH_CORE: "false",
    BENCH_PHYSICS2D: "false",
    BENCH_PHYSICS3D: "false",
    CAPACITY: "false",
    STORAGE: "false",
    MIRI_FULL: "",
  };
  const sync = runResolveMode(script, { ...touch, ACTION: "synchronize" });
  const edited = runResolveMode(script, { ...touch, ACTION: "edited" });
  assert.deepEqual(edited, sync);
  assert.equal(sync.code, "true");
});

test("pull_request trigger holds labeled and unlabeled and the guard step has the four env names", () => {
  const yaml = readCi();
  const pull = onBlock(yaml);
  assert.match(pull, /types: \[(?:[^\]]*, )?labeled(?:,|\])/);
  assert.match(pull, /types: \[(?:[^\]]*, )?unlabeled(?:,|\])/);
  const job = jobBlock(yaml, "agent-hygiene");
  const guard = jobSteps(job).find((item) => item.includes("name: Architecture guard")) ?? "";
  const contract = jobSteps(job).find((item) => item.includes("name: PR contract")) ?? "";
  assert.equal(stepIf(guard), stepIf(contract));
  assert.match(stepIf(guard), /always\(\)/);
  const guardEnv = stepEnv(yaml, "agent-hygiene", "Architecture guard");
  const contractEnv = stepEnv(yaml, "agent-hygiene", "PR contract");
  for (const name of ["GH_TOKEN", "PR_NUMBER", "PR_REPO", "HYGIENE_BASE"]) {
    assert.equal(guardEnv[name], contractEnv[name], name);
  }
});

test("Resolve mode on a labeled or unlabeled pull request selects the same jobs as synchronize", () => {
  const yaml = readCi();
  assert.match(onBlock(yaml), /types: \[(?:[^\]]*, )?labeled(?:,|\])/);
  assert.match(onBlock(yaml), /types: \[(?:[^\]]*, )?unlabeled(?:,|\])/);
  const mode = resolveModeScript(yaml);
  const touch = { EVENT: "pull_request", CODE: "true", RUST: "true", MIRI_FULL: "" };
  for (const key of ["ROOT", "STACK", "ALLOC", "SCRIPTS", "BENCH_CORE"]) touch[key] = "false";
  touch.BENCH_PHYSICS2D = touch.BENCH_PHYSICS3D = touch.CAPACITY = touch.STORAGE = "false";
  const sync = runResolveMode(mode, { ...touch, ACTION: "synchronize" });
  assert.deepEqual(runResolveMode(mode, { ...touch, ACTION: "labeled" }), sync);
  assert.deepEqual(runResolveMode(mode, { ...touch, ACTION: "unlabeled" }), sync);
});

test("CLAUDE.md says only the maintainer applies the architecture labels", () => {
  const doc = readFileSync(join(root, "CLAUDE.md"), "utf8");
  const sentence = [
    "The maintainer alone applies `arch-exception` and `arch-",
    "map-approved`.",
  ].join("");
  assert.equal(doc.includes(sentence), true);
});

test("wasm-repro is selected with the rust WASM build and needs rust", () => {
  const job = jobBlock(readCi(), "wasm-repro");
  assert.notEqual(job, "", "wasm-repro job is missing");
  assert.match(job, /^ {4}name: WASM reproducible build$/m);
  assert.match(job, /^ {4}needs: \[changes, rust\]$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.rust == 'true'$/m);
});

test("wasm-repro rebuilds in a second path without a target cache", () => {
  const job = jobBlock(readCi(), "wasm-repro");
  assert.notEqual(job, "", "wasm-repro job is missing");
  assert.match(job, /^ {10}path: repro$/m);
  assert.doesNotMatch(job, /actions\/cache/);
  assert.doesNotMatch(job, /rust-cache/);
  assert.match(job, /^ {6}CI: "true"$/m);
  assert.match(job, /toolchain: "1\.99\.0"/);
  assert.match(job, /\["toolchain"\]\["wasmOpt"\]/);
  assert.match(job, /\["binaryen"\]\["linux-x86_64"\]\["sha256"\]/);
  assert.match(job, /actions\/setup-node@[0-9a-f]{40} # v6\n {8}with:\n {10}node-version: 22\n/);
  const build = job.match(/run: \.\/scripts\/build-wasm\.sh\n/);
  assert.ok(build, "build-wasm.sh step is missing");
  assert.match(job, /working-directory: repro\n {8}run: \.\/scripts\/build-wasm\.sh\n/);
});

test("wasm-repro compares every downloaded artifact tree", () => {
  const job = jobBlock(readCi(), "wasm-repro");
  assert.notEqual(job, "", "wasm-repro job is missing");
  for (const name of [
    "core-wasm",
    "physics3d-wasm-bvh",
    "physics3d-fracture-wasm",
    "physics3d-build-tools",
  ]) {
    assert.match(job, new RegExp(`^ {10}name: ${name}$`, "m"), `${name} is not downloaded`);
  }
  assert.equal(job.split("actions/download-artifact@").length - 1, 4);
  const compares = job.match(/node scripts\/wasm-repro\.mjs \S+ \S+/g) ?? [];
  assert.equal(compares.length, 4, `compare commands: ${compares.join(" | ")}`);
  for (const [name, tree] of [
    ["core-wasm", "packages/core/wasm"],
    ["physics3d-wasm-bvh", "packages/physics3d/wasm/bvh"],
    ["physics3d-fracture-wasm", "packages/physics3d-fracture/wasm"],
    ["physics3d-build-tools", "packages/physics3d/build-tools"],
  ]) {
    assert.ok(
      job.includes(`node scripts/wasm-repro.mjs artifacts/${name} repro/${tree}\n`),
      `${name} is not compared with repro/${tree}`,
    );
  }
});

test("wasm-repro is listed in ci-status needs and its result is read", () => {
  const status = jobBlock(readCi(), "ci-status");
  assert.match(status, /needs: \[[^\]]*\bwasm-repro\b[^\]]*\]/);
  assert.match(status, /needs\['wasm-repro'\]\.result/);
});

test("bundle-gate runs test:bundle after the four artifacts and build:ts", () => {
  const job = jobBlock(readCi(), "bundle-gate");
  assert.notEqual(job, "", "bundle-gate job is absent");
  assert.match(job, /^ {4}name: Bundle gate$/m);
  const buildAt = job.indexOf("run: pnpm build:ts");
  const gateAt = job.indexOf("run: pnpm --filter @gwenjs/vite test:bundle");
  assert.notEqual(buildAt, -1, "no pnpm build:ts step");
  assert.equal(gateAt > buildAt, true, "the bundle gate must run after the build");
  for (const [name, artifactPath] of [
    ["physics3d-build-tools", "packages/physics3d/build-tools/"],
    ["physics3d-wasm-bvh", "packages/physics3d/wasm/bvh/"],
    ["physics3d-fracture-wasm", "packages/physics3d-fracture/wasm/"],
    ["core-wasm", "packages/core/wasm/"],
  ]) {
    const found = new RegExp(
      `name: ${name}\\n\\s+path: ${artifactPath.replace(/\//g, "\\/")}`,
    ).exec(job);
    assert.ok(found, name);
    assert.equal(found.index < buildAt, true, name);
  }
  assert.doesNotMatch(job, /continue-on-error/);
});

test("bundle-gate needs changes and rust and runs on code", () => {
  const job = jobBlock(readCi(), "bundle-gate");
  assert.notEqual(job, "", "bundle-gate job is absent");
  assert.match(job, /^ {4}needs: \[changes, rust\]$/m);
  assert.match(job, /^ {4}if: needs\.changes\.outputs\.code == 'true'$/m);
});

test("ci-status needs and reads bundle-gate", () => {
  const report = evaluateCiStatus(readCi());
  assert.equal(report.jobs.includes("bundle-gate"), true);
  assert.equal(report.needs.includes("bundle-gate"), true);
  assert.deepEqual(report.unread, []);
  assert.match(jobBlock(readCi(), "ci-status"), /needs\['bundle-gate'\]\.result/);
});

test("bundle-gate writes the summary after the gate even on failure", () => {
  const job = jobBlock(readCi(), "bundle-gate");
  assert.notEqual(job, "", "bundle-gate job is absent");
  const gate = stepText(job, "Bundle gate");
  assert.match(gate, /run: pnpm --filter @gwenjs\/vite test:bundle/);
  const summaryAt = job.indexOf('node scripts/bundle-gate-summary.mjs >> "$GITHUB_STEP_SUMMARY"');
  assert.notEqual(summaryAt, -1, "no summary step");
  assert.equal(summaryAt > job.indexOf(gate) + gate.length - 1, true, "the summary comes after");
  const summary = stepText(job, "Bundle gate summary");
  assert.match(summary, /^ {8}if: always\(\)$/m);
  assert.doesNotMatch(summary, /--measured/);
});
