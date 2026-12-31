/** `screenToRay` and `screenToWorld` stay out of a build that does not import them. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/screen-to-ray", import.meta.url));
/** The source of this package: the bundle is judged on the code, not on a build of it. */
const alias = {
  "@gwenjs/renderer-core": fileURLToPath(new URL("../src/index.ts", import.meta.url)),
};

/** The names both give to a context error: they survive the minifier. */
const RAY = "screenToRay";
const WORLD = "screenToWorld";

async function bundleOf(entry: string): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    // The published package is one file: every module of the source is kept here in the same way.
    plugins: [
      {
        name: "as-one-file",
        transform: (code) => ({ code, map: null, moduleSideEffects: true }),
      },
    ],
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

it("bundled only when imported", async () => {
  expect((await bundleOf("src/ray.ts")).includes(RAY)).toBe(true);
  expect((await bundleOf("src/other.ts")).includes(RAY)).toBe(false);
  expect((await bundleOf("src/ray.ts")).includes(WORLD)).toBe(false);
});

it("screenToWorld is bundled only when imported", async () => {
  expect((await bundleOf("src/world.ts")).includes(WORLD)).toBe(true);
  expect((await bundleOf("src/other.ts")).includes(WORLD)).toBe(false);
});
