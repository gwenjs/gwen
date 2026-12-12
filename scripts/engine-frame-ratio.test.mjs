import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), "engine-frame-ratio.mjs");
const CRATES_DIFFER = "crates/ differs from the baseline: build the base WASM first\n";
const NO_WASM = "no packages/*/wasm in the working tree: build the WASM first\n";

/** @type {string[]} */
const temps = [];

afterEach(() => {
  while (temps.length > 0) {
    const dir = temps.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

/** @param {string} dir @param {string[]} args */
function git(dir, args) {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: cleanEnv() });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

/** The pre-push hook exports GIT_*: a fixture repo must not see them. */
function cleanEnv() {
  /** @type {Record<string, string | undefined>} */
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return env;
}

/** @param {string} dir @param {string} file @param {string} text */
function put(dir, file, text) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

/**
 * A git repo of two commits. The fake vitest prints a constant ENGINE_FRAME_MS
 * only when the WASM files exist in its own repo (its cwd is packages/core),
 * else exits 1. The WASM is git-ignored, as in the real repo.
 * @returns {{ dir: string, base: string, tmp: string }}
 */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "frame-ratio-repo-"));
  const tmp = mkdtempSync(join(tmpdir(), "frame-ratio-tmp-"));
  temps.push(dir, tmp);
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "t@example.com"]);
  git(dir, ["config", "user.name", "t"]);
  put(dir, ".gitignore", "node_modules/\npackages/*/wasm/\ncrates/*/pkg/\n");
  put(dir, "packages/core/bench/engine-frame.bench.ts", "// bench\n");
  put(dir, "crates/gwen-core/lib.rs", "// rust\n");
  put(dir, "README.md", "one\n");
  const vitest = join(dir, "packages/core/node_modules/.bin/vitest");
  put(
    dir,
    "packages/core/node_modules/.bin/vitest",
    '#!/bin/sh\n[ -f ../core/wasm/light/a.wasm ] && [ -f ../physics2d/wasm/b.wasm ] || { echo "no wasm" >&2; exit 1; }\necho "ENGINE_FRAME_MS 10"\n',
  );
  chmodSync(vitest, 0o755);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  const base = git(dir, ["rev-parse", "HEAD"]);
  put(dir, "README.md", "two\n");
  git(dir, ["commit", "-q", "-am", "head"]);
  return { dir, base, tmp };
}

/** @param {string} dir */
function buildWasm(dir) {
  put(dir, "packages/core/wasm/light/a.wasm", "wasm");
  put(dir, "packages/physics2d/wasm/b.wasm", "wasm");
}

/** @param {{ dir: string, base: string, tmp: string }} repo */
function run({ dir, base, tmp }) {
  return spawnSync(process.execPath, [scriptPath, base], {
    cwd: dir,
    encoding: "utf8",
    env: { ...cleanEnv(), TMPDIR: tmp },
  });
}

/** @param {{ dir: string, tmp: string }} repo @param {import("node:child_process").SpawnSyncReturns<string>} result */
function assertStopped({ dir, tmp }, result) {
  assert.equal(result.status, 1);
  assert.equal(result.stderr, CRATES_DIFFER);
  assert.equal(git(dir, ["worktree", "list", "--porcelain"]).split("\n\n").length, 1);
  assert.deepEqual(readdirSync(tmp), []);
}

test("the base worktree gets the WASM", () => {
  const repo = fixture();
  buildWasm(repo.dir);
  const result = run(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ratio 1$/m);
  assert.equal(git(repo.dir, ["worktree", "list", "--porcelain"]).split("\n\n").length, 1);
});

test("an ignored crates file does not stop the run", () => {
  const repo = fixture();
  buildWasm(repo.dir);
  put(repo.dir, "crates/x/pkg/a.wasm", "wasm");
  assert.ok(existsSync(join(repo.dir, "crates/x/pkg/a.wasm")));
  const result = run(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ratio 1$/m);
});

test("a committed crates change stops", () => {
  const repo = fixture();
  buildWasm(repo.dir);
  put(repo.dir, "crates/gwen-core/lib.rs", "// changed\n");
  git(repo.dir, ["commit", "-q", "-am", "rust"]);
  assertStopped(repo, run(repo));
});

test("an uncommitted crates edit stops", () => {
  const repo = fixture();
  buildWasm(repo.dir);
  put(repo.dir, "crates/gwen-core/lib.rs", "// edited\n");
  assertStopped(repo, run(repo));
});

test("an untracked crates file stops", () => {
  const repo = fixture();
  buildWasm(repo.dir);
  put(repo.dir, "crates/gwen-core/new.rs", "// new\n");
  assertStopped(repo, run(repo));
});

test("a working tree with no packages/*/wasm stops with a clear message", () => {
  const repo = fixture();
  const result = run(repo);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, NO_WASM);
  assert.deepEqual(readdirSync(repo.tmp), []);
});
