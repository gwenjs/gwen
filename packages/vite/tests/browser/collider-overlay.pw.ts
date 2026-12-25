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

/** How many pixels of a part of the overlay are painted, and whether the canvas is displayed. */
const painted = (page: Page, area?: [number, number, number, number]) =>
  page.evaluate(
    ([selector, part]) => {
      const canvas = document.querySelector<HTMLCanvasElement>(selector);
      const [x, y, width, height] = part ?? [0, 0, canvas?.width ?? 1, canvas?.height ?? 1];
      const data = canvas?.getContext("2d")?.getImageData(x, y, width, height).data ?? [];
      let pixels = 0;
      for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) pixels += 1;
      return { display: canvas?.style.display, pixels };
    },
    [CANVAS, area ?? null] as const,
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
  app = await openApp({ fixture: "collider-overlay-app" });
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
    // Sensor: left and right.
    [1000, 241],
    [1080, 241],
  ];
  await expect
    .poll(async () => (await hues(page, outlines)).filter((hue) => hue === "none"))
    .toEqual([]);
  // Outlines, not fills.
  expect(
    await hues(page, [
      [440, 280],
      [640, 280],
      [840, 280],
    ]),
  ).toEqual(["none", "none", "none"]);
  // Where a camera at the origin with no zoom would draw the four shapes.
  expect((await painted(page, [600, 390, 500, 70])).pixels).toBe(0);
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

test("F2 and toggle", async ({ page }) => {
  await open(page);
  const hidden = { display: "none", pixels: 0 };
  const toggle = (visible?: boolean) =>
    page.evaluate((next) => {
      globalThis.__overlay?.engine.tryInject("colliderOverlay")?.toggle(next ?? undefined);
    }, visible ?? null);
  await expect.poll(() => boxTop(page)).toEqual(["001"]);

  await page.keyboard.press("F2");
  await expect.poll(() => painted(page)).toEqual(hidden);
  await page.keyboard.press("F2");
  await expect.poll(() => boxTop(page)).toEqual(["001"]);
  await toggle();
  await expect.poll(() => painted(page)).toEqual(hidden);
  await toggle(true);
  await expect.poll(() => boxTop(page)).toEqual(["001"]);

  await page.evaluate(() => {
    document.getElementById("game")?.addEventListener("click", (event) => {
      document.body.dataset["clicked"] = `${event.clientX},${event.clientY}`;
    });
  });
  await page.mouse.click(440, 240);
  expect(await page.evaluate(() => document.body.dataset["clicked"])).toBe("440,240");
});
