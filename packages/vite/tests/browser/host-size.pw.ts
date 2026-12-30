/** The size the renderers get is the one of the root of their game, not of `<html>`. */
import { chromium, expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/host-size-app/src/globals";

/** A page of an author, with a margin on `body`. */
let authored: App | undefined;
/** The page GWEN writes. */
let generated: App | undefined;
/** A page of an author with no style: `body` has a width and no height. */
let bare: App | undefined;

test.beforeAll(async () => {
  authored = await openApp({ fixture: "host-size-app" });
  generated = await openApp({ fixture: "host-size-app", without: ["index.html"] });
  bare = await openApp({
    fixture: "host-size-app",
    files: { "index.html": "<!doctype html><html><head></head><body></body></html>" },
  });
});

test.afterAll(async () => {
  await authored?.close();
  await generated?.close();
  await bare?.close();
  authored = undefined;
  generated = undefined;
  bare = undefined;
});

/** Loads the game, and waits for its first picture and the helpers of its scene. */
async function open(page: Page, app: App | undefined, query = ""): Promise<void> {
  await page.addInitScript(() => {
    globalThis.__log = [];
    // Before the listeners of the game: `window` says when the event of a resize comes.
    window.addEventListener("resize", () => globalThis.__log?.push("window"));
  });
  await page.goto(`${app?.url ?? ""}${query}`);
  await page.waitForFunction(
    () => globalThis.__games !== undefined && globalThis.__log?.includes("render page"),
  );
  await settle(page);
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

const log = (page: Page): Promise<string[]> => page.evaluate(() => [...(globalThis.__log ?? [])]);

const clearLog = (page: Page): Promise<void> =>
  page.evaluate(() => {
    globalThis.__log = [];
  });

/** What the renderer of `game` was told, without the name. */
const told = async (page: Page, game: string): Promise<string[]> =>
  (await log(page))
    .filter((line) => line.startsWith(`resize ${game} `))
    .map((line) => line.slice(`resize ${game} `.length));

const lastTold = async (page: Page, game: string): Promise<string | undefined> =>
  (await told(page, game)).at(-1);

const pixels = (page: Page, game: string) =>
  page.evaluate((id) => globalThis.__games?.pixels(id), game);

/** Adds `markup` to the body, then starts one game on each element of `ids`. */
async function games(page: Page, markup: string, ids: readonly string[], canvas?: "px") {
  await page.evaluate(
    async ({ html, each, sizing }) => {
      document.body.insertAdjacentHTML("beforeend", html);
      for (const id of each) await globalThis.__games?.open(id, sizing);
    },
    { html: markup, each: ids, sizing: canvas },
  );
  await settle(page);
}

const style = (page: Page, id: string, css: string): Promise<void> =>
  page.evaluate(
    ([each, text]) => {
      const element = document.getElementById(each ?? "");
      if (element !== null) element.style.cssText = text ?? "";
    },
    [id, css],
  );

test("body margin: sharp canvas", async ({ browser }) => {
  for (const density of [1, 2]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: density,
    });
    try {
      const page = await context.newPage();
      await open(page, authored);
      const seen = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>("#canvas-page");
        const shown = canvas?.getBoundingClientRect();
        return {
          client: `${document.body.clientWidth}x${document.body.clientHeight}`,
          shown: [shown?.width ?? 0, shown?.height ?? 0],
          drawn: [canvas?.width, canvas?.height],
        };
      });
      expect(seen.client).toBe("1200x640");
      expect(await lastTold(page, "page")).toBe(`${seen.client}@${density}`);
      expect(seen.drawn).toEqual(seen.shown.map((side) => side * density));
    } finally {
      await context.close();
    }
  }
});

test("two games, two sizes", async ({ page }) => {
  await open(page, authored);
  await games(
    page,
    '<div id="a" style="width:400px;height:300px"></div>' +
      '<div id="b" style="width:200px;height:150px"></div>',
    ["a", "b"],
  );
  expect(await lastTold(page, "a")).toBe("400x300@1");
  expect(await lastTold(page, "b")).toBe("200x150@1");
  expect(await pixels(page, "a")).toEqual([400, 300]);
  expect(await pixels(page, "b")).toEqual([200, 150]);

  await clearLog(page);
  await style(page, "a", "width:500px;height:300px");
  await settle(page);
  expect(await told(page, "a")).toEqual(["500x300@1"]);
  expect(await told(page, "b")).toEqual([]);
  expect(await pixels(page, "a")).toEqual([500, 300]);
  expect(await pixels(page, "b")).toEqual([200, 150]);

  await page.evaluate(() => globalThis.__games?.stop("a"));
  await clearLog(page);
  await style(page, "a", "width:600px;height:300px");
  await style(page, "b", "width:250px;height:150px");
  await settle(page);
  expect(await told(page, "a")).toEqual([]);
  expect(await told(page, "b")).toEqual(["250x150@1"]);
  expect(await pixels(page, "b")).toEqual([250, 150]);
});

test("one call per resize, before the picture", async ({ page }) => {
  await open(page, generated);
  const whole = () =>
    page.evaluate(() => {
      const root = document.documentElement;
      return `${root.clientWidth}x${root.clientHeight}@1`;
    });
  expect(await told(page, "page")).toEqual([await whole()]);

  await clearLog(page);
  await page.setViewportSize({ width: 800, height: 500 });
  await expect.poll(async () => (await log(page)).includes("window")).toBe(true);
  await settle(page);
  expect(await whole()).toBe("800x500@1");
  const lines = await log(page);
  // The call comes between the event of the window and the picture of that frame.
  expect(lines.slice(lines.indexOf("window") + 1)).toEqual([
    "resize page 800x500@1",
    "render page",
  ]);
  expect(await told(page, "page")).toEqual(["800x500@1"]);
});

test("density alone, twice", async ({ page }) => {
  await open(page, generated);
  const session = await page.context().newCDPSession(page);
  await clearLog(page);
  const wanted: string[] = [];
  for (const deviceScaleFactor of [2, 3]) {
    await session.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 720,
      deviceScaleFactor,
      mobile: false,
    });
    // A screen tells its media queries. The emulation alone does not: headless Chromium evaluates
    // them again when a preference changes.
    await page.emulateMedia({ colorScheme: deviceScaleFactor === 2 ? "dark" : "light" });
    wanted.push(`1280x720@${deviceScaleFactor}`);
    await expect.poll(() => told(page, "page")).toEqual(wanted);
  }
});

test("late or hidden root", async ({ page }) => {
  await open(page, authored);
  await games(page, '<div id="late"></div>', ["late"]);
  await clearLog(page);
  await page.addStyleTag({ content: "#late { width: 300px; height: 200px }" });
  await expect.poll(() => lastTold(page, "late")).toBe("300x200@1");
  expect(await pixels(page, "late")).toEqual([300, 200]);
  await style(page, "late", "display:none");
  await expect.poll(() => lastTold(page, "late")).toBe("0x0@1");
  await style(page, "late", "");
  await expect.poll(() => lastTold(page, "late")).toBe("300x200@1");
});

test("shrink gives one call, no loop", async ({ page }) => {
  await open(page, authored);
  await games(page, '<div id="loop" style="width:50vw;height:50vh"></div>', ["loop"], "px");
  expect(await lastTold(page, "loop")).toBe("640x360@1");
  await clearLog(page);
  await page.setViewportSize({ width: 800, height: 500 });
  await expect.poll(async () => (await told(page, "loop")).length).toBeGreaterThan(0);
  await settle(page);
  await settle(page);
  expect(await told(page, "loop")).toEqual(["400x250@1"]);
});

test("shrink of a body root with scrollbars on screen gives one call", async () => {
  // Playwright hides the scrollbars. A player sees them, and they take a part of the page.
  const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await open(page, generated, "?canvas=px");
    const bar = await page.evaluate(() => {
      const box = document.body.appendChild(document.createElement("div"));
      box.style.cssText = "width:100px;height:100px;overflow:scroll";
      const width = box.offsetWidth - box.clientWidth;
      box.remove();
      return width;
    });
    expect(bar).toBeGreaterThan(0);
    expect(await lastTold(page, "page")).toBe("1280x720@1");

    // The canvas keeps its 1280 by 720 pixels until the call: wider and taller than the window.
    await clearLog(page);
    await page.setViewportSize({ width: 800, height: 500 });
    await expect.poll(async () => (await told(page, "page")).length).toBeGreaterThan(0);
    await settle(page);
    await settle(page);
    expect(await told(page, "page")).toEqual(["800x500@1"]);
    // The layer is where the render host put it.
    expect(
      await page.evaluate(
        () => document.querySelector<HTMLElement>("#canvas-page")?.style.position,
      ),
    ).toBe("absolute");
  } finally {
    await browser.close();
  }
});

test("body with no height keeps the page size", async ({ page }) => {
  await open(page, bare);
  expect(await page.evaluate(() => document.body.clientHeight)).toBe(0);
  // Side by side: the width of `body`, 8px of margin on each side, and the height of the page.
  expect(await told(page, "page")).toEqual(["1264x720@1"]);

  await clearLog(page);
  await page.setViewportSize({ width: 800, height: 500 });
  await expect.poll(async () => (await told(page, "page")).length).toBeGreaterThan(0);
  await settle(page);
  expect(await told(page, "page")).toEqual(["784x500@1"]);

  await clearLog(page);
  await page.addStyleTag({ content: "body { height: 200px }" });
  await expect.poll(() => told(page, "page")).toEqual(["784x200@1"]);
});
