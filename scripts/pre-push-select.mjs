#!/usr/bin/env node
/**
 * Pre-push gate selector, called by .husky/pre-push. It always runs the four
 * gates (hygiene, format check, lint, typecheck), then only the tests the diff
 * can affect, following the pnpm package graph. CI stays the full judge: checks
 * that read files outside their package (docs-check) run there only.
 *
 * Output: `mode: full (<reason>)` or `mode: selective`, then `selected: <names>`
 * (selective only), then one `run: <command>` line per command.
 *
 * `git config gwen.prePushLight true` in a clone leaves out three things that CI runs on a pull
 * request that changes code: the package tests of the dependents, the bundle test and the
 * examples. The mode is then `mode: light (gwen.prePushLight)`. CI runs no test for a diff of
 * Markdown and docs only: such a push keeps the usual plan. The wasm suites always stay.
 *
 * Env: HYGIENE_BASE (default origin/v1-alpha) is the base ref,
 * PRE_PUSH_FULL=1 runs the full suite, PRE_PUSH_DRY_RUN=1 prints the plan only.
 */

import { spawnSync } from "node:child_process";
import { writeSync } from "node:fs";

// Sources the integration-wasm tests of @gwenjs/core import.
const WASM_CORE_SOURCES = [
  "@gwenjs/core",
  "@gwenjs/physics-core",
  "@gwenjs/physics2d",
  "@gwenjs/physics3d",
  "@gwenjs/camera-core",
  "@gwenjs/renderer-core",
];
// Scans every package source for a raw throw. Only the schema package runs it by itself.
const RAW_THROW = "pnpm --filter @gwenjs/schema exec vitest run tests/no-raw-throw.test.ts";
// The `code` filter of ci.yml, turned around: with no other file, CI runs no package test.
const NOT_CODE = /\.md$|^(docs|notes|internals-docs)\//;
// A change here runs the full suite.
const ROOT_FILES = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "vitest.config.ts",
  "vitest.aliases.ts",
  "oxlint.json",
  ".oxfmtrc.json",
];
// Read by scripts/*.test.mjs, and not covered by a package test.
const SCRIPTS_FILES = ["deny.toml", "wasm-size.json", "rust-toolchain.toml", "verdaccio.yaml"];

/** @param {string} line */
function out(line) {
  writeSync(1, `${line}\n`);
}

/**
 * @param {string[]} args
 * @returns {string | null} stdout, or null when git fails
 */
function git(args) {
  const result = spawnSync("git", args, { encoding: "utf8", maxBuffer: 1 << 26 });
  return result.status === 0 ? result.stdout : null;
}

/**
 * @param {string} filters
 * @returns {string[] | null} sorted project names, or null when pnpm fails
 */
function selectedNames(filters) {
  const result = spawnSync(`pnpm ${filters} list --depth -1 --json`, {
    shell: true,
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  if (result.status !== 0) return null;
  // A pnpm that exits 0 without JSON throws here: the push fails, it never under-selects.
  return JSON.parse(result.stdout)
    .map((project) => String(project.name))
    .sort();
}

/**
 * Reads the commits, not the working tree: CI sees only what is pushed.
 * @param {string} mb
 */
function lightPlan(mb) {
  if (git(["config", "--local", "--type=bool", "--get", "gwen.prePushLight"])?.trim() !== "true") {
    return false;
  }
  const pushed = git(["diff", "--name-only", "-z", "--no-renames", mb, "HEAD"]) ?? "";
  return pushed.split("\0").some((file) => file !== "" && !NOT_CODE.test(file));
}

/** @returns {{ mode: string, selected: string[] | null, runs: string[] }} */
function buildPlan() {
  const heap = process.env.NODE_OPTIONS ? "" : "NODE_OPTIONS=--max-old-space-size=8192 ";
  const gates = [
    "node scripts/check-diff-hygiene.mjs",
    "pnpm format:check",
    `${heap}pnpm lint`,
    "pnpm typecheck",
  ];
  /** @param {string} reason */
  const full = (reason) => ({
    mode: `full (${reason})`,
    selected: null,
    runs: [...gates, "pnpm test"],
  });

  if (process.env.PRE_PUSH_FULL === "1") return full("PRE_PUSH_FULL=1");
  const base = process.env.HYGIENE_BASE ?? "origin/v1-alpha";
  const mb = git(["merge-base", base, "HEAD"])?.trim();
  if (!mb) return full(`base ${base} unusable`);
  // -z prints paths verbatim: without it git quotes a non-ASCII path.
  const diff = git(["diff", "--name-only", "-z", "--no-renames", mb]);
  if (diff === null) return full(`git diff against ${base} failed`);
  const changed = diff.split("\0").filter(Boolean);

  const rootHit = changed.find(
    (file) =>
      ROOT_FILES.includes(file) || file.startsWith(".husky/") || /^tsconfig[^/]*\.json$/.test(file),
  );
  if (rootHit) return full(`${rootHit} changed`);

  const affected = selectedNames(`--filter '...[${mb}]' --filter '!{.}'`);
  const light = lightPlan(mb);
  const filters = `--filter '${light ? "" : "..."}[${mb}]' --filter '!{.}'`;
  const names = light ? selectedNames(filters) : affected;
  if (affected === null || names === null) return full("pnpm selection failed");

  const crates = changed.some((file) => file.startsWith("crates/"));
  const cargo = crates || changed.some((file) => file === "Cargo.toml" || file === "Cargo.lock");
  const examples = names.filter((name) => name.startsWith("example-"));
  // scripts/*.test.mjs also read Cargo.toml, Cargo.lock and crates/*/Cargo.toml.
  const scriptsSide =
    cargo ||
    changed.some(
      (file) =>
        file.startsWith("scripts/") || file.startsWith(".github/") || SCRIPTS_FILES.includes(file),
    );

  const runs = [...gates];
  if (cargo) runs.push("pnpm test:cargo");
  if (names.length > 0) {
    runs.push(`pnpm ${filters} --workspace-concurrency=1 --no-bail --if-present test`);
    // The schema scan reads every package source; schema's own tests already run it.
    if (
      changed.some((file) => /^packages\/[^/]+\/src\//.test(file)) &&
      !names.includes("@gwenjs/schema")
    ) {
      runs.push(RAW_THROW);
    }
  }
  if (crates || affected.some((name) => WASM_CORE_SOURCES.includes(name))) {
    runs.push("pnpm --filter @gwenjs/core test:wasm");
  }
  if (affected.includes("@gwenjs/physics2d")) {
    runs.push("pnpm --filter @gwenjs/physics2d test:wasm");
  }
  if (affected.includes("@gwenjs/physics3d")) {
    runs.push("pnpm --filter @gwenjs/physics3d test:wasm");
  }
  if (affected.includes("@gwenjs/integration")) {
    runs.push("pnpm --filter @gwenjs/integration test:wasm");
  }
  if (names.includes("@gwenjs/vite") || names.some((name) => name.startsWith("@gwenjs/fixture-"))) {
    runs.push("pnpm --filter @gwenjs/vite test:bundle");
  }
  if (examples.length > 0) {
    const only = examples.map((name) => `--filter ${name}`).join(" ");
    runs.push(`pnpm ${only} --workspace-concurrency=1 --if-present example:build`);
    runs.push(`pnpm ${only} --workspace-concurrency=1 --if-present example:test`);
  }
  if (scriptsSide) runs.push("pnpm test:scripts");
  return { mode: light ? "light (gwen.prePushLight)" : "selective", selected: names, runs };
}

const plan = buildPlan();
out(`mode: ${plan.mode}`);
if (plan.selected)
  out(`selected:${plan.selected.length > 0 ? ` ${plan.selected.join(", ")}` : ""}`);
for (const command of plan.runs) out(`run: ${command}`);
if (process.env.PRE_PUSH_DRY_RUN === "1") process.exit(0);

for (const command of plan.runs) {
  out(`pre-push: ${command}`);
  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
