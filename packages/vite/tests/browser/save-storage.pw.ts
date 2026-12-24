import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/save-storage-app/src/globals";

let app: App | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "save-storage-app" });
});

test.afterAll(async () => {
  await app?.close();
  app = undefined;
});

/** The page is loaded and the package gives it the storage. */
async function ready(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => globalThis.__loaded)).toBe(true);
  expect(await page.evaluate(() => typeof globalThis.__newStorage)).toBe("function");
}

async function open(page: Page): Promise<void> {
  await page.goto(app?.url ?? "");
  await ready(page);
}

async function reload(page: Page): Promise<void> {
  await page.reload();
  await ready(page);
}

async function secondTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await open(page);
  return page;
}

/** What a storage made now reads in `slot`. An empty slot comes back as `null`, never a text. */
const readNow = (page: Page, slot: string) =>
  page.evaluate(async (name) => {
    const text = await globalThis.__newStorage().read(name);
    return text === undefined ? null : text;
  }, slot);

test("a text is read back after a reload", async ({ page }) => {
  await open(page);
  await page.evaluate(() => globalThis.__newStorage().write("game", "level 3"));

  await reload(page);

  expect(await readNow(page, "game")).toBe("level 3");
});

test("an empty slot reads undefined", async ({ page }) => {
  await open(page);

  const found = await page.evaluate(async () => {
    const storage = globalThis.__newStorage();
    await storage.write("game", "text");
    return (await storage.read("never written")) === undefined;
  });

  expect(found).toBe(true);
});

test("remove empties one slot only", async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const storage = globalThis.__newStorage();
    await storage.write("first", "one");
    await storage.write("second", "two");
    await storage.remove("first");
  });

  expect(await readNow(page, "first")).toBeNull();
  expect(await readNow(page, "second")).toBe("two");
});

test("the empty string is a text", async ({ page }) => {
  await open(page);

  await page.evaluate(() => globalThis.__newStorage().write("game", ""));

  expect(await readNow(page, "game")).toBe("");
});

/**
 * Writes "bad" over "good" while the browser aborts the transaction: right after `put`, or once
 * the `put` request has succeeded. Gives the name of what the write rejected with.
 */
async function cutWrite(page: Page, when: "after put" | "after success"): Promise<string> {
  await page.evaluate(() => globalThis.__newStorage().write("game", "good"));
  return page.evaluate(async (moment) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key);
      if (moment === "after put") this.transaction.abort();
      else request.addEventListener("success", () => this.transaction.abort());
      return request;
    };
    try {
      await globalThis.__newStorage().write("game", "bad");
      return "written";
    } catch (error) {
      return error instanceof DOMException ? error.name : `not a DOMException: ${String(error)}`;
    }
  }, when);
}

test("a write cut after put leaves the last text", async ({ page }) => {
  await open(page);

  expect(await cutWrite(page, "after put")).toBe("AbortError");

  await reload(page);
  expect(await readNow(page, "game")).toBe("good");
});

test("an abort after request success rejects", async ({ page }) => {
  await open(page);

  expect(await cutWrite(page, "after success")).toBe("AbortError");

  await reload(page);
  expect(await readNow(page, "game")).toBe("good");
});

test("a page closed mid-write leaves a whole text", async ({ page, context }) => {
  const size = 16 * 1024 * 1024;
  await open(page);
  await page.evaluate(() => globalThis.__newStorage().write("game", "old"));

  const started = page.waitForEvent("console", (message) => message.text() === "put called");
  await page.evaluate((length) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key);
      console.log("put called");
      return request;
    };
    void globalThis.__newStorage().write("game", "n".repeat(length));
  }, size);
  await started;
  await page.close();

  const next = await secondTab(context);
  const found = await next.evaluate(async (length) => {
    const text = await globalThis.__newStorage().read("game");
    if (text === "old") return "old";
    return text === "n".repeat(length) ? "new" : `torn: ${text?.length}`;
  }, size);
  expect(["old", "new"]).toContain(found);
});

test("writes with no await keep the last one", async ({ page }) => {
  await open(page);

  const found = await page.evaluate(async () => {
    const storage = globalThis.__newStorage();
    const calls = [
      storage.write("game", "a"),
      storage.write("game", "b"),
      storage.write("game", "c"),
    ];
    const last = storage.read("game");
    const removed = storage.remove("game");
    const emptied = storage.read("game");
    const rewritten = storage.write("game", "d");
    const again = storage.read("game");
    await Promise.all([...calls, removed, rewritten]);
    return [await last, (await emptied) === undefined, await again];
  });

  expect(found).toEqual(["c", true, "d"]);
});

test("a refused open is not kept", async ({ page }) => {
  await open(page);
  await page.evaluate(() => globalThis.__newStorage().write("game", "first"));
  // No connection is left open in the page.
  await reload(page);

  const found = await page.evaluate(async () => {
    const [{ name = "" } = {}] = await indexedDB.databases();
    const done = (request: IDBOpenDBRequest) =>
      new Promise<IDBOpenDBRequest>((resolve, reject) => {
        request.onsuccess = () => resolve(request);
        request.onerror = () => reject(request.error);
      });
    // A database at a later version makes the browser refuse the open with a VersionError.
    await done(indexedDB.deleteDatabase(name));
    (await done(indexedDB.open(name, 1000))).result.close();
    const storage = globalThis.__newStorage();
    const refused = await storage.read("game").then(
      () => "read",
      (error: unknown) => (error instanceof DOMException ? error.name : String(error)),
    );
    await done(indexedDB.deleteDatabase(name));
    await storage.write("game", "next");
    return [refused, await storage.read("game")];
  });

  expect(found).toEqual(["VersionError", "next"]);
});

test("a second tab can delete the database", async ({ page, context }) => {
  await open(page);
  await page.evaluate(async () => {
    globalThis.__kept = globalThis.__newStorage();
    await globalThis.__kept.write("game", "one");
  });

  const other = await secondTab(context);
  const deleted = await other.evaluate(async () => {
    const [{ name = "" } = {}] = await indexedDB.databases();
    return new Promise<string>((resolve) => {
      const request = indexedDB.deleteDatabase(name);
      request.onblocked = () => resolve("blocked");
      request.onsuccess = () => resolve("deleted");
      request.onerror = () => resolve("error");
    });
  });
  expect(deleted).toBe("deleted");

  const next = await page.evaluate(async () => {
    const gone = (await globalThis.__kept?.read("game")) === undefined;
    await globalThis.__kept?.write("game", "two");
    return [gone, await globalThis.__kept?.read("game")];
  });
  expect(next).toEqual([true, "two"]);
});
