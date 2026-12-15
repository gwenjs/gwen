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
 * A job calls the pull-image action with the image in `with:`. `null` means no image.
 * `{ container }` puts the image under `container:`, which no longer counts.
 *
 * @param {Record<string, string | null | { container: string }>} images
 * @returns {string}
 */
function workflow(images) {
  const jobs = Object.entries(images).map(([id, image]) => {
    let step = "";
    if (typeof image === "string") {
      step = `      - uses: ./.github/actions/pull-image\n        with:\n          image: ${image}\n`;
    }
    const container =
      image != null && typeof image === "object"
        ? `    container:\n      image: ${image.container}\n`
        : "";
    return `  ${id}:\n${container}    runs-on: ubuntu-latest\n    steps:\n${step}      - run: pnpm test\n`;
  });
  return `jobs:\n${jobs.join("\n")}`;
}

function pinnedWorkflow() {
  /** @type {Record<string, string | null | { container: string }>} */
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

test("playwright image check names PIN_ABSENT for an undefined pin", () => {
  const result = checkPlaywrightImage(pinnedWorkflow(), pins({ "packages/core": undefined }));
  assert.deepEqual(result, [
    {
      code: "PIN_ABSENT",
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

test("playwright image check names IMAGE_ABSENT for a job without image", () => {
  const yaml = workflow({
    lint: null,
    "example-smoke": null,
    "browser-wasm": IMAGE,
    "vite-hmr-e2e": IMAGE,
  });
  const result = checkPlaywrightImage(yaml, pins());
  assert.deepEqual(result, [
    {
      code: "IMAGE_ABSENT",
      message: "example-smoke has no Playwright image",
    },
  ]);
});

test("playwright image check names IMAGE_ABSENT for a job with a container image", () => {
  const yaml = workflow({
    "example-smoke": { container: IMAGE },
    "browser-wasm": IMAGE,
    "vite-hmr-e2e": IMAGE,
  });
  const result = checkPlaywrightImage(yaml, pins());
  assert.deepEqual(result, [
    {
      code: "IMAGE_ABSENT",
      message: "example-smoke has no Playwright image",
    },
  ]);
});
