/**
 * The CI jobs example-smoke, browser-wasm and vite-hmr-e2e must run in the
 * official Playwright image, given to the pull-image action. Other jobs have no container and are ignored.
 *
 * `pins` is keyed by package path. Each value is the exact `@playwright/test`
 * version, or undefined when that package has no pin:
 * packages/core, packages/vite, examples/platformer-2d,
 * .github/selftest/stack-playground.
 *
 * @param {string} workflowText
 * @param {Record<string, string | undefined>} pins
 * @returns {{ code: string, message: string }[]} empty when every checked job
 *   image version equals every pin
 */
export function checkPlaywrightImage(workflowText, pins) {
  /** @type {{ code: string, message: string }[]} */
  const errors = [];
  /** @type {string[]} */
  const versions = [];
  for (const id of PLAYWRIGHT_JOBS) {
    const version = imageVersion(jobBlock(workflowText, id));
    if (version == null) {
      errors.push({ code: "IMAGE_ABSENT", message: `${id} has no Playwright image` });
      continue;
    }
    versions.push(version);
  }
  const unique = [...new Set(versions)];
  for (const path of PIN_PATHS) {
    const value = pins[path];
    if (value === undefined) {
      errors.push({ code: "PIN_ABSENT", message: `${path} has no @playwright/test pin` });
      continue;
    }
    if (!EXACT_VERSION.test(value)) {
      errors.push({
        code: "PIN_RANGE",
        message: `${path} pin ${value} is not an exact version`,
      });
      continue;
    }
    if (unique.length === 0 || (unique.length === 1 && unique[0] === value)) continue;
    errors.push({
      code: "PIN_MISMATCH",
      message: `${path} pin ${value} does not equal the Playwright image ${unique.join(", ")}`,
    });
  }
  return errors;
}

const PLAYWRIGHT_JOBS = ["example-smoke", "browser-wasm", "vite-hmr-e2e"];

const PIN_PATHS = [
  "packages/core",
  "packages/vite",
  "examples/platformer-2d",
  ".github/selftest/stack-playground",
];

const IMAGE_RE = /^mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-[a-z0-9]+@sha256:[a-f0-9]{64}$/;

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

/**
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
  ) {
    end++;
  }
  return lines.slice(start, end).join("\n");
}

/**
 * The image comes from `with: image:` of the pull-image step. An image under
 * `container:` is not read: that job is not pinned the way this check needs.
 *
 * @param {string} jobText
 * @returns {string | null}
 */
function imageVersion(jobText) {
  const lines = jobText.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== "      - uses: ./.github/actions/pull-image") continue;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j] ?? "";
      if (!line.startsWith("        ")) break;
      const image = /^ {10}image:\s*(\S+)\s*$/.exec(line);
      if (!image) continue;
      return IMAGE_RE.exec(image[1] ?? "")?.[1] ?? null;
    }
  }
  return null;
}
