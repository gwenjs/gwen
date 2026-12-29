/** A layer of a negative order: over the background of its container, under the other layers. */
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";

declare global {
  var __openLayers: (container: HTMLElement) => Promise<void>;
}

/** The layer of order -1 of the fixture, painted red all over. */
const UNDER = "under:paint";
const RED = "255,0,0";
const GREEN = "0,255,0";
const YELLOW = "255,255,0";
/** The background of the page or of the container: blue. */
const BACKGROUND = "background: rgb(0, 0, 255)";

let app: App | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "page-size-app" });
});

test.afterAll(async () => {
  await app?.close();
  app = undefined;
});

const under = (page: Page) => page.locator(`[data-gwen-layer="${UNDER}"]`);

/** The default container, `document.body`, on a page with a background. */
async function openOnBody(page: Page, kind: "under" | "stack"): Promise<void> {
  await page.goto(`${app?.url ?? ""}?layer=${kind}`);
  await page.addStyleTag({ content: `html, body { ${BACKGROUND} }` });
  await under(page).waitFor({ state: "attached" });
}

/** A container `div` with a background, on a page with none. */
async function openOnStage(page: Page): Promise<void> {
  await page.goto(app?.url ?? "");
  await page.waitForFunction(() => typeof globalThis.__openLayers === "function");
  await page.evaluate(async (background) => {
    const stage = document.createElement("div");
    stage.id = "stage";
    stage.style.cssText = `width: 400px; height: 300px; ${background}`;
    document.body.append(stage);
    await globalThis.__openLayers(stage);
  }, BACKGROUND);
  await under(page).waitFor({ state: "attached" });
}

/** The `r,g,b` of the painted page at `x`, `y`, read from a screenshot. */
async function pixel(page: Page, x: number, y: number): Promise<string> {
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ({ data, left, top }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context?.drawImage(image, 0, 0);
      return context?.getImageData(left, top, 1, 1).data.slice(0, 3).join(",") ?? "";
    },
    { data: png, left: x, top: y },
  );
}

async function middle(page: Page): Promise<{ x: number; y: number }> {
  const box = await under(page).boundingBox();
  return {
    x: Math.floor((box?.x ?? 0) + (box?.width ?? 0) / 2),
    y: Math.floor((box?.y ?? 0) + (box?.height ?? 0) / 2),
  };
}

/** The event target of a click at the middle of the layer of order -1. */
async function clickMiddle(page: Page): Promise<string> {
  await page.evaluate(() => {
    document.addEventListener("click", ({ target }) => {
      if (!(target instanceof Element)) return;
      const layer = target.getAttribute("data-gwen-layer");
      document.documentElement.dataset["clicked"] = layer ?? (target.id || target.tagName);
    });
  });
  const { x, y } = await middle(page);
  await page.mouse.click(x, y);
  return page.evaluate(() => document.documentElement.dataset["clicked"] ?? "");
}

test("a negative order layer paints over the background of the page", async ({ page }) => {
  await openOnBody(page, "under");
  const { x, y } = await middle(page);
  expect(await pixel(page, x, y)).toBe(RED);
});

test("a negative order layer paints over the background of its container", async ({ page }) => {
  await openOnStage(page);
  const { x, y } = await middle(page);
  expect(await pixel(page, x, y)).toBe(RED);
});

test("a click reaches the negative order layer", async ({ page, context }) => {
  await openOnBody(page, "under");
  expect.soft(await clickMiddle(page), "default container").toBe(UNDER);
  const other = await context.newPage();
  await openOnStage(other);
  expect.soft(await clickMiddle(other), "container div").toBe(UNDER);
});

test("higher orders stay over the negative order layer", async ({ page }) => {
  await openOnBody(page, "stack");
  // Squares of 100px at the top: order 0 from x 0, order 1 from x 200. Between them, order -1.
  await page.locator('[data-gwen-layer="above:paint"]').waitFor({ state: "attached" });
  expect(await pixel(page, 50, 50), "order 0").toBe(GREEN);
  expect(await pixel(page, 250, 50), "order 1").toBe(YELLOW);
  expect(await pixel(page, 150, 50), "beside them").toBe(RED);
});
