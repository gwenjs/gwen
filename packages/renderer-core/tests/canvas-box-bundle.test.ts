/** `createCanvasBox` stays out of a build that does not import it (renderer-core source). */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/canvas-box", import.meta.url));
/** The source of this package: the bundle is judged on the code, not on a build of it. */
const alias = {
  "@gwenjs/renderer-core": fileURLToPath(new URL("../src/index.ts", import.meta.url)),
};

/** What the box asks the browser to count: nothing else of renderer-core writes it. */
const MARKER = "device-pixel-content-box";

async function bundleOf(entry: string): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias },
    define: { __GWEN_DEV__: "false", __GWEN_SCENES__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, entry), formats: ["es"], fileName: "out" },
      rollupOptions: { external: [/^@gwenjs\/(kit|schema|math)(\/|$)/, /^#gwen\//] },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

it("only when imported", async () => {
  expect((await bundleOf("src/box.ts")).includes(MARKER)).toBe(true);
  expect((await bundleOf("src/viewports.ts")).includes(MARKER)).toBe(false);
});
