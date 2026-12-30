/** A `body` with a margin and no written height shows the whole game, with no scroll bar. */
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/host-size-app/src/globals";

/** The CSS and the content of a case are in the page before the game starts: the query has them. */
const PAGE = `<!doctype html>
<html>
  <head>
    <script>
      const query = new URLSearchParams(location.search);
      document.head.appendChild(document.createElement("style")).textContent = query.get("css");
    </script>
  </head>
  <body>
    <script>
      document.body.insertAdjacentHTML("beforeend", query.get("html") ?? "");
    </script>
  </body>
</html>`;

let app: App | undefined;
/** Playwright hides the scroll bars. A player sees them, and they take a part of the page. */
let browser: Browser | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "host-size-app", files: { "index.html": PAGE } });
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

/** A page in a window of 400 by 300, closed at the end. */
async function inWindow(run: (page: Page) => Promise<void>): Promise<void> {
  const page = await browser?.newPage({ viewport: { width: 400, height: 300 } });
  if (page === undefined) throw new Error("no browser");
  try {
    await page.addInitScript(() => {
      globalThis.__log = [];
      // Before the listeners of the game: `window` says when the event of a resize comes.
      window.addEventListener("resize", () => globalThis.__log?.push("window"));
    });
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

/** Loads the game on a page with `css` and `html`, its canvas sized in pixels. */
async function load(page: Page, css = "", html = ""): Promise<void> {
  const query = new URLSearchParams({ canvas: "px", css, html });
  await page.goto(`${app?.url ?? ""}?${query.toString()}`);
  await page.waitForFunction(() => globalThis.__log?.includes("render page"));
  await settle(page);
}

const log = (page: Page): Promise<string[]> => page.evaluate(() => [...(globalThis.__log ?? [])]);

/** What the renderer was told, in order. */
const told = async (page: Page): Promise<string[]> =>
  (await log(page))
    .filter((line) => line.startsWith("resize page "))
    .map((line) => line.slice("resize page ".length));

const size = async (page: Page): Promise<string | undefined> => (await told(page)).at(-1);

/** The width the vertical scroll bar takes. 0 with no bar, or with a bar over the page. */
const bar = (page: Page): Promise<number> =>
  page.evaluate(() => innerWidth - document.documentElement.clientWidth);

/** How far the page scrolls, across then down, and the width its scroll bar takes. */
const overflow = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const root = document.documentElement;
    return [
      root.scrollWidth - root.clientWidth,
      root.scrollHeight - root.clientHeight,
      innerWidth - root.clientWidth,
    ];
  });

const NO_SCROLL_BAR = [0, 0, 0];

/** Where the canvas of the game is: left, top, width, height. */
const canvas = (page: Page) =>
  page.evaluate(() => {
    const box = document.querySelector("#canvas-page")?.getBoundingClientRect();
    return [box?.x, box?.y, box?.width, box?.height];
  });

/** The game is told `wanted`, and the page has nothing to scroll. */
async function fits(page: Page, css: string, wanted: string, html = ""): Promise<void> {
  await load(page, css, html);
  const name = `${css} ${html}`;
  expect.soft(await size(page), name).toBe(wanted);
  expect.soft(await overflow(page), name).toEqual(NO_SCROLL_BAR);
}

/** The window changes: the game is told its new size once, and nothing in the next pictures. */
async function resized(page: Page, width: number, height: number): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    globalThis.__log = [];
  });
  await page.setViewportSize({ width, height });
  await expect.poll(async () => (await log(page)).includes("window")).toBe(true);
  await settle(page);
  return () => settle(page);
}

test("a page with no style fits the window", () =>
  inWindow(async (page) => {
    await fits(page, "", "384x284@1");
    expect.soft(await canvas(page)).toEqual([8, 8, 384, 284]);

    // A written height stays: this page scrolls, and its scroll bar takes a part of the width.
    await load(page, "html, body { height: 100% }");
    expect(await size(page)).toBe(`${384 - (await bar(page))}x300@1`);
  }));

test("margins of body are taken off the height", () =>
  inWindow(async (page) => {
    await fits(page, "body { margin-top: 10px; margin-bottom: 30px }", "384x260@1");
    await fits(page, "body { margin: 7.5px }", "385x285@1");
    // A part of a pixel is rounded down: 300 - 8 - 7.25.
    await fits(page, "body { margin-bottom: 7.25px }", "384x284@1");
    await fits(page, "body { margin: 0 }", "400x300@1");
    // The margins of a first child go through `body`, and move it lower.
    await fits(page, "", "384x262@1", '<h1 style="margin: 30px 0">Score</h1>');

    // Margins larger than the window: 0, never a negative height.
    await load(page, "body { margin-top: 200px; margin-bottom: 200px }");
    expect(await size(page)).toBe(`${384 - (await bar(page))}x0@1`);
  }));

test("padding stays and border comes off", () =>
  inWindow(async (page) => {
    // The layers cover the padding of `body`: the game fills it too.
    await fits(page, "body { padding: 20px }", "384x284@1");
    expect.soft(await canvas(page)).toEqual([8, 8, 384, 284]);
    await fits(page, "body { border: 5px solid }", "374x274@1");
    expect(await canvas(page)).toEqual([13, 13, 374, 274]);
  }));

test("the box of html is taken off too", () =>
  inWindow(async (page) => {
    await fits(page, "html { margin: 20px } body { margin: 0 }", "360x260@1");
    await fits(page, "html { margin: 20px }", "344x244@1");
    await fits(page, "html { padding: 6px; border: 4px solid }", "364x264@1");
  }));

test("shrink then grow gives one call each", () =>
  inWindow(async (page) => {
    await fits(page, "", "384x284@1");
    for (const [width, height, wanted] of [
      [300, 200, "284x184@1"],
      [500, 400, "484x384@1"],
      [400, 300, "384x284@1"],
    ] as const) {
      const later = await resized(page, width, height);
      expect.soft(await told(page), wanted).toEqual([wanted]);
      await later();
      expect.soft(await told(page), wanted).toEqual([wanted]);
      expect.soft(await overflow(page), wanted).toEqual(NO_SCROLL_BAR);
    }
  }));

test("a scrolled page gets the same height", () =>
  inWindow(async (page) => {
    await page.setViewportSize({ width: 500, height: 400 });
    await load(page, "", '<div style="height: 3000px"></div>');
    await page.evaluate(() => window.scrollTo(0, 1000));
    await settle(page);
    await resized(page, 400, 300);
    expect(await page.evaluate(() => window.scrollY)).toBe(1000);
    expect(await told(page)).toEqual([`${384 - (await bar(page))}x284@1`]);
  }));
