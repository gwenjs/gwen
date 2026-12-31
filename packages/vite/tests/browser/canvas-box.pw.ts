/** The canvas that `createCanvasBox` sizes, in a real game and a real browser. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/canvas-box-app/src/globals";

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/canvas-box-app");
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

/** Enough pictures for every report of a change to be in, and taken by a picture. */
const settle = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    for (let count = 0; count < 12; count += 1) await new Promise(requestAnimationFrame);
  });

/** Opens a game on an element with this CSS, and listens to the errors of the window before it. */
async function open(page: Page, css: string, size?: readonly [number, number]): Promise<void> {
  await page.addInitScript(() => {
    globalThis.__errors = [];
    // Not `pageerror`: the loop error of a `ResizeObserver` only goes to this event.
    window.addEventListener("error", (event) => globalThis.__errors?.push(event.message));
  });
  await page.goto(app?.url ?? "");
  await page.waitForFunction(() => globalThis.__canvasBox !== undefined);
  await page.evaluate(([style, own]) => globalThis.__canvasBox?.open(style, own), [
    css,
    size,
  ] as const);
  await settle(page);
}

async function style(page: Page, css: string): Promise<void> {
  await page.evaluate((text) => globalThis.__canvasBox?.style(text), css);
  await settle(page);
}

const look = (page: Page): Promise<Canvas | undefined> =>
  page.evaluate(() => globalThis.__canvasBox?.look());

const errors = (page: Page): Promise<string[] | undefined> =>
  page.evaluate(() => globalThis.__errors);

/** A browser whose screen has this density: `deviceScaleFactor` of Playwright gives a false count. */
async function onScreen(density: number, play: (page: Page) => Promise<void>): Promise<void> {
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${density}`] });
  // The window of the browser. The project gives a `deviceScaleFactor` of 1: an explicit
  // `undefined` takes it away, which the type of `newPage` does not allow to write.
  const options = { viewport: null };
  Object.assign(options, { deviceScaleFactor: undefined });
  try {
    await play(await browser.newPage(options));
  } finally {
    await browser.close();
  }
}

test("box of the element", async ({ page }) => {
  // A game of 400 by 200 in an element with a height of 0: the height of the game is used.
  await open(page, "width:500px;height:0", [400, 200]);
  expect((await look(page))?.box).toEqual([500, 200]);
  // The element has a height: its box, smaller or larger than the game.
  await style(page, "width:300px;height:120px");
  expect((await look(page))?.box).toEqual([300, 120]);
  await style(page, "width:640px;height:360px");
  expect((await look(page))?.box).toEqual([640, 360]);
  await style(page, "width:500px;height:0");
  expect((await look(page))?.box).toEqual([500, 200]);
  expect(await errors(page)).toEqual([]);
});

/** Places and sizes with a part of a pixel. */
const PLACES = [
  "width:200.5px;height:150.5px",
  "margin:0.7px 0 0 0.3px;width:401.6px;height:233.4px",
  "margin:5.2px 0 0 10.4px;width:333.3px;height:177.7px",
  "margin:2.5px 0 0 3.5px;width:482.5px;height:301.5px",
];

test("pixels at each density", async () => {
  for (const density of [1, 1.25, 1.5, 2, 3]) {
    await onScreen(density, async (page) => {
      await open(page, PLACES[0] ?? "");
      let others = 0;
      for (const css of PLACES) {
        await style(page, css);
        const shown = await look(page);
        expect(shown?.box[0], `${density} ${css}`).toBeGreaterThan(100);
        const counted = await page.evaluate(() => globalThis.__canvasBox?.count());
        expect(shown?.pixels, `${density} ${css}`).toEqual(counted);
        if (shown?.pixels.join() !== shown?.rounded.join()) others += 1;
      }
      // Else the rounded size would pass too, and the test would prove nothing.
      if (density === 1.25) expect(others).toBeGreaterThan(0);
      expect(await page.evaluate(() => devicePixelRatio)).toBeCloseTo(density, 5);
      expect(await errors(page)).toEqual([]);
    });
  }
});

test("stretched game", async ({ page }) => {
  await open(page, "width:800px;height:500px", [400, 200]);
  expect(await look(page)).toMatchObject({ box: [800, 500], pixels: [400, 200] });
  await style(page, "width:200px;height:100px");
  expect(await look(page)).toMatchObject({ box: [200, 100], pixels: [400, 200] });
  expect(await errors(page)).toEqual([]);
});

/** Forty places and sizes with a part of a pixel, then a few pictures that do not change. */
const MOVES = [
  ...Array.from(
    { length: 40 },
    (_, at) =>
      `margin-left:${at * 0.3}px;width:${(401.3 + at * 2.7).toFixed(1)}px;height:${(233.4 + at).toFixed(1)}px`,
  ),
  ...Array.from({ length: 6 }, () => "width:482.5px;height:301.5px"),
];

test("no empty picture", async () => {
  // At 1.25 the count of the browser often differs from the rounded size: the canvas is written.
  await onScreen(1.25, async (page) => {
    await open(page, "width:400px;height:200px");
    const alphas = await page.evaluate((styles) => globalThis.__canvasBox?.pictures(styles), MOVES);
    expect(alphas).toEqual(MOVES.map(() => 255));
    await page.evaluate(() => globalThis.__canvasBox?.resizeInObserver());
    await settle(page);
    expect(await errors(page)).toEqual([]);
  });
});
