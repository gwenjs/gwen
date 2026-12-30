/**
 * A release build served over http, in a real browser: the game starts with the small glue, and
 * the binary of another build is refused.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { openApp, waitFrames, type App } from "./support";

const CORE = fileURLToPath(new URL("../../../core/", import.meta.url));

const VARIANTS = [
  { variant: "light", modules: [], other: "tests/fixtures/wasm/light-count-entities-f64" },
  { variant: "physics2d", modules: ["@gwenjs/physics2d"], other: "wasm/physics2d-dev" },
  { variant: "physics3d", modules: ["@gwenjs/physics3d"], other: "wasm/physics3d-dev" },
] as const;

/** A build needs a page, and `app-hmr` has none of its own. */
const PAGE =
  '<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>';

let app: App | undefined;

test.afterEach(async () => {
  await app?.close();
  app = undefined;
});

const binary = (folder: string): Buffer => readFileSync(`${CORE}${folder}/gwen_core_bg.wasm`);

/** The build id a binary holds, the same as the one of its glue. */
function buildId(bytes: Buffer): string {
  const module = new WebAssembly.Module(new Uint8Array(bytes));
  const [section] = WebAssembly.Module.customSections(module, "gwen.build");
  return new TextDecoder().decode(section);
}

for (const { variant, modules, other } of VARIANTS) {
  test.describe(variant, () => {
    test("a release build ships the small glue and refuses the binary of another build", async ({
      page,
    }) => {
      app = await openApp({ built: true, modules, files: { "index.html": PAGE } });
      const own = binary(`wasm/${variant}`);
      const scripts: Promise<string>[] = [];
      const fetched: { url: string; own: Promise<boolean> }[] = [];
      page.on("response", (response) => {
        const path = new URL(response.url()).pathname;
        if (path.endsWith(".js")) scripts.push(response.text());
        if (path.endsWith(".wasm")) {
          fetched.push({
            url: response.url(),
            own: response.body().then((body) => body.equals(own)),
          });
        }
      });

      await page.goto(app.url);
      await waitFrames(page);

      const code = (await Promise.all(scripts)).join("\n");
      expect({
        emptied: code.includes("rawExports:[]"),
        loader: code.includes("createGlue().init()"),
      }).toEqual({ emptied: true, loader: false });

      const matches = await Promise.all(fetched.map((each) => each.own));
      const core = fetched.find((_, index) => matches[index])?.url ?? "";
      const [folder, file = ""] = new URL(core).pathname.split("/").slice(1);
      expect(folder).toBe("assets");
      expect(file.startsWith("gwen_core_bg-") && file.endsWith(".wasm")).toBe(true);

      const swapped = binary(other);
      await page.route(core, (route) =>
        route.fulfill({ body: swapped, contentType: "application/wasm" }),
      );
      await page.reload();

      const fatal = page.locator("pre");
      await expect(fatal).toContainText("(CORE:WASM_GLUE_MISMATCH)");
      await expect(fatal).toContainText(`glue ${buildId(own)} (`);
      await expect(fatal).toContainText(`binary ${buildId(swapped)} (`);
      await expect(fatal).toContainText(
        "https://gwenjs.github.io/gwen/api/errors#core-wasm-glue-mismatch",
      );
    });
  });
}
