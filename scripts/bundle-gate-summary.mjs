#!/usr/bin/env node
/**
 * Markdown table of the JS gzip bytes of each engine variant against its budget.
 * Run: node scripts/bundle-gate-summary.mjs >> "$GITHUB_STEP_SUMMARY"
 * Test: node scripts/bundle-gate-summary.mjs --measured '{"light":1,"physics2d":2,"physics3d":3}'
 *
 * Without `--measured` it rebuilds the three variants as
 * `packages/vite/tests/bundle-size.test.ts` does (real `gwen()` from `packages/vite/dist`,
 * production, minify). That needs `pnpm build:ts` and the wasm artifacts. `vite` and `gwen()` load
 * only on that path, so the script tests (no build, no dist) never touch them.
 * A failure exits 1 with nothing on stdout.
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { allowedBudget } from "./check-wasm-size.mjs";
import { stableGzipBytes } from "./stable-gzip.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VARIANTS = ["light", "physics2d", "physics3d"];
const BUDGET_FILE = path.join(ROOT, "packages/vite/tests/fixtures/bundle-budget.json");

/**
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  process.stderr.write(`bundle-gate-summary: ${message}\n`);
  process.exit(1);
}

/**
 * @param {string} variant
 * @returns {string}
 */
function fixtureRoot(variant) {
  const base =
    variant === "light" ? "packages/vite/tests/fixtures" : "packages/integration/tests/fixtures";
  return path.join(ROOT, base, `app-${variant}`);
}

/**
 * @param {string} dir
 * @returns {string[]} Every `.js` file under `dir`.
 */
function jsFiles(dir) {
  /** @type {string[]} */
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...jsFiles(full));
    else if (entry.name.endsWith(".js")) files.push(full);
  }
  return files;
}

/**
 * The `vite` of `packages/vite` and its `gwen()` plugin, loaded on the rebuild path only. The
 * repository root has neither. NODE_ENV is `production` as in `vitest.bundle.config.ts`.
 *
 * @returns {Promise<{ build: (config: object) => Promise<unknown>, gwen: () => unknown }>}
 */
async function loadBuilder() {
  process.env.NODE_ENV = "production";
  const viteDir = path.join(ROOT, "packages/vite");
  const vitePath = createRequire(path.join(viteDir, "package.json")).resolve("vite");
  const [{ build }, { gwen }] = await Promise.all([
    import(pathToFileURL(vitePath).href),
    import(pathToFileURL(path.join(viteDir, "dist/index.js")).href),
  ]);
  return { build, gwen };
}

/**
 * @returns {Promise<Record<string, number>>} JS gzip bytes per variant.
 */
async function measureByRebuild() {
  const { build, gwen } = await loadBuilder();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gwen-bundle-gate-"));
  try {
    /** @type {Record<string, number>} */
    const measured = {};
    for (const variant of VARIANTS) {
      const wasm = path.join(ROOT, "packages/core/wasm", variant, "gwen_core_bg.wasm");
      if (!fs.existsSync(wasm)) fail(`run pnpm build:wasm first: ${wasm} is absent`);
      const out = path.join(tmp, variant);
      await build({
        root: fixtureRoot(variant),
        configFile: false,
        plugins: gwen({ root: fixtureRoot(variant) }),
        logLevel: "silent",
        mode: "production",
        build: { outDir: out, emptyOutDir: true, minify: true },
      });
      measured[variant] = jsFiles(out).reduce(
        (sum, file) => sum + stableGzipBytes(fs.readFileSync(file, "utf8")),
        0,
      );
    }
    return measured;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * @param {string} raw The `--measured` value.
 * @returns {Record<string, number>}
 */
function parseMeasured(raw) {
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fail("--measured is not valid JSON");
  }
  /** @type {Record<string, number>} */
  const measured = {};
  for (const variant of VARIANTS) {
    const value =
      typeof parsed === "object" && parsed !== null
        ? Object.entries(parsed).find(([key]) => key === variant)?.[1]
        : undefined;
    if (typeof value !== "number") return fail(`missing variant "${variant}" in --measured`);
    measured[variant] = value;
  }
  return measured;
}

/**
 * @param {Record<string, number>} measured
 * @returns {string}
 */
function renderTable(measured) {
  /** @type {Record<string, { jsGzipBytes: number }>} */
  const budgets = JSON.parse(fs.readFileSync(BUDGET_FILE, "utf8"));
  const rows = VARIANTS.map(
    (variant) =>
      `| ${variant} | ${measured[variant]} | ${allowedBudget(budgets[variant]?.jsGzipBytes ?? 0)} |`,
  );
  return ["| variant | JS gzip bytes | budget |", "| --- | ---: | ---: |", ...rows, ""].join("\n");
}

async function main() {
  const at = process.argv.indexOf("--measured");
  const raw = at === -1 ? undefined : process.argv[at + 1];
  if (at !== -1 && raw === undefined) fail("--measured is not valid JSON");
  const measured = raw === undefined ? await measureByRebuild() : parseMeasured(raw);
  process.stdout.write(renderTable(measured));
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
  main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
}
