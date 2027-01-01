/** A scene made by a function of a kit reloads on a save as one of `defineScene` does (#2068). */
import { expect, test } from "@playwright/test";
import { kitFiles } from "../definer-kit";
import { consoleLines, countLoads, loads, openApp, waitFrames, type App } from "./support";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const LEVEL = `import { onEnter } from "@gwenjs/core/scene";
import { defineLevel } from "acme-kit";

export const level = defineLevel("level", () => {
  onEnter(() => {
    globalThis.__levelEnter = "v1";
  });
});
`;

test("definer scene reloads", async ({ page }) => {
  const failure = await openApp({
    modules: ["acme-kit"],
    files: { ...kitFiles("node_modules/acme-kit"), "src/scenes/level.ts": LEVEL },
  }).then(
    (opened) => {
      app = opened;
      return undefined;
    },
    (error: unknown) => String(error),
  );
  expect(failure).toBeUndefined();
  const lines = consoleLines(page);
  await countLoads(page);
  await page.goto(app?.url ?? "");
  await waitFrames(page);

  app?.edit("src/scenes/level.ts", (text) => text.replace('"v1"', '"v2"'));
  await expect.poll(() => lines.some((line) => line.includes("applied scene level"))).toBe(true);
  await page.evaluate(() => {
    window.__go?.();
  });

  await expect.poll(() => page.evaluate(() => globalThis.__levelEnter)).toBe("v2");
  expect(await loads(page)).toBe(1);
});
