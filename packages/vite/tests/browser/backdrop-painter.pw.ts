/** The pixels of a map that the backdrop painter draws, with the built `@gwenjs/renderer-core`. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, webkit } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/backdrop-painter-app/src/globals";

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/backdrop-painter-app");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");

/** Every file of `root`, by path from it. */
const filesOf = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));

let app: App | undefined;

test.beforeAll(async () => {
  app = await openApp({
    without: filesOf(HMR_SOURCES).map((file) => join("src", file)),
    files: Object.fromEntries(
      filesOf(FIXTURE).map((file) => [file, readFileSync(join(FIXTURE, file), "utf8")]),
    ),
    built: true,
  });
});

test.afterAll(async () => {
  await app?.close();
  app = undefined;
});

// WebKit: Chromium of this project shows no gap even with lines that are not whole pixels.
test("no gap, no neighbour", async () => {
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.goto(app?.url ?? "");
    await page.waitForFunction(() => globalThis.__drawBackdrop !== undefined);
    const zooms = [0.75, 1, 1.25, 1.5, 3.7];
    const seen = await page.evaluate((all) => globalThis.__drawBackdrop?.(all), zooms);
    // No background, no tile of the sheet beside a used one, and no mix of two colours.
    const used = ["#0000ff", "#ff0000", "#00ff00", "#ffff00"].sort();
    expect(seen).toEqual(zooms.map(() => used));
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});
