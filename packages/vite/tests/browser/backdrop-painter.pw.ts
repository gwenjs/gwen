/** The pixels of a map that the backdrop painter draws, with the built `@gwenjs/renderer-core`. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, firefox, test, webkit, type Page } from "@playwright/test";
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

/** What `read` gives in each of the three browsers, on a page that has the painter. */
async function inEachBrowser<Read>(
  read: (page: Page) => Promise<Read>,
): Promise<Record<string, Read>> {
  const all: Record<string, Read> = {};
  for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await type.launch();
    try {
      const page = await browser.newPage();
      await page.goto(app?.url ?? "");
      await page.waitForFunction(() => globalThis.__repeatBackdrop !== undefined);
      all[name] = await read(page);
    } finally {
      await browser.close();
    }
  }
  return all;
}

const inAll = <Read>(value: Read): Record<string, Read> => ({
  chromium: value,
  firefox: value,
  webkit: value,
});

const USED = ["#0000ff", "#ff0000", "#00ff00", "#ffff00"].sort();

test("no gap, no neighbour", async () => {
  // The first five put the tile lines of a chunk on whole pixels. At 3.7 some fall on half a
  // pixel, and there WebKit on Linux mixes the two tiles of the map.
  const zooms = [0.75, 1, 1.25, 1.5, 3.75, 3.7];
  const seen = await inEachBrowser(async (page) => {
    const all = await page.evaluate((asked) => globalThis.__drawBackdrop?.(asked), zooms);
    // No background, no tile of the sheet beside a used one and no tile of another place. At 3.7
    // alone, a pixel may be half of each of two tiles of its place, so its colours are not listed.
    return all?.map(({ colours, mixed, wrong }, at) =>
      zooms[at] === 3.7 ? { wrong } : { colours, mixed, wrong },
    );
  });
  const strict = { colours: USED, mixed: 0, wrong: 0 };
  expect(seen).toEqual(inAll(zooms.map((zoom) => (zoom === 3.7 ? { wrong: 0 } : strict))));
});

test("a turned view has its tiles at their places and no background", async () => {
  // Zooms that keep the tile lines of the straight picture on whole pixels.
  const turns = [
    [Math.PI / 6, 1],
    [Math.PI / 6, 1.5],
    [-2, 0.75],
    [Math.PI / 4, 3.75],
  ] as const;
  const seen = await inEachBrowser((page) =>
    page.evaluate((asked) => globalThis.__turnBackdrop?.(asked), turns),
  );
  const right = { colours: USED, several: true, misplaced: 0 };
  expect(seen).toEqual(inAll(turns.map(() => right)));
});

test("a picture that repeats on both axes leaves no background", async () => {
  // The camera is between two pixels, and no copy is a whole number of pixels at 1.1 and 3.7.
  const zooms = [0.75, 1, 1.1, 1.25, 3.7];
  const seen = await inEachBrowser((page) =>
    page.evaluate((asked) => globalThis.__repeatBackdrop?.(asked), zooms),
  );
  expect(seen).toEqual(inAll(zooms.map(() => ["#0000ff"])));
});
