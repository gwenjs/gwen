/** Opens the drawing app, built, and runs the built `checkDrawing` on its page. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Browser } from "@playwright/test";
import { openApp, type App } from "./support";

export interface Finding {
  readonly code: string;
  readonly message: string;
  readonly hint: string;
}

interface Suite {
  readonly DRAWING_VIEWPORT: { readonly width: number; readonly height: number };
  checkDrawing(
    target: { evaluate(script: string): Promise<unknown>; screenshot(): Promise<Uint8Array> },
    options: { readonly density: number },
  ): Promise<readonly Finding[]>;
}

const folder = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const FIXTURE = folder("../fixtures/drawing-app");
const HMR_SOURCES = folder("../fixtures/app-hmr/src");
const PACKAGE = folder("../../../plugin-conformance");

const isSuite = (value: unknown): value is Suite =>
  typeof value === "object" &&
  value !== null &&
  "checkDrawing" in value &&
  "DRAWING_VIEWPORT" in value;

/** The built entry, as a game of Playwright imports it. */
async function suite(): Promise<Suite> {
  const built = new URL("../../../plugin-conformance/dist/drawing.js", import.meta.url).href;
  const module: unknown = await import(built).catch(() => undefined);
  expect(isSuite(module), "dist/drawing.js exports checkDrawing").toBe(true);
  if (!isSuite(module)) throw new Error(built);
  return module;
}

/** Every file of `root`, by path from it. */
const filesOf = (root: string): string[] =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));

const SCENE_IMPORT = `import { defineScene } from "@gwenjs/core/scene";\n`;

/** A scene that draws the page. */
const pageScene = (name: string, scene: string, options = ""): string =>
  SCENE_IMPORT +
  `import { drawingPage } from "@gwenjs/plugin-conformance/drawing-page";\n` +
  `import * as visual from "../renderer";\n` +
  `export const ${name} = defineScene("${scene}", drawingPage(visual)${options});\n`;

/** The scene under the page: as the guide writes it, not kept, or not there. */
export type Under = "kept" | "plain" | "none";

const under = (options?: string) => ({
  "src/scenes/under.ts": pageScene("Under", "drawing-under", options),
});
const UNDER = { kept: under(", { keepAlive: true }"), plain: under(), none: {} };

const SCENES = {
  "src/scenes/main.ts": pageScene("Main", "main"),
  "src/scenes/cover.ts":
    SCENE_IMPORT +
    `export const Cover = defineScene("drawing-cover", () => {}, { overlay: "modal" });\n`,
};

/** The `drawing-app` fixture over the sources of `app-hmr`, with the package installed. */
function openDrawingApp(scene: Under): Promise<App> {
  const page = join(PACKAGE, "dist/drawing-page.js");
  expect(existsSync(page), "dist/drawing-page.js is built").toBe(true);
  const fixture = filesOf(FIXTURE).map(
    (file) => [file, readFileSync(join(FIXTURE, file), "utf8")] as const,
  );
  return openApp({
    without: filesOf(HMR_SOURCES).map((file) => join("src", file)),
    files: { ...Object.fromEntries(fixture), ...SCENES, ...UNDER[scene] },
    packages: [{ name: "@gwenjs/plugin-conformance", from: PACKAGE, linked: true }],
    built: true,
  });
}

const apps = new Map<Under, Promise<App>>();

export async function closeDrawingApp(): Promise<void> {
  const open = [...apps.values()];
  apps.clear();
  for (const app of open) await (await app).close();
}

export interface Run {
  readonly fault?: string;
  /** Default "kept". */
  readonly under?: Under;
  readonly density?: number;
  /** The scale of the browser, when it is not the density asked for. */
  readonly scale?: number;
  readonly viewport?: { readonly width: number; readonly height: number };
  /** A page that is not the game. */
  readonly html?: string;
  /** The Content-Security-Policy the game is served with. */
  readonly csp?: string;
  /** Gets the lines the page prints as errors, and what it throws and does not catch. */
  readonly errors?: string[];
}

/** The findings of `checkDrawing` on one page of the app. */
export async function check(browser: Browser, run: Run = {}): Promise<readonly Finding[]> {
  const { checkDrawing, DRAWING_VIEWPORT } = await suite();
  const {
    under: scene = "kept",
    fault,
    density = 1,
    scale = density,
    viewport = DRAWING_VIEWPORT,
    html,
    csp,
    errors,
  } = run;
  const app = apps.get(scene) ?? openDrawingApp(scene);
  apps.set(scene, app);
  const { url } = await app;
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale });
  try {
    const page = await context.newPage();
    page.on("console", (line) => line.type() === "error" && errors?.push(line.text()));
    page.on("pageerror", (error) => errors?.push(error.message));
    if (csp !== undefined) {
      await page.route("**/*", async (route) => {
        if (route.request().resourceType() !== "document") return route.continue();
        const response = await route.fetch();
        const headers = { ...response.headers(), "content-security-policy": csp };
        await route.fulfill({ response, headers });
      });
    }
    if (html !== undefined) await page.setContent(html);
    else await page.goto(`${url}${fault === undefined ? "" : `?fault=${fault}`}`);
    return await checkDrawing(page, { density });
  } finally {
    await context.close();
  }
}

/** The case of each finding, or its whole message when it names none. */
export const failed = (findings: readonly Finding[]): string[] =>
  findings.map((finding) => /^case "([^"]+)"/.exec(finding.message)?.[1] ?? finding.message);
