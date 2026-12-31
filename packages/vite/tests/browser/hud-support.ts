/** Opens the HUD app, built: a game whose main scene is the built `hudPage`. Runs `checkHud`. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Browser, type Page } from "@playwright/test";
import type { Finding } from "./drawing-support";
import { openApp, type App } from "./support";

interface Suite {
  readonly DRAWING_VIEWPORT: { readonly width: number; readonly height: number };
  checkHud(
    target: { evaluate(script: string): Promise<unknown>; screenshot(): Promise<Uint8Array> },
    options: { readonly density: number },
  ): Promise<readonly Finding[]>;
}

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/hud-app");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");
const PACKAGE = folder("../../../plugin-conformance");

const isSuite = (value: unknown): value is Suite =>
  typeof value === "object" && value !== null && "checkHud" in value && "DRAWING_VIEWPORT" in value;

/** The built entry, as a game of Playwright imports it. */
async function suite(): Promise<Suite> {
  const built = new URL("../../../plugin-conformance/dist/hud.js", import.meta.url).href;
  const module: unknown = await import(built).catch(() => undefined);
  expect(isSuite(module), "dist/hud.js exports checkHud").toBe(true);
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
  `import { hudPage } from "@gwenjs/plugin-conformance/hud-page";\n` +
  `import * as hud from "../hud";\n` +
  `export const Main = defineScene("main", hudPage(hud));\n`;

/** The `hud-app` fixture over the sources of `app-hmr`, with the package installed. */
function openHudApp(): Promise<App> {
  expect(existsSync(join(PACKAGE, "dist/hud-page.js")), "dist/hud-page.js is built").toBe(true);
  const fixture = filesOf(FIXTURE).map(
    (file) => [file, readFileSync(join(FIXTURE, file), "utf8")] as const,
  );
  return openApp({
    without: filesOf(HMR_SOURCES).map((file) => join("src", file)),
    files: { ...Object.fromEntries(fixture), "src/scenes/main.ts": MAIN },
    packages: [{ name: "@gwenjs/plugin-conformance", from: PACKAGE, linked: true }],
    built: true,
  });
}

let app: Promise<App> | undefined;

export async function closeHudApp(): Promise<void> {
  const open = app;
  app = undefined;
  await (await open)?.close();
}

/**
 * Opens the app on `page` and waits for its steps.
 *
 * @returns The error lines of the page and what it throws, as they come.
 */
export async function visit(page: Page): Promise<string[]> {
  app ??= openHudApp();
  const { url } = await app;
  const errors: string[] = [];
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => "__gwenHud" in globalThis);
  return errors;
}

export interface Run {
  readonly fault?: string;
  readonly density?: number;
  /** Gets the lines the page prints as errors, and what it throws and does not catch. */
  readonly errors?: string[];
}

/** The findings of `checkHud` on one page of the app. */
export async function check(browser: Browser, run: Run = {}): Promise<readonly Finding[]> {
  const { checkHud, DRAWING_VIEWPORT } = await suite();
  app ??= openHudApp();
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
    return await checkHud(page, { density });
  } finally {
    await context.close();
  }
}
