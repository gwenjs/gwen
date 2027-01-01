/** A production build holds no byte of the map check, and the rules only if used. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/backdrop", import.meta.url));
const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const alias = [
  { find: /^@gwenjs\/renderer-core$/, replacement: source("../src/index.ts") },
  { find: /^@gwenjs\/schema$/, replacement: source("../../schema/src/index.ts") },
];

/** The published package is one file: every module of the source is kept here in the same way. */
const asOneFile: Plugin = {
  name: "as-one-file",
  transform: (code) => ({ code, map: null, moduleSideEffects: true }),
};

async function bundleOf(entry: string, dev: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins: [asOneFile],
    resolve: { alias },
    define: { __GWEN_DEV__: String(dev), __GWEN_SCENES__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, entry), formats: ["es"], fileName: "out" },
      rollupOptions: { external: [/^@gwenjs\/(kit|math|core)(\/|$)/, /^#gwen\//] },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n")
    .replace(/^\/\/.*\n/gm, ""); // the path of each module, which differs by entry
}

describe("backdrop bundle", () => {
  it("production holds no backdrop check", async () => {
    const none = await bundleOf("none.ts", false);
    expect(await bundleOf("check.ts", false)).toBe(none);
    // The same build in development does hold the check: the equality above can fail.
    expect(await bundleOf("check.ts", true)).toContain("0x0fffffff");

    // A game that uses none of the rules holds none of them.
    const tile = await bundleOf("tile.ts", false);
    expect(tile).toContain("mapWidthTiles");
    expect(none).not.toContain("mapWidthTiles");
    expect(tile).not.toContain("is not a tile number");
    expect(tile).not.toContain("0x0fffffff");
  }, 120_000);

  it("painter only if imported", async () => {
    const words = "The browser gives no canvas for";
    expect(await bundleOf("painter.ts", false)).toContain(words);
    for (const other of ["none.ts", "tile.ts"]) {
      expect(await bundleOf(other, false)).not.toContain(words);
    }
  }, 120_000);
});

describe("canvas watch bundle", () => {
  it("witness only if asked", async () => {
    const words = "webglcontextrestored";
    for (const asking of ["watch.ts", "painter.ts"]) {
      expect(await bundleOf(asking, false), asking).toContain(words);
    }
    for (const other of ["none.ts", "tile.ts"]) {
      expect(await bundleOf(other, false), other).not.toContain(words);
    }
  }, 120_000);
});
