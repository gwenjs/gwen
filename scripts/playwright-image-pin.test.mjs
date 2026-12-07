import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkPlaywrightImage } from "./playwright-image-pin.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const PIN_PATHS = [
  "packages/core",
  "packages/vite",
  "examples/platformer-2d",
  ".github/selftest/stack-playground",
];

const JOBS = ["example-smoke", "browser-wasm", "vite-hmr-e2e"];

const DIGEST = "a".repeat(64);
const IMAGE = `mcr.microsoft.com/playwright:v1.63.0-noble@sha256:${DIGEST}`;

/**
 * @param {Record<string, string | undefined>} [overrides]
 * @returns {Record<string, string | undefined>}
 */
function pins(overrides = {}) {
  /** @type {Record<string, string | undefined>} */
  const values = {};
  for (const path of PIN_PATHS) values[path] = "1.63.0";
  return { ...values, ...overrides };
}

/**
 * @param {Record<string, string | null>} images
 * @returns {string}
 */
function workflow(images) {
  const jobs = Object.entries(images).map(([id, image]) => {
    const container = image == null ? "" : `    container:\n      image: ${image}\n`;
    return `  ${id}:\n${container}    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm test\n`;
  });
  return `jobs:\n${jobs.join("\n")}`;
}

function pinnedWorkflow() {
  /** @type {Record<string, string | null>} */
  const images = {};
  for (const id of JOBS) images[id] = IMAGE;
  return workflow(images);
}

/**
 * @param {string} path
 * @returns {string}
 */
function readPin(path) {
  const json = JSON.parse(readFileSync(join(root, path, "package.json"), "utf8"));
  return json.devDependencies["@playwright/test"];
}

test("playwright image version equals the pin of every package", () => {
  const workflowText = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  /** @type {Record<string, string | undefined>} */
  const realPins = {};
  for (const path of PIN_PATHS) realPins[path] = readPin(path);
  assert.deepEqual(checkPlaywrightImage(workflowText, realPins), []);
});

test("playwright image check names PIN_MISMATCH for one differing pin", () => {
  const result = checkPlaywrightImage(pinnedWorkflow(), pins({ "packages/vite": "1.62.0" }));
  assert.deepEqual(result, [
    {
      code: "PIN_MISMATCH",
      message: "packages/vite pin 1.62.0 does not equal the Playwright image 1.63.0",
    },
  ]);
});

test("playwright image check names PIN_MISSING for an undefined pin", () => {
  const result = checkPlaywrightImage(pinnedWorkflow(), pins({ "packages/core": undefined }));
  assert.deepEqual(result, [
    {
      code: "PIN_MISSING",
      message: "packages/core has no @playwright/test pin",
    },
  ]);
});

test("playwright image check names PIN_RANGE for a range pin", () => {
  const result = checkPlaywrightImage(
    pinnedWorkflow(),
    pins({ "examples/platformer-2d": "^1.63.0" }),
  );
  assert.deepEqual(result, [
    {
      code: "PIN_RANGE",
      message: "examples/platformer-2d pin ^1.63.0 is not an exact version",
    },
  ]);
});

test("playwright image check names IMAGE_MISSING for a job without image", () => {
  const yaml = workflow({
    lint: null,
    "example-smoke": null,
    "browser-wasm": IMAGE,
    "vite-hmr-e2e": IMAGE,
  });
  const result = checkPlaywrightImage(yaml, pins());
  assert.deepEqual(result, [
    {
      code: "IMAGE_MISSING",
      message: "example-smoke has no Playwright image",
    },
  ]);
});
