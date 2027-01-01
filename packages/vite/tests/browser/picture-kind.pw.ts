/** `isSvgPicture` on pictures that `pictureOf` loaded, in Chromium, Firefox and WebKit. */
import { chromium, expect, firefox, test, webkit, type Browser, type Page } from "@playwright/test";
import type { Plugin } from "vite";
import { openApp, type App } from "./support";
import type {} from "../fixtures/pictures-app/src/globals";

/** It says its size: `pictureOf` repairs nothing, and `src` stays the url. */
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>';
/** One pixel. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const asSvg = { type: "image/svg+xml", body: Buffer.from(SVG) };
const asPng = { type: "image/png", body: Buffer.from(PNG, "base64") };
const FILES = new Map([
  ["/pictures/badge.svg", asSvg],
  ["/pictures/badge.png", asPng],
  ["/pictures/vector", asSvg],
  ["/pictures/hashed", asSvg],
  ["/pictures/bitmap", asPng],
  ["/pictures/hero.png", asPng],
]);

/** Served by the dev server itself, so each browser names its own resource entries. */
const served: Plugin = {
  name: "picture-kinds",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const file = FILES.get(new URL(request.url ?? "/", "http://game.test").pathname);
      if (file === undefined) return next();
      response.setHeader("content-type", file.type);
      response.end(file.body);
    });
  },
};

const browsers: { readonly name: string; readonly browser: Browser; readonly page: Page }[] = [];
let app: App | undefined;

test.beforeAll(async () => {
  app = await openApp({ fixture: "pictures-app", extraPlugins: [served] });
  for (const [name, type] of Object.entries({ chromium, firefox, webkit })) {
    const browser = await type.launch();
    browsers.push({ name, browser, page: await browser.newPage() });
  }
});

test.afterAll(async () => {
  try {
    await Promise.all(browsers.splice(0).map(({ browser }) => browser.close()));
  } finally {
    await app?.close();
  }
});

/** What `pictureOf` loads of `url`, and what `isSvgPicture` says of it. */
function said(page: Page, url: string) {
  return page.evaluate(async (path) => {
    const game = globalThis.__pictures;
    const picture = game?.ask(path);
    await picture?.ready;
    const image = picture?.source;
    if (image === undefined) return undefined;
    return {
      size: `${image.naturalWidth}x${image.naturalHeight}`,
      svg: game?.isSvgPicture?.(image),
    };
  }, url);
}

/** The same steps in the three browsers, each on a page of its own. */
async function inEach(steps: (name: string, page: Page) => Promise<void>): Promise<void> {
  await Promise.all(
    browsers.map(async ({ name, page }) => {
      await page.goto(app?.url ?? "");
      await expect.poll(() => page.evaluate(() => !!globalThis.__pictures)).toBe(true);
      await steps(name, page);
    }),
  );
}

test("an svg picture is said in three browsers", async () => {
  await inEach(async (name, page) => {
    // Safari gives no kind: an address with no extension cannot be said.
    const byKind = name !== "webkit";
    const rows = [
      ["/pictures/badge.svg", true],
      ["/pictures/badge.svg?v=1", true],
      ["/pictures/badge.svg#a", true],
      [`data:image/svg+xml,${encodeURIComponent(SVG)}`, true],
      ["/pictures/vector", byKind],
      // Loaded with its hash only.
      ["/pictures/hashed#a", byKind],
    ] as const;
    for (const [url, svg] of rows) {
      expect(await said(page, url), `${name} ${url}`).toEqual({ size: "40x20", svg });
    }
  });
});

test("another picture is not an svg in three browsers", async () => {
  await inEach(async (name, page) => {
    const blob = await page.evaluate(
      (text) => URL.createObjectURL(new Blob([text], { type: "image/svg+xml" })),
      SVG,
    );
    const rows = [
      ["/pictures/badge.png", "1x1"],
      ["/pictures/bitmap", "1x1"],
      [`data:image/png;base64,${PNG}`, "1x1"],
      [blob, "40x20"],
    ] as const;
    for (const [url, size] of rows) {
      expect(await said(page, url), `${name} ${url}`).toEqual({ size, svg: false });
    }
  });
});
