/** `toGamePoint` of the screen service, on boxes the browser lays out. */
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/host-size-app/src/globals";

let app: App | undefined;
/** Playwright hides the scroll bars. A player sees them, and they take a part of a box. */
let browser: Browser | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "host-size-app" });
  browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
});

test.afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    await app?.close();
    browser = undefined;
    app = undefined;
  }
});

/** A page of the app, closed at the end. */
async function inGame(run: (page: Page) => Promise<void>): Promise<void> {
  const page = await browser?.newPage({ viewport: { width: 1280, height: 720 } });
  if (page === undefined) throw new Error("no browser");
  try {
    await page.addInitScript(() => {
      globalThis.__log = [];
    });
    await page.goto(app?.url ?? "");
    await page.waitForFunction(
      () => globalThis.__games !== undefined && globalThis.__log?.includes("render page"),
    );
    await run(page);
  } finally {
    await page.close();
  }
}

/** Enough pictures for every report of a change to be in. */
const settle = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let left = 20;
        const next = (): void => {
          left -= 1;
          if (left === 0) done();
          else requestAnimationFrame(next);
        };
        requestAnimationFrame(next);
      }),
  );

/** The game `id`, on the element `on`. A `bare` one has no surface. */
type Game = { id: string; on?: string; bare?: boolean; size?: readonly [number, number] };
const BIG = [640, 360] as const;

/** Adds `markup` to `<html>`, then starts `list`. */
async function start(page: Page, markup: string, list: readonly Game[]): Promise<void> {
  await page.evaluate(
    async ({ html, each }) => {
      document.documentElement.insertAdjacentHTML("beforeend", html);
      for (const { id, ...options } of each) {
        await globalThis.__games?.open(id, undefined, options);
      }
    },
    { html: markup, each: list },
  );
  await settle(page);
}

/** `x`, `y`, `scaleX` and `scaleY` of the game `id` for a point of the page. */
const point = (page: Page, id: string, x: number, y: number): Promise<number[]> =>
  page.evaluate((each) => globalThis.__games?.point(...each) ?? [], [id, x, y] as const);

const css = (page: Page, id: string, styles: Record<string, string>): Promise<void> =>
  page.evaluate(
    ([each, set]) => {
      const element = document.getElementById(each);
      for (const [name, value] of Object.entries(set)) element?.style.setProperty(name, value);
    },
    [id, styles] as const,
  );

/** The sides of the box of `id`, and of its padding box. */
const sides = (page: Page, id: string) =>
  page.evaluate((each) => {
    const element = document.getElementById(each);
    const box = element?.getBoundingClientRect();
    return {
      width: box?.width ?? 0,
      height: box?.height ?? 0,
      client: [element?.clientWidth ?? 0, element?.clientHeight ?? 0] as const,
      offset: element?.offsetWidth ?? 0,
    };
  }, id);

const fixed = (left: number, top: number, inner: string): string =>
  `<div id="wrap" style="position:fixed;left:${left}px;top:${top}px">${inner}</div>`;

test("canvas", () =>
  inGame(async (page) => {
    const element = '<div id="a" style="width:320px;height:180px"></div>';
    await start(page, fixed(40, 20, element), [{ id: "a", size: BIG }]);
    expect(await point(page, "a", 120, 65)).toEqual([160, 90, 2, 2]);
    // The canvas alone: its box is read, not the one of the root
    await css(page, "canvas-a", { height: "120px" });
    expect(await point(page, "a", 120, 65)).toEqual([160, 135, 2, 3]);
  }));

test("padding box", () =>
  inGame(async (page) => {
    await page.addStyleTag({ content: "::-webkit-scrollbar { width: 15px; height: 15px }" });
    const element =
      '<div id="b" style="width:335px;height:195px;overflow:scroll;border-style:solid;' +
      'border-width:5px 7px 11px 3px"></div>';
    await start(page, fixed(37, 15, element), [{ id: "b", size: BIG, bare: true }]);
    const box = await sides(page, "b");
    expect(box.offset - box.client[0] - 10).toBeGreaterThan(0);
    expect(box.client).toEqual([320, 180]);
    expect(await point(page, "b", 120, 65)).toEqual([160, 90, 2, 2]);
  }));

test("remeasures", () =>
  inGame(async (page) => {
    await start(
      page,
      '<div id="wrap" style="position:absolute;left:40px;top:820px">' +
        '<div id="a" style="width:320px;height:180px"></div></div>' +
        '<div style="position:absolute;top:3000px;width:1px;height:1px"></div>',
      [{ id: "a", size: BIG }],
    );
    await page.evaluate(() => window.scrollTo(0, 800));
    expect(await point(page, "a", 120, 65)).toEqual([160, 90, 2, 2]);
    await css(page, "wrap", { left: "100px" });
    expect(await point(page, "a", 180, 65)).toEqual([160, 90, 2, 2]);
    await css(page, "a", { width: "160px", height: "90px" });
    expect(await point(page, "a", 180, 65)).toEqual([320, 180, 4, 4]);
  }));

test("bare body", () =>
  inGame(async (page) => {
    await page.addStyleTag({
      content:
        "html, body { height: auto } body { margin: 20px; padding: 10px; " +
        "border-style: solid; border-width: 5px 0 0 3px }",
    });
    await page.evaluate(() => {
      document.body.id = "root";
      document.body.insertAdjacentHTML("beforeend", 'Score<div style="height:3000px"></div>');
    });
    await start(page, "", [
      { id: "own", on: "root", bare: true },
      { id: "big", on: "root", bare: true, size: BIG },
    ]);
    await page.evaluate(() => window.scrollTo(0, 500));
    const kept = () =>
      page.evaluate(() => [window.scrollY, document.body.getAttribute("style")] as const);
    const before = await kept();
    expect(before[0]).toBe(500);
    const { client } = await sides(page, "root");
    // The corner of the padding box is at 23 and at 25 - 500.
    expect(await point(page, "own", 120, 65)).toEqual([97, 540, 1, 1]);
    const scale = 640 / client[0];
    expect(await point(page, "big", 120, 65)).toEqual([97 * scale, 540, scale, 1]);
    expect(await kept()).toEqual(before);

    // A `body` that scrolls by itself keeps its place too.
    await page.addStyleTag({
      content: "html { overflow: hidden } body { max-height: 300px; overflow: auto }",
    });
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.body.scrollTop = 200;
    });
    expect((await point(page, "big", 120, 65))[3]).toBe(1);
    expect(await page.evaluate(() => document.body.scrollTop)).toBe(200);
  }));

test("body and div", () =>
  inGame(async (page) => {
    await page.evaluate(() => {
      document.body.id = "root";
    });
    await start(page, fixed(0, 0, '<div id="d" style="width:320px">Score</div>'), [
      { id: "body", on: "root", bare: true, size: BIG },
      { id: "own", on: "d", bare: true },
      { id: "big", on: "d", bare: true, size: BIG },
    ]);
    // The page writes the height of `body`: 640, in a margin of 40.
    expect(await point(page, "body", 100, 100)).toEqual([32, 33.75, 640 / 1200, 360 / 640]);
    const { height } = await sides(page, "d");
    expect(height).toBeGreaterThan(0);
    expect((await point(page, "big", 0, 0)).slice(2)).toEqual([2, 360 / height]);
    expect((await point(page, "own", 0, 0)).slice(2)).toEqual([1, 1]);
  }));

test("part pixels", () =>
  inGame(async (page) => {
    const element = '<div id="c" style="width:200.6px;height:150.6px"></div>';
    await start(page, fixed(0, 0, element), [{ id: "c", size: BIG, bare: true }]);
    const { width, height } = await sides(page, "c");
    expect(Number.isInteger(width)).toBe(false);
    const [, , scaleX, scaleY] = await point(page, "c", 0, 0);
    expect(scaleX).toBeCloseTo(640 / width, 10);
    expect(scaleY).toBeCloseTo(360 / height, 10);
  }));
