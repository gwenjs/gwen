/**
 * `clockPage` and `checkClock` on a real build: the page runs each case with the sprite function of
 * the fixture, which passes, and each fault planted in its clock fails the cases of the speed it
 * does not follow.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser } from "@playwright/test";
import { failed, type Finding } from "./drawing-support";
import { openApp, type App } from "./support";

interface Suite {
  readonly DRAWING_VIEWPORT: { readonly width: number; readonly height: number };
  checkClock(
    target: { evaluate(script: string): Promise<unknown>; screenshot(): Promise<Uint8Array> },
    options: { readonly density: number },
  ): Promise<readonly Finding[]>;
}

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/clock-app");
const RENDERER = folder("../fixtures/drawing-app/src/renderer.ts");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");
const PACKAGE = folder("../../../plugin-conformance");

const isSuite = (value: unknown): value is Suite =>
  typeof value === "object" &&
  value !== null &&
  "checkClock" in value &&
  "DRAWING_VIEWPORT" in value;

/** The built entry, as a game of Playwright imports it. */
async function suite(): Promise<Suite> {
  const built = new URL("../../../plugin-conformance/dist/clock.js", import.meta.url).href;
  const module: unknown = await import(built).catch(() => undefined);
  expect(isSuite(module), "dist/clock.js exports checkClock").toBe(true);
  if (!isSuite(module)) throw new Error(built);
  return module;
}

/** Every file of `root`, by path from it. */
const filesOf = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));

const MAIN =
  `import { defineScene } from "@gwenjs/core/scene";\n` +
  `import { clockPage } from "@gwenjs/plugin-conformance/clock-page";\n` +
  `import { useSprite } from "../sprite";\n` +
  `export const Main = defineScene("main", clockPage(useSprite));\n`;

/** The `clock-app` fixture and the renderer of the drawing suite, with the package installed. */
function openClockApp(): Promise<App> {
  expect(existsSync(join(PACKAGE, "dist/clock-page.js")), "dist/clock-page.js is built").toBe(true);
  const fixture = filesOf(FIXTURE).map(
    (file) => [file, readFileSync(join(FIXTURE, file), "utf8")] as const,
  );
  return openApp({
    without: filesOf(HMR_SOURCES).map((file) => join("src", file)),
    files: {
      ...Object.fromEntries(fixture),
      "src/renderer.ts": readFileSync(RENDERER, "utf8"),
      "src/scenes/main.ts": MAIN,
    },
    packages: [{ name: "@gwenjs/plugin-conformance", from: PACKAGE, linked: true }],
    built: true,
  });
}

let app: Promise<App> | undefined;

test.afterAll(async () => {
  const open = app;
  app = undefined;
  await (await open)?.close();
});

test("the clock page runs each case", async ({ page }) => {
  app ??= openClockApp();
  const { url } = await app;
  const errors: string[] = [];
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => "__gwenClock" in globalThis);
  const ask = (name: string): Promise<unknown> =>
    page.evaluate(`globalThis.__gwenClock(${JSON.stringify(name)})`);
  // The least and the most game time of each case.
  const cases = [
    ["speed-1", 1.825, 1.925],
    ["speed-half", 0.825, 0.925],
    ["speed-0", 0, 0],
  ] as const;
  // Twice in a row: the second run starts from the stopped time of the first.
  for (const [name, least, most] of [...cases, ...cases]) {
    const seconds = await ask(name);
    expect(seconds, name).toBeGreaterThanOrEqual(least);
    expect(seconds, name).toBeLessThanOrEqual(most);
  }
  expect(await ask("nothing")).toBe(false);
  expect(errors).toEqual([]);
});

interface Run {
  readonly fault?: string;
  readonly density?: number;
  /** Gets the lines the page prints as errors, and what it throws and does not catch. */
  readonly errors?: string[];
}

/** The findings of `checkClock` on one page of the app, asked `times` in a row. */
async function check(browser: Browser, run: Run = {}, times = 1): Promise<readonly Finding[][]> {
  const { checkClock, DRAWING_VIEWPORT } = await suite();
  app ??= openClockApp();
  const { url } = await app;
  const { fault, density = 1, errors } = run;
  const context = await browser.newContext({
    viewport: DRAWING_VIEWPORT,
    deviceScaleFactor: density,
  });
  try {
    const page = await context.newPage();
    page.on("console", (line) => line.type() === "error" && errors?.push(line.text()));
    page.on("pageerror", (error) => errors?.push(error.message));
    await page.goto(`${url}${fault === undefined ? "" : `?fault=${fault}`}`);
    const found: Finding[][] = [];
    for (let time = 0; time < times; time++) {
      found.push([...(await checkClock(page, { density }))]);
    }
    return found;
  } finally {
    await context.close();
  }
}

test("the clock fixture passes", async ({ browser }) => {
  // Two runs of each case at two densities.
  test.slow();
  const errors: string[] = [];
  // Asked twice on one page: the same.
  expect(await check(browser, { errors }, 2)).toEqual([[], []]);
  expect(await check(browser, { density: 2, errors }, 2)).toEqual([[], []]);
  expect(errors).toEqual([]);
});

test("planted clock faults", async ({ browser }) => {
  test.slow();
  const faults: Record<string, string[]> = {
    "at-0": ["speed-0"],
    half: ["speed-half"],
    still: ["speed-1", "speed-half"],
    // On wall time: both of the first two.
    wall: ["speed-half", "speed-0"],
  };
  for (const [fault, cases] of Object.entries(faults)) {
    const [findings = []] = await check(browser, { fault });
    expect.soft(failed(findings), fault).toEqual(cases);
    for (const finding of findings) {
      expect.soft(finding.code).toBe("CONFORMANCE:DRAWING");
      expect.soft(finding.hint).not.toBe("");
    }
  }
});
