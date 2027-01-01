/** A production build holds no byte of the colour check, and the picture loader only if used. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/pictures", import.meta.url));
const source = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const alias = [
  { find: /^@gwenjs\/renderer-core$/, replacement: source("../src/index.ts") },
  { find: /^@gwenjs\/schema$/, replacement: source("../../schema/src/index.ts") },
];

/**
 * The published package is one file, so a bundler cannot drop a module of it: only what is
 * annotated or unused goes. Every module of the source is kept here in the same way.
 */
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
      rollupOptions: {
        external: [/^@gwenjs\/(kit|math|core)(\/|$)/, /^#gwen\//],
      },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n")
    .replace(/^\/\/.*\n/gm, ""); // the path of each module, which differs by entry
}

/** What only the loader writes: its per-engine slot, then its request. */
const LOADER = ["createEngineLocal", "crossOrigin"];

describe("pictures bundle", () => {
  it("a build holds only what it calls", async () => {
    const none = await bundleOf("none.ts", false);
    expect(await bundleOf("colour.ts", false)).toBe(none);
    // The same build in development does hold the check: the equality above can fail.
    expect(await bundleOf("colour.ts", true)).toContain("#rrggbb");

    const used = await bundleOf("picture.ts", false);
    for (const words of LOADER) {
      expect(none).not.toContain(words);
      expect(used).toContain(words);
    }
  });

  it("svg size only with the loader", async () => {
    const none = await bundleOf("none.ts", false);
    const forget = await bundleOf("forget.ts", false);
    const used = await bundleOf("picture.ts", false);
    // What only the repair of an SVG writes.
    for (const words of ["image/svg+xml", "preserveAspectRatio"]) {
      expect(used).toContain(words);
      expect(none).not.toContain(words);
      expect(forget).not.toContain(words);
    }
    // The repair of a refused SVG is a hint of development.
    expect(used).not.toContain("img-src");
    expect(await bundleOf("picture.ts", true)).toContain("img-src");
    // Measured: a chunk of its own costs more than it saves.
    expect(used).not.toContain("import(");
  });

  it("isSvgPicture alone holds no loader", async () => {
    // A build that fails is the text of its error, so the assertion below says it.
    const alone = await bundleOf("svg.ts", false).catch((error: unknown) => String(error));
    // What only `isSvgPicture` writes.
    expect(alone).toContain("getEntriesByName");
    // No loader, and no repair of an SVG.
    for (const words of [...LOADER, "preserveAspectRatio"]) expect(alone).not.toContain(words);
    for (const entry of ["none.ts", "picture.ts"]) {
      expect(await bundleOf(entry, false)).not.toContain("getEntriesByName");
    }
  });

  it("getPictureName only in a build that calls it", async () => {
    const named = await bundleOf("name.ts", false);
    // What only the short name of a `data:` url writes.
    expect(named).toContain(" characters, ");
    for (const words of LOADER) expect(named).not.toContain(words);
    for (const entry of ["none.ts", "forget.ts"]) {
      expect(await bundleOf(entry, false)).not.toContain(" characters, ");
    }
  });

  it("the UTF-8 words are only in development", async () => {
    // In capitals: the loader reads `utf-8` in every build.
    expect(await bundleOf("picture.ts", true)).toContain("UTF-8");
    expect(await bundleOf("picture.ts", false)).not.toContain("UTF-8");
  });

  it("forgetPicture is only in a build that calls it", async () => {
    // The one read of a slot that creates nothing: only `forgetPicture` makes it.
    expect(await bundleOf("picture.ts", false)).not.toContain(".peek(");
    expect(await bundleOf("forget.ts", false)).toContain(".peek(");
  });
});
