/** A game with HTML layers only takes the size of its element before the browser paints it. */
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

type Options = { transition?: boolean; ofElement?: boolean; external?: boolean };

const run = (page: Page, count: number, width?: number): Promise<Laid[]> =>
  page.evaluate(
    ([pictures, to]) => globalThis.__html?.run("a", pictures ?? 0, to) ?? [],
    [count, width],
  );

/** Opens the game `a`, and waits until its first size report is in. */
async function open(page: Page, options: Options = {}): Promise<void> {
  await page.goto(app?.url ?? "");
  await page.waitForFunction(() => globalThis.__html !== undefined);
  await page.evaluate(async (own) => globalThis.__html?.open("a", own), options);
  await run(page, 20);
}

/** What a picture holds when the game has the width of its element. */
const followed = ({ element }: Laid): Laid => ({ element, given: element, screen: element });

/** Every picture of a transition from 400 to 640 has the width of the element. */
async function expectFollowed(page: Page, options: Options): Promise<void> {
  await open(page, { ...options, transition: true });
  // 60 pictures: more than the 300 ms of the transition.
  const pictures = await run(page, 60, 640);
  const between = pictures.filter(({ element }) => element > 400 && element < 640);
  expect(between.length).toBeGreaterThan(0);
  expect(pictures.at(-1)?.element).toBe(640);
  expect(pictures).toEqual(pictures.map(followed));
}

test("html only, first picture has the new size", async ({ page }) => {
  await open(page);
  const pictures = await run(page, 3, 640);
  expect(pictures[0]).toEqual({ element: 640, given: 640, screen: 640 });
});

test("html only, transition, default provider", async ({ page }) => {
  await expectFollowed(page, {});
});

test("html only, transition, element provider", async ({ page }) => {
  await expectFollowed(page, { ofElement: true });
});

test("html only, no advance, size reaches the game", async ({ page }) => {
  await open(page, { external: true });
  const pictures = await run(page, 5, 640);
  expect(pictures.at(-1)).toEqual({ element: 640, given: 640, screen: 640 });
});
