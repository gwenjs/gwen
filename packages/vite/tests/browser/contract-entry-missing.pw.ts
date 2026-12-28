import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";

declare global {
  var __drawn: string | undefined;
}

const PACKAGES = fileURLToPath(new URL("../fixtures/contract-entry/", import.meta.url));
const KIT = "contract-entry-kit";
const HTML = "contract-entry-html";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const NO_MODULE = 'export default { mainScene: "menu", modules: [] };\n';
const HTML_MODULE = `import html from "${HTML}/module";\nexport default { mainScene: "menu", modules: [html] };\n`;

/** What the last frame drew. A reload destroys the context mid-read: the caller polls again. */
async function drawn(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => globalThis.__drawn ?? "");
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes("Execution context was destroyed")) {
      return "";
    }
    throw error;
  }
}

test("missing entry, then the listed module draws", async ({ page }) => {
  app = await openApp({
    fixture: "contract-entry",
    packages: [
      { name: KIT, from: join(PACKAGES, "kit") },
      { name: HTML, from: join(PACKAGES, "html") },
    ],
    files: { "gwen.config.ts": NO_MODULE },
  });
  await page.goto(app.url);

  // The message of the error only: the overlay names the served file beside it.
  const message = page.locator("vite-error-overlay .message-body");
  await expect(message).toContainText(
    `"#gwen/visual", imported by node_modules/${KIT}/index.js, has no implementation. ` +
      'List in "modules" of gwen.config.ts a module that implements it.',
  );
  await expect(message).not.toContainText(".vite/deps");
  await expect(message).not.toContainText("?v=");

  app.edit("gwen.config.ts", () => HTML_MODULE);
  await expect.poll(() => drawn(page)).toBe("VISUAL-HTML:html");
});
