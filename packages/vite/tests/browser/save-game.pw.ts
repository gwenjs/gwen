/** A game with a store and `useSave`, and no storage plugin, in a real browser. */
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App, type AppOptions } from "./support";
import type {} from "../fixtures/save-game-app/src/globals";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** The scene ran: it gave the store, the save and whether the default storage is there. */
async function ready(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => globalThis.__game !== undefined)).toBe(true);
}

async function open(page: Page, options: AppOptions = {}): Promise<void> {
  app = await openApp({ ...options, fixture: "save-game-app" });
  await page.goto(app.url);
  await ready(page);
}

async function reload(page: Page): Promise<void> {
  await page.reload();
  await ready(page);
}

/** Sets the score and writes. Gives `"written"`, or what the write rejected with. */
const writeScore = (page: Page, score: number) =>
  page.evaluate(async (value) => {
    const game = globalThis.__game;
    if (game === undefined) return "no game";
    game.run.score = value;
    try {
      await game.save.write();
      return "written";
    } catch (error) {
      return error instanceof DOMException ? error.name : String(error);
    }
  }, score);

/** Loads the save: the result, and the score in the object `useStore` gave. */
const loadScore = (page: Page) =>
  page.evaluate(async () => {
    const result = await globalThis.__game?.save.load();
    return { result, score: globalThis.__game?.run.score };
  });

const scoreNow = (page: Page) => page.evaluate(() => globalThis.__game?.run.score);

test("a score is loaded after a reload", async ({ page }) => {
  await open(page);
  expect(await writeScore(page, 5)).toBe("written");

  await reload(page);

  expect(await scoreNow(page)).toBe(0);
  expect(await loadScore(page)).toEqual({ result: { ok: true }, score: 5 });
});

test("an aborted write keeps the last good score", async ({ page }) => {
  await open(page);
  expect(await writeScore(page, 5)).toBe("written");
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key);
      this.transaction.abort();
      return request;
    };
  });
  expect(await writeScore(page, 9)).toBe("AbortError");

  await reload(page);

  expect(await loadScore(page)).toEqual({ result: { ok: true }, score: 5 });
});

test("a game's own storage wins over the default", async ({ page }) => {
  await open(page, { plugins: [{ src: "/src/own-storage.ts", export: "OwnStoragePlugin" }] });
  expect(await page.evaluate(() => globalThis.__game?.hasDefault)).toBe(true);
  expect(await writeScore(page, 5)).toBe("written");
  const own = await page.evaluate(() => localStorage.getItem("own:main"));
  expect(own).toContain('"score":5');

  await reload(page);

  expect(await loadScore(page)).toEqual({ result: { ok: true }, score: 5 });
  expect(await page.evaluate(async () => (await indexedDB.databases()).length)).toBe(0);
});
