import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { openApp, type App } from "./support";

declare global {
  var __drawn: string | undefined;
  var __htmlStateCopies: number | undefined;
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

/** `gwen.config.ts` that lists the providers by package, and picks `visual` when given. */
function config(providers: readonly string[], visual?: string): string {
  const imports = providers.map((name, index) => `import module${index} from "${name}/module";\n`);
  const listed = providers.map((_, index) => `module${index}`).join(", ");
  const choice = visual === undefined ? "" : ` contracts: { visual: "${visual}" },`;
  return `${imports.join("")}export default { mainScene: "menu", modules: [${listed}],${choice} };\n`;
}

/** The app that draws through the kit, with the kit installed and both providers. */
function openEntry(gwenConfig: string, linked: boolean): Promise<App> {
  return openApp({
    fixture: "contract-entry",
    packages: [
      { name: KIT, from: join(PACKAGES, "kit") },
      { name: HTML, from: join(PACKAGES, "html"), linked },
      { name: CANVAS, from: join(PACKAGES, "canvas"), linked },
    ],
    files: { "gwen.config.ts": gwenConfig },
  });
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

/** The paths the page asks the server for. */
function requested(page: Page): string[] {
  const paths: string[] = [];
  page.on("request", (request) => paths.push(new URL(request.url()).pathname));
  return paths;
}

for (const [title, linked] of [
  ["one copy, installed", false],
  ["one copy, linked", true],
] as const) {
  test(title, async ({ page }) => {
    app = await openEntry(config([HTML]), linked);
    const paths = requested(page);
    await page.goto(app.url);
    // The state the plugin of the provider set, read through the entry the pre-bundled kit imports.
    await expect.poll(() => drawn(page)).toBe("VISUAL-HTML:html");
    expect(await page.evaluate(() => globalThis.__htmlStateCopies)).toBe(1);
    expect(paths).toContain(`/node_modules/.vite/deps/${KIT}.js`);
  });
}

test("restart relinks", async ({ page }) => {
  const opened = openEntry(config([HTML, CANVAS], HTML), false).then((each) => (app = each));
  await expect(opened, "the server starts with the choice").resolves.toBeDefined();
  app = await opened;
  await page.goto(app.url);
  await expect.poll(() => drawn(page)).toBe("VISUAL-HTML:html");
  app.edit("gwen.config.ts", () => config([HTML, CANVAS], CANVAS));
  await expect.poll(() => drawn(page)).toBe("VISUAL-CANVAS:canvas");
  // Back to the first choice: the browser may hold the pre-bundled kit of the second one.
  app.edit("gwen.config.ts", () => config([HTML, CANVAS], HTML));
  await expect.poll(() => drawn(page)).toBe("VISUAL-HTML:html");
});
