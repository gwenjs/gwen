/**
 * @file `gwen dev` with a rule of a kit (#2067): a wrong level is on the page, and goes once the
 * file is saved right. The public `gwen()`, a real server, a real browser.
 */
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { openApp, type App } from "./support";
import type {} from "../fixtures/store-hmr-app/src/globals";

const KIT = fileURLToPath(new URL("../fixtures/constant-calls/kit", import.meta.url));
const SCENE = "src/scenes/main.ts";

const CONFIG = `import { defineConfig } from "@gwenjs/app";
import kit from "block-kit/module";

export default defineConfig({ mainScene: "main", modules: [kit] });
`;

const LEVEL = `import { defineScene } from "@gwenjs/core/scene";
import { block } from "block-kit";

export const Main = defineScene("main", () => {
  block({ w: 4, h: 0 });
  globalThis.__storeScene = "played";
});
`;

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

test("a wrong level shows until fixed", async ({ page }) => {
  app = await openApp({
    fixture: "store-hmr-app",
    packages: [{ name: "block-kit", from: KIT }],
    files: { "gwen.config.ts": CONFIG, [SCENE]: LEVEL },
  });
  await page.goto(app.url);
  const overlay = page.locator("vite-error-overlay");
  await expect(overlay).toContainText("A block has `h: 0`.");
  await expect(overlay).toContainText("src/scenes/main.ts:5:");

  app.edit(SCENE, (text) => text.replace("h: 0", "h: 1"));

  await expect(overlay).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => globalThis.__storeScene)).toBe("played");
});
