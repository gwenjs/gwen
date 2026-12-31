/** A game whose element changes its size never shows an empty picture. */
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/host-size-app/src/globals";

let app: App | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "host-size-app" });
});

test.afterAll(async () => {
  await app?.close();
  app = undefined;
});

type Options = { physicsHz?: number; targetFPS?: number; external?: boolean };
type Picture = Readonly<Record<string, Shown>>;

const run = (page: Page, steps: readonly Step[]): Promise<Picture[]> =>
  page.evaluate((list) => globalThis.__shown?.run(list) ?? [], steps);

const idle = (count: number, advance?: string): Step[] =>
  Array.from({ length: count }, () => (advance === undefined ? {} : { advance }));

/** Opens the games, and waits until each shows a picture and its first size report is in. */
async function open(page: Page, games: Readonly<Record<string, Options>>): Promise<void> {
  await page.goto(app?.url ?? "");
  await page.waitForFunction(() => globalThis.__shown !== undefined);
  await page.evaluate(async (all) => {
    for (const [id, options] of Object.entries(all)) await globalThis.__shown?.open(id, options);
  }, games);
  const external = Object.keys(games).find((id) => games[id]?.external === true);
  await run(page, idle(20, external));
}

/** `count` pictures, the element of `id` wider by 3 pixels before each. */
const widening = (id: string, count: number): Step[] =>
  Array.from({ length: count }, (_, at) => ({ widths: { [id]: 403 + at * 3 } }));

/** What the pictures of `id` hold under `key`. */
const each = (pictures: readonly Picture[], id: string, key: keyof Shown): number[] =>
  pictures.map((picture) => picture[id]?.[key] ?? Number.NaN);

const opaque = (pictures: readonly unknown[]): number[] => pictures.map(() => 255);

test("sixty changes, no empty picture", async ({ page }) => {
  await open(page, { a: {} });
  const pictures = await run(page, [...widening("a", 60), ...idle(3)]);
  expect(each(pictures, "a", "alpha")).toEqual(opaque(pictures));
  expect(pictures.at(-1)?.["a"]?.canvas).toBe(580);
});

test("one change, never empty", async ({ page }) => {
  // Two pictures in three have no step.
  await open(page, { a: { physicsHz: 20 } });
  const pictures = await run(page, [{}, { widths: { a: 500 } }, ...idle(3)]);
  expect(each(pictures, "a", "alpha")).toEqual(opaque(pictures));
  expect(each(pictures, "a", "canvas")).toEqual([400, 400, 500, 500, 500]);
});

test("shown canvas, screen and view agree", async ({ page }) => {
  await open(page, { a: { physicsHz: 20 } });
  const pictures = await run(page, [...widening("a", 20), ...idle(3)]);
  const canvas = each(pictures, "a", "canvas");
  expect(canvas.at(-1)).toBe(460);
  expect(each(pictures, "a", "views")).toEqual(pictures.map(() => 1));
  for (const key of ["screen", "rect", "projection"] as const) {
    expect(each(pictures, "a", key), key).toEqual(canvas);
  }
});

test("a moving actor is shown between steps", async ({ page }) => {
  await open(page, { a: { physicsHz: 20 } });
  const pictures = await run(page, [...widening("a", 40), ...idle(3)]);
  const outside = pictures
    .map((picture) => picture["a"])
    .filter(
      (shown) =>
        shown === undefined ||
        shown.bar < Math.floor(shown.from) ||
        shown.bar > Math.ceil(shown.to),
    );
  expect(outside).toEqual([]);
  // The actor moved: the two bounds are not one place.
  expect(each(pictures, "a", "bar").at(-1)).toBeGreaterThan(pictures[0]?.["a"]?.bar ?? 0);
});

test("held and advanced games keep the old picture", async ({ page }) => {
  await open(page, { held: { physicsHz: 20 }, stepped: { physicsHz: 20, external: true } });
  await page.evaluate(() => {
    globalThis.__shown?.hold("held");
    globalThis.__shown?.clear();
  });
  const before = await run(page, [{ widths: { held: 500, stepped: 500 } }, ...idle(3)]);
  expect(each(before, "held", "alpha")).toEqual(opaque(before));
  expect(each(before, "held", "canvas")).toEqual([400, 500, 500, 500]);
  expect(each(before, "held", "screen")).toEqual([400, 500, 500, 500]);
  // With no `advance()`, the last picture stays, at its old size.
  expect(each(before, "stepped", "alpha")).toEqual(opaque(before));
  expect(each(before, "stepped", "canvas")).toEqual([400, 400, 400, 400]);
  expect(each(before, "stepped", "screen")).toEqual([400, 400, 400, 400]);
  expect(await page.evaluate(() => globalThis.__shown?.log("stepped"))).toEqual([]);

  const after = await run(page, [{ advance: "stepped" }]);
  expect(after[0]?.["stepped"]).toMatchObject({ alpha: 255, canvas: 500, screen: 500 });
  for (const id of ["held", "stepped"]) {
    const log = await page.evaluate((game) => globalThis.__shown?.log(game) ?? [], id);
    expect(log.slice(log.indexOf("resize 500")), id).toEqual(["resize 500", "render"]);
  }
});

test("a resizes each picture, b untouched", async ({ page }) => {
  await open(page, { a: {}, b: {} });
  await page.evaluate(() => globalThis.__shown?.clear());
  const pictures = await run(page, [...widening("a", 20), ...idle(3)]);
  expect(each(pictures, "a", "alpha")).toEqual(opaque(pictures));
  // Each size is shown by the next picture.
  expect(each(pictures, "a", "canvas").slice(1, 20)).toEqual(
    Array.from({ length: 19 }, (_, at) => 403 + at * 3),
  );
  expect(each(pictures, "b", "alpha")).toEqual(opaque(pictures));
  expect(each(pictures, "b", "canvas")).toEqual(pictures.map(() => 400));
  expect(await page.evaluate(() => globalThis.__shown?.log("b"))).toEqual(["render"]);
});

test("targetFPS, no empty picture", async ({ page }) => {
  await open(page, { a: { targetFPS: 20 } });
  const pictures = await run(page, [...widening("a", 30), ...idle(10)]);
  expect(each(pictures, "a", "alpha")).toEqual(opaque(pictures));
  expect(pictures.at(-1)?.["a"]?.canvas).toBe(490);
});
