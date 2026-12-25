/** The collider overlay over a game with physics2d and a moved, zoomed camera, read by its pixels. */
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/collider-overlay-app/src/globals";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const CANVAS = 'canvas[data-gwen-layer^="gwen:collider-overlay"]';

/** Channels of one pixel of the overlay as bits: "001" blue, "010" green, "110" yellow, "101" magenta. */
const hues = (page: Page, points: [number, number][]) =>
  page.evaluate(
    ([selector, read]) => {
      const context = document.querySelector<HTMLCanvasElement>(selector)?.getContext("2d");
      return read.map(([x, y]) => {
        const [r = 0, g = 0, b = 0, a = 0] = context?.getImageData(x, y, 1, 1).data ?? [];
        return a < 128 ? "none" : [r, g, b].map((v) => (v > 180 ? "1" : "0")).join("");
      });
    },
    [CANVAS, points] as const,
  );

/** How many pixels of a part of the overlay are painted. */
const painted = (page: Page, area: [number, number, number, number]) =>
  page.evaluate(
    ([selector, [x, y, width, height]]) => {
      const context = document.querySelector<HTMLCanvasElement>(selector)?.getContext("2d");
      const data = context?.getImageData(x, y, width, height).data ?? [];
      let pixels = 0;
      for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) pixels += 1;
      return pixels;
    },
    [CANVAS, area] as const,
  );

/** The top of the falling ball now: its screen height and the pixel there, read in one task. */
const ballTop = (page: Page) =>
  page.evaluate((selector) => {
    const list = globalThis.__overlay?.engine.tryInject("physics2d:debug")?.colliders() ?? [];
    const ball = list.find((one) => one.state === "dynamic");
    if (ball === undefined) return { x: 0, y: 0, rgb: [0, 0, 0] };
    const x = Math.round(640 + (ball.x - 200) * 2);
    const y = Math.round(360 + (ball.y - 100) * 2) - 20;
    const context = document.querySelector<HTMLCanvasElement>(selector)?.getContext("2d");
    const data = context?.getImageData(x, y, 1, 1).data ?? [];
    return { x, y, rgb: [data[0], data[1], data[2]] };
  }, CANVAS);

/** The top edge of the static box, blue. */
const boxTop = (page: Page) => hues(page, [[440, 240]]);

async function open(page: Page): Promise<void> {
  const physics = { debug: true, gravity: { x: 0, y: 30 }, suspectWarnings: false };
  app = await openApp({
    fixture: "collider-overlay-app",
    modules: ["@gwenjs/physics2d"],
    moduleOptions: { "@gwenjs/physics2d": physics },
  });
  await page.goto(app.url);
  await expect.poll(() => page.evaluate(() => globalThis.__overlay !== undefined)).toBe(true);
}

test("moved and zoomed camera", async ({ page }) => {
  await open(page);
  const outlines: [number, number][] = [
    // Box: left, right, top, bottom.
    [400, 280],
    [480, 280],
    [440, 240],
    [440, 320],
    // Circle: left, right, top, bottom.
    [600, 280],
    [680, 280],
    [640, 240],
    [640, 320],
    // Capsule: top, bottom, left, right.
    [840, 210],
    [840, 350],
    [810, 280],
    [870, 280],
  ];
  await expect
    .poll(async () => (await hues(page, outlines)).filter((hue) => hue === "none"))
    .toEqual([]);
  // The sensor is dashed: each of its sides has paint somewhere along one dash and gap.
  for (const x of [1000, 1080]) {
    const side = Array.from({ length: 10 }, (_, i): [number, number] => [x, 275 + i]);
    expect(await hues(page, side)).toContain("101");
  }
  // Outlines, not fills.
  expect(
    await hues(page, [
      [440, 280],
      [640, 280],
      [840, 280],
    ]),
  ).toEqual(["none", "none", "none"]);
  // Where a camera at the origin with no zoom would draw the four shapes.
  expect(await painted(page, [600, 390, 500, 70])).toBe(0);
});

test("colours and dash", async ({ page }) => {
  await open(page);
  const shapes: [number, number][] = [
    [440, 240],
    [640, 240],
    [840, 210],
  ];
  await expect.poll(() => hues(page, shapes)).toEqual(["001", "110", "001"]);
  const edge = await hues(
    page,
    Array.from({ length: 79 }, (_, i): [number, number] => [1001 + i, 240]),
  );
  expect(edge.filter((hue) => hue === "101").length).toBeGreaterThan(20);
  expect(edge.filter((hue) => hue === "none").length).toBeGreaterThan(15);
  await page.evaluate(() => globalThis.__overlay?.drop());
  await expect.poll(async () => (await ballTop(page)).rgb).toEqual([0, 255, 0]);
});

test("falling body", async ({ page }) => {
  await open(page);
  await page.evaluate(() => globalThis.__overlay?.drop());
  await expect.poll(async () => (await ballTop(page)).rgb).toEqual([0, 255, 0]);
  const first = await ballTop(page);

  await expect.poll(async () => (await ballTop(page)).y).toBeGreaterThan(first.y + 40);

  const later = await ballTop(page);
  expect(later.rgb).toEqual([0, 255, 0]);
  expect(await hues(page, [[first.x, first.y]])).toEqual(["none"]);
});

test("a ray and its hit", async ({ page }) => {
  await open(page);
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
  await page.evaluate(() => globalThis.__overlay?.cast());
  // From (280, 280) to the left side of the box, at x = 400: the line, then an arm of the cross.
  await expect
    .poll(() =>
      hues(page, [
        [290, 280],
        [370, 280],
        [400, 277],
      ]),
    )
    .toEqual(["011", "011", "011"]);
  // Not past the box side.
  expect(await painted(page, [406, 270, 68, 20])).toBe(0);
  // The miss, from (640, 360) along (3, 4), reaches the bottom of the 720 px canvas.
  const edge = await hues(
    page,
    Array.from({ length: 9 }, (_, i): [number, number] => [904 + i, 718]),
  );
  expect(edge).toContain("011");
});

test("click goes through", async ({ page }) => {
  await open(page);
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
  await page.evaluate(() => {
    document.addEventListener("click", ({ target, clientX, clientY }) => {
      const id = target instanceof Element ? target.id : "";
      document.body.dataset["clicked"] = `${id} ${clientX},${clientY}`;
    });
  });
  // A drawn pixel of the box: the game element under the canvas is the target.
  await page.mouse.click(440, 240);
  expect(await page.evaluate(() => document.body.dataset["clicked"])).toBe("game 440,240");
});

test("F2 and toggle show and hide", async ({ page }) => {
  await open(page);
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
  await page.keyboard.press("F2");
  await expect.poll(() => boxTop(page)).toEqual(["none"]);
  await page.keyboard.press("F2");
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
  const toggle = () =>
    page.evaluate(() => globalThis.__overlay?.engine.tryInject("colliderOverlay")?.toggle());
  await toggle();
  await expect.poll(() => boxTop(page)).toEqual(["none"]);
  await toggle();
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
  await page.evaluate(() => document.body.appendChild(document.createElement("input")).focus());
  await page.keyboard.press("F2");
  // The key was handled when `press` returns: had it hidden the overlay, no pixel would come back.
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
});

test("polygon and polyline", async ({ page }) => {
  await open(page);
  // The turned polygon, yellow: the middle of each edge, the closing one (last to first) last.
  // Not turned, it would paint none of the three.
  await expect
    .poll(() =>
      hues(page, [
        [320, 600],
        [280, 650],
        [280, 570],
      ]),
    )
    .toEqual(["110", "110", "110"]);
  // The polyline, blue: the middle of each segment.
  await expect
    .poll(() =>
      hues(page, [
        [1000, 600],
        [1060, 640],
        [1120, 600],
      ]),
    )
    .toEqual(["001", "001", "001"]);
  // Where an edge from its last point to its first would be.
  expect(
    await hues(page, [
      [1020, 560],
      [1060, 560],
      [1100, 560],
    ]),
  ).toEqual(["none", "none", "none"]);
  // An outline, not a fill: inside the polygon.
  expect(await painted(page, [280, 590, 30, 30])).toBe(0);
});
