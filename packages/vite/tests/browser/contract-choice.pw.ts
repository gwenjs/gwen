/**
 * Two renderers and no choice in `contracts`, on a real dev server and a real browser: the game
 * plays while nothing imports `#gwen/visual`, and the import of a pre-bundled kit asks for one.
 */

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
const CANVAS = "contract-entry-canvas";

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** `gwen.config.ts` that lists both renderers, with `line` added. */
function config(line = ""): string {
  return [
    `import html from "${HTML}/module";`,
    `import canvas from "${CANVAS}/module";`,
    `export default { mainScene: "menu", modules: [html, canvas], ${line} };`,
    "",
  ].join("\n");
}

/** A scene that draws by itself: nothing imports the entry. */
const NO_IMPORT = [
  'import { defineScene, useSystem } from "@gwenjs/core/scene";',
  'import { defineSystem, onUpdate } from "@gwenjs/core/system";',
  'const Draw = defineSystem("Draw", () => {',
  "  onUpdate(() => {",
  '    globalThis.__drawn = "PLAYS";',
  "  });",
  "});",
  'export const menu = defineScene("menu", () => {',
  "  useSystem(Draw());",
  "});",
  "",
].join("\n");

/** The app with both renderers and the kit installed. `files` replace the ones of the fixture. */
async function openChoice(files: Readonly<Record<string, string>>): Promise<App> {
  const opened = openApp({
    fixture: "contract-entry",
    packages: [
      { name: KIT, from: join(PACKAGES, "kit") },
      { name: HTML, from: join(PACKAGES, "html") },
      { name: CANVAS, from: join(PACKAGES, "canvas") },
    ],
    files: { "gwen.config.ts": config(), ...files },
  });
  // Kept as soon as it starts: `afterEach` closes it even when the assertion times out.
  void opened.then(
    (each) => (app = each),
    () => {},
  );
  await expect(opened, "the server starts with no choice").resolves.toBeDefined();
  return opened;
}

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

test("unused clash plays", async ({ page }) => {
  app = await openChoice({ "src/scenes/menu.ts": NO_IMPORT });
  await page.goto(app.url);
  await expect.poll(() => drawn(page)).toBe("PLAYS");
  await expect(page.locator("vite-error-overlay")).toHaveCount(0);
});

test("first asks", async ({ page }) => {
  app = await openChoice({});
  const paths: string[] = [];
  page.on("request", (request) => paths.push(new URL(request.url()).pathname));
  await page.goto(app.url);

  const message = page.locator("vite-error-overlay .message-body");
  await expect(message).toContainText(
    `"contracts.visual" expected one module, chosen in gwen.config.ts: ` +
      `contracts: { visual: "${HTML}" }, received "${HTML}" and "${CANVAS}", ` +
      `which both implement "#gwen/visual", imported by node_modules/${KIT}/index.js`,
  );
  await expect(message).toContainText("gwen.config.ts):");
  await expect(message).not.toContainText(".vite/deps");
  await expect(message).not.toContainText("?v=");
  expect(paths).toContain(`/node_modules/.vite/deps/${KIT}.js`);

  app.edit("gwen.config.ts", () => config(`contracts: { visual: "${HTML}" },`));
  await expect.poll(() => drawn(page)).toBe("VISUAL-HTML:html");
});
