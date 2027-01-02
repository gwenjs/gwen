/**
 * Opens the backdrop app, built or on a development server: a game whose main scene is the built
 * `backdropPage`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, webkit, type Browser, type Page } from "@playwright/test";
import type { Finding } from "./drawing-support";
import { openApp, type App } from "./support";

interface Suite {
  readonly DRAWING_VIEWPORT: { readonly width: number; readonly height: number };
  checkBackdrop(
    target: Page,
    options: { readonly density: number; readonly only?: readonly string[] | undefined },
  ): Promise<readonly Finding[]>;
}

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/backdrop-app");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");
const PACKAGE = folder("../../../plugin-conformance");

const isSuite = (value: unknown): value is Suite =>
  typeof value === "object" &&
  value !== null &&
  "checkBackdrop" in value &&
  "DRAWING_VIEWPORT" in value;

/** The built entry, as a game of Playwright imports it. */
async function suite(): Promise<Suite> {
  const built = new URL("../../../plugin-conformance/dist/backdrop.js", import.meta.url).href;
  const module: unknown = await import(built).catch(() => undefined);
  expect(isSuite(module), "dist/backdrop.js exports checkBackdrop").toBe(true);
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
  `import { backdropPage } from "@gwenjs/plugin-conformance/backdrop-page";\n` +
  `import * as backdrop from "../backdrop";\n` +
  `export const Main = defineScene("main", backdropPage(backdrop, backdrop.visual));\n`;

/** The `backdrop-app` fixture over the sources of `app-hmr`, with the package installed. */
function openBackdropApp(built: boolean): Promise<App> {
  expect(existsSync(join(PACKAGE, "dist/backdrop-page.js")), "dist is built").toBe(true);
  const fixture = filesOf(FIXTURE).map(
    (file) => [file, readFileSync(join(FIXTURE, file), "utf8")] as const,
  );
  return openApp({
    without: filesOf(HMR_SOURCES).map((file) => join("src", file)),
    files: { ...Object.fromEntries(fixture), "src/scenes/main.ts": MAIN },
    packages: [{ name: "@gwenjs/plugin-conformance", from: PACKAGE, linked: true }],
    built,
  });
}

/** The apps that are open, by whether they are built. */
const apps = new Map<boolean, Promise<App>>();

export async function closeBackdropApp(): Promise<void> {
  const open = [...apps.values()];
  apps.clear();
  // One that did not open, or does not close, does not leave the other one open.
  const closed = await Promise.allSettled(open.map(async (app) => (await app).close()));
  const failed = closed.find((one) => one.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
}

export interface Run {
  /** On a development server, not on a build. */
  readonly dev?: boolean;
  readonly fault?: string;
  readonly density?: number;
  /** The kinds of steps played: every one when absent. */
  readonly only?: readonly string[];
  /** Gets the lines the page prints as errors, and what it throws and does not catch. */
  readonly errors?: string[];
  /** Reads the page once it is checked, before it is closed. */
  readonly after?: (page: Page) => Promise<void>;
}

/** The findings of `checkBackdrop` on one page of the app. */
export async function check(browser: Browser, run: Run = {}): Promise<readonly Finding[]> {
  const { checkBackdrop, DRAWING_VIEWPORT } = await suite();
  const { dev = false, fault, density = 1, only, errors } = run;
  let app = apps.get(!dev);
  if (!app) apps.set(!dev, (app = openBackdropApp(!dev)));
  const { url } = await app;
  const context = await browser.newContext({
    viewport: DRAWING_VIEWPORT,
    deviceScaleFactor: density,
  });
  try {
    const page = await context.newPage();
    page.on("console", (line) => line.type() === "error" && errors?.push(line.text()));
    page.on("pageerror", (error) => errors?.push(error.message));
    await page.goto(`${url}${fault === undefined ? "" : `?fault=${fault}`}`);
    const findings = await checkBackdrop(page, { density, only });
    await run.after?.(page);
    return findings;
  } finally {
    await context.close();
  }
}

/** The messages of the findings, one line each. */
export const said = async (browser: Browser, run: Run): Promise<string> =>
  (await check(browser, run)).map(({ message }) => message).join("\n");

/**
 * The finding of an `owner-*` step: `should` is what the pixel must show and does not. The pixel is
 * the one of the map of the owner, or the one of the map of the page, which stays.
 */
export const owner = (step: string, should: string, pixel = "380, 540"): unknown =>
  expect.stringMatching(
    new RegExp(
      String.raw`^case "owner": at step "owner-${step}", the pixel \(${pixel}\) is rgb\([\d,]+\), not ${should}$`,
    ),
  );

export async function inWebkit(body: (browser: Browser) => Promise<void>): Promise<void> {
  const browser = await webkit.launch();
  try {
    await body(browser);
  } finally {
    await browser.close();
  }
}
