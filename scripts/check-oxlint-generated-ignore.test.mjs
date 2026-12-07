import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ownOxlint = join(root, "node_modules", ".bin", "oxlint");

const scrubbedEnv = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);

/**
 * Returns the oxlint binary: this tree's own, else the one of the main checkout that owns this git
 * worktree, else the own path (so a local run with no install fails loudly).
 * `scripts/verify-red.sh:130-139` creates a `git worktree add --detach` copy of the base, and
 * `scripts/verify-red.sh:266` runs the file there without an install, so it has no `node_modules`.
 */
function findOxlint() {
  if (existsSync(ownOxlint)) return ownOxlint;
  try {
    const commonDir = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      {
        cwd: root,
        env: scrubbedEnv,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
    const mainOxlint = join(dirname(commonDir), "node_modules", ".bin", "oxlint");
    if (existsSync(mainOxlint)) return mainOxlint;
  } catch {
    // No git binary or not a git tree: fall through to the own path.
  }
  return ownOxlint;
}

const oxlint = findOxlint();

// The `agent-hygiene` job runs the scanner tests without `pnpm install` and has no main checkout
// with one (`.github/workflows/ci.yml` around line 1109), so the binary is absent there. Only that
// case skips; a missing install anywhere else fails loudly. The verify-red base worktree has no
// install either, but `findOxlint()` reaches the main checkout, so the tests run and fail red.
const live = {
  skip:
    !existsSync(oxlint) && process.env.GITHUB_ACTIONS === "true"
      ? "oxlint is not installed in this CI job"
      : false,
};

// `no-var` is an error in oxlint.json:5: a linted file with this source always reports.
const VIOLATION = "var generated = 1;\nexport { generated };\n";

/**
 * Copies the repo `oxlint.json` and the list it extends into a scratch directory that has no
 * `.git` and no `.gitignore`, so the config `ignorePatterns` (oxlint.json:28-35) is the only
 * ignore source. Writes `files`
 * (path -> source), lints `packages/` as `package.json:40` does, and returns the set of linted
 * files that carry a diagnostic.
 */
/** Copies `rel` and, one level at a time, every config it extends. */
function copyConfig(dir, rel) {
  const text = readFileSync(join(root, rel), "utf8");
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
  const extended = JSON.parse(text).extends;
  if (!Array.isArray(extended)) return;
  for (const entry of extended) {
    if (typeof entry === "string" && !entry.startsWith("/") && !entry.includes("://")) {
      copyConfig(dir, entry);
    }
  }
}

function lintedFiles(files) {
  const dir = mkdtempSync(join(tmpdir(), "gwen-oxlint-ignore-"));
  try {
    copyConfig(dir, "oxlint.json");
    for (const [rel, source] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), source);
    }
    let stdout = "";
    try {
      stdout = execFileSync(oxlint, ["--config", "oxlint.json", "--format", "json", "packages/"], {
        cwd: dir,
        env: scrubbedEnv,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      stdout = String(error.stdout);
    }
    let diagnostics = [];
    try {
      diagnostics = JSON.parse(stdout).diagnostics ?? [];
    } catch {
      diagnostics = [];
    }
    return new Set(diagnostics.map((d) => d.filename));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("oxlint.json ignores the generated build-tools directory of every package", live, () => {
  const reported = lintedFiles({
    "packages/alpha/src/control.js": VIOLATION,
    "packages/alpha/src/build-tools/source.js": VIOLATION,
    "packages/physics3d/build-tools/gwen_core.js": VIOLATION,
    "packages/other/build-tools/gwen_core.js": VIOLATION,
  });
  // Without these two, the deepEqual below would also pass when oxlint lints nothing at all, or
  // when the pattern is `**/build-tools/**` and hides a source directory of that name.
  assert.ok(reported.has("packages/alpha/src/control.js"), "oxlint lints the control file");
  assert.ok(
    reported.has("packages/alpha/src/build-tools/source.js"),
    "a source directory named build-tools is still linted",
  );
  assert.deepEqual(
    [...reported].filter((file) => file.includes("/build-tools/gwen_core")).sort(),
    [],
  );
});

test("oxlint.json ignores every packages/*/<dir>/ that .gitignore lists as generated", live, () => {
  // `.gitignore:42-43` list `packages/*/wasm/` and `packages/*/build-tools/`. `.gitignore:33` also
  // lists `packages/*/dist/`, and `dist` is skipped on purpose: measured with oxlint 1.58.0 in a
  // scratch directory with no `.git`, `dist/**` (oxlint.json:28) does not match
  // `packages/pkg/dist/*.js`, so oxlint reports it when the config is the only ignore source.
  // Out of scope here, see the LINT-GEN-IGNORE row of the plan.
  const gitignore = readFileSync(join(root, ".gitignore"), "utf8").split("\n");
  const generated = gitignore
    .map((line) => /^packages\/\*\/([\w-]+)\/$/.exec(line.trim())?.[1])
    .filter((name) => name !== undefined && name !== "dist");
  assert.ok(generated.length > 0, ".gitignore lists a generated packages/*/<dir>/");
  // The control file makes the expected set non-empty: it fails when oxlint lints nothing at all.
  const files = {
    "packages/pkg/src/control.js": VIOLATION,
    ...Object.fromEntries(
      generated.map((name) => [`packages/pkg/${name}/generated.js`, VIOLATION]),
    ),
  };
  assert.deepEqual([...lintedFiles(files)], ["packages/pkg/src/control.js"]);
});
