/** `clockPage` on a real build: it runs each case with the sprite function of the fixture. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { openApp, type App } from "./support";

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/clock-app");
const RENDERER = folder("../fixtures/drawing-app/src/renderer.ts");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");
const PACKAGE = folder("../../../plugin-conformance");

/** Every file of `root`, by path from it. */
const filesOf = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));

const MAIN =
  `import { defineScene } from "@gwenjs/core/scene";\n` +
  `import { clockPage } from "@gwenjs/plugin-conformance/clock-page";\n` +
  `import { useSprite } from "../sprite";\n` +
  `export const Main = defineScene("main", clockPage(useSprite));\n`;

/** The `clock-app` fixture and the renderer of the drawing suite, with the package installed. */
function openClockApp(): Promise<App> {
  expect(existsSync(join(PACKAGE, "dist/clock-page.js")), "dist/clock-page.js is built").toBe(true);
  const fixture = filesOf(FIXTURE).map(
    (file) => [file, readFileSync(join(FIXTURE, file), "utf8")] as const,
  );
  return openApp({
    without: filesOf(HMR_SOURCES).map((file) => join("src", file)),
    files: {
      ...Object.fromEntries(fixture),
      "src/renderer.ts": readFileSync(RENDERER, "utf8"),
      "src/scenes/main.ts": MAIN,
    },
    packages: [{ name: "@gwenjs/plugin-conformance", from: PACKAGE, linked: true }],
    built: true,
  });
}

let app: App | undefined;

test.afterAll(async () => {
  await app?.close();
});

test("the clock page runs each case", async ({ page }) => {
  app = await openClockApp();
  const errors: string[] = [];
  page.on("console", (line) => line.type() === "error" && errors.push(line.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(app.url);
  await page.waitForFunction(() => "__gwenClock" in globalThis);
  const ask = (name: string): Promise<unknown> =>
    page.evaluate(`globalThis.__gwenClock(${JSON.stringify(name)})`);
  // The least and the most game time of each case.
  const cases = [
    ["speed-1", 1.825, 1.925],
    ["speed-half", 0.825, 0.925],
    ["speed-0", 0, 0],
  ] as const;
  // Twice in a row: the second run starts from the stopped time of the first.
  for (const [name, least, most] of [...cases, ...cases]) {
    const seconds = await ask(name);
    expect(seconds, name).toBeGreaterThanOrEqual(least);
    expect(seconds, name).toBeLessThanOrEqual(most);
  }
  expect(await ask("nothing")).toBe(false);
  expect(errors).toEqual([]);
});
