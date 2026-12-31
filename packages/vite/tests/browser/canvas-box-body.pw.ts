/** `createCanvasBox` in `body` itself, where `html` and `body` write no height, unless said. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/canvas-box-app/src/globals";

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/canvas-box-app");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");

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

test.use({ viewport: { width: 800, height: 600 } });

type Size = readonly [number, number];
const OWN: Size = [640, 360];
/** The two kinds of game, each with the height that gwen gives in this window. */
const KINDS = [
  [undefined, 600],
  [OWN, 360],
] as const;
/** `scrollHeight` and the client size of `<html>` in the page of an empty `body`. */
const WINDOW = [600, 800, 600];

const settle = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    for (let count = 0; count < 12; count += 1) await new Promise(requestAnimationFrame);
  });

async function load(page: Page): Promise<void> {
  await page.addInitScript(() => {
    globalThis.__errors = [];
    // Not `pageerror`: the loop error of a `ResizeObserver` only goes to this event.
    window.addEventListener("error", (event) => globalThis.__errors?.push(event.message));
  });
  await page.goto(app?.url ?? "");
  await page.waitForFunction(() => globalThis.__canvasBox !== undefined);
}

async function onBody(page: Page, css: string, text = "", size?: Size): Promise<void> {
  await load(page);
  await page.evaluate(
    ([sheet, held, own]) => globalThis.__canvasBox?.openOnBody(sheet, held, own),
    [css, text, size] as const,
  );
  await settle(page);
}

async function sheet(page: Page, css: string): Promise<void> {
  await page.evaluate((text) => globalThis.__canvasBox?.sheet(text), css);
  await settle(page);
}

const box = (page: Page): Promise<[number, number] | undefined> =>
  page.evaluate(() => globalThis.__canvasBox?.look().box);

const high = async (page: Page): Promise<number | undefined> => (await box(page))?.[1];

const sizes = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const { scrollHeight, clientWidth, clientHeight } = document.documentElement;
    return [scrollHeight, clientWidth, clientHeight];
  });

const errors = (page: Page): Promise<string[] | undefined> =>
  page.evaluate(() => globalThis.__errors);

test("a text in body", async ({ page }) => {
  await onBody(page, "", "text");
  expect(await box(page)).toEqual([800, 600]);
  expect(await sizes(page)).toEqual(WINDOW);
  expect(await errors(page)).toEqual([]);
});

test("a padding on an empty body", async ({ page }) => {
  await onBody(page, "body { padding: 10px }");
  expect(await high(page)).toBe(600);
  expect(await sizes(page)).toEqual(WINDOW);
  expect(await errors(page)).toEqual([]);
});

test("a game of its own size", async ({ page }) => {
  for (const [css, text] of [
    ["", "text"],
    ["body { padding: 10px }", ""],
  ] as const) {
    await onBody(page, css, text, OWN);
    expect(await high(page), css || text).toBe(360);
    expect(await sizes(page), css || text).toEqual(WINDOW);
    expect(await errors(page)).toEqual([]);
  }
});

test("the cases of today", async ({ page }) => {
  for (const [css, text, size, height] of [
    ["", "", undefined, 600],
    ["", "", OWN, 360],
    ["body { height: 100vh }", "text", undefined, 600],
    ["body { height: 100vh }", "text", OWN, 600],
  ] as const) {
    await onBody(page, css, text, size);
    expect(await high(page), `${css} ${size}`).toBe(height);
    expect(await errors(page)).toEqual([]);
  }
  // A `div` with a text is as high as its text.
  await load(page);
  await page.evaluate((own) => globalThis.__canvasBox?.open("width:500px", own), OWN);
  await page.evaluate(() => document.querySelector("body > div")?.append("text"));
  await settle(page);
  const held = await page.evaluate(() => document.querySelector("body > div")?.clientHeight);
  expect(held).toBeGreaterThan(0);
  expect(held).toBeLessThan(40);
  expect(await high(page)).toBe(held);
  expect(await errors(page)).toEqual([]);
});

test("a height given then taken away", async ({ page }) => {
  for (const [size, own] of KINDS) {
    await onBody(page, "", "text", size);
    expect(await high(page)).toBe(own);
    await sheet(page, "body { height: 300px }");
    expect(await high(page)).toBe(300);
    await sheet(page, "");
    expect(await high(page)).toBe(own);
    expect(await errors(page)).toEqual([]);
  }
});

/** A `body` that clips a content of this height, in a page that scrolls. */
const clipped = (height: number): string =>
  `html { overflow: auto } body { overflow: hidden } ` +
  `body::before { content: ""; display: block; height: ${height}px }`;

test("the scroll of a clipped page", async ({ page }) => {
  for (const [size, own] of KINDS) {
    await onBody(page, clipped(2000), "", size);
    await page.evaluate(() => window.scrollTo(0, 300));
    await sheet(page, clipped(2100));
    expect(await page.evaluate(() => window.scrollY)).toBe(300);
    expect(await high(page)).toBe(own);
    expect(await errors(page)).toEqual([]);
  }
});
