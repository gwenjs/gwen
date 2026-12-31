/** A dev server started with `NODE_ENV=production`: a save still reaches the page. */

import { expect, test, type Page } from "@playwright/test";
import { consoleLines, countLoads, loads, openApp, type App } from "./support";
import type {} from "../fixtures/store-hmr-app/src/globals";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** Runs `body` on the app, on screen, served and saved while `NODE_ENV` is `production`. */
async function inProduction(
  page: Page,
  body: (opened: App, lines: string[]) => Promise<void>,
): Promise<void> {
  const previous = process.env["NODE_ENV"];
  try {
    process.env["NODE_ENV"] = "production";
    const opened = await openApp({ fixture: "store-hmr-app" });
    app = opened;
    await countLoads(page);
    const lines = consoleLines(page);
    await page.goto(opened.url);
    await expect.poll(() => page.evaluate(() => globalThis.__storeSystem)).toBe("v1");
    await body(opened, lines);
  } finally {
    if (previous === undefined) delete process.env["NODE_ENV"];
    else process.env["NODE_ENV"] = previous;
  }
}

const save = (opened: App, file: string): void => {
  opened.edit(file, (text) => text.replace('"v1"', '"v2"'));
};

const applied = (lines: readonly string[]): string[] =>
  lines.filter((line) => line.includes("[GWEN HMR] applied"));

/** The console and the terminal both hold the line. The terminal one arrives through the socket. */
async function printed(opened: App, lines: readonly string[], line: string): Promise<void> {
  const held = expect.arrayContaining([expect.stringContaining(`[GWEN HMR] applied ${line}`)]);
  await expect.poll(() => applied(lines), "console").toEqual(held);
  await expect.poll(() => applied(opened.terminal), "terminal").toEqual(held);
}

test("with NODE_ENV=production a saved scene and a saved system are on screen", async ({
  page,
}) => {
  await inProduction(page, async (opened) => {
    save(opened, "src/scenes/main.ts");
    await expect.poll(() => page.evaluate(() => globalThis.__storeScene)).toBe("v2");
    save(opened, "src/systems/watch.ts");
    await expect.poll(() => page.evaluate(() => globalThis.__storeSystem)).toBe("v2");
    expect(await loads(page)).toBe(1);
  });
});

test("with NODE_ENV=production every applied line counts one engine", async ({ page }) => {
  await inProduction(page, async (opened, lines) => {
    save(opened, "src/scenes/main.ts");
    await printed(opened, lines, "scene main (1)");
    save(opened, "src/systems/watch.ts");
    await printed(opened, lines, "system Watch (1)");
    const none = (line: string): boolean => line.includes("(0)");
    expect(applied(lines).filter(none), "console").toEqual([]);
    expect(applied(opened.terminal).filter(none), "terminal").toEqual([]);
  });
});
