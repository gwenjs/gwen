/** A production build holds no byte of the look check. */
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

/** Every module of the source is kept, as in the published package, which is one file. */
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

describe("the look check in a bundle", () => {
  it("a production build with checkLook equals the one without", async () => {
    expect(await bundleOf("look.ts", false)).toBe(await bundleOf("none.ts", false));
  });

  it("the development build holds the look check", async () => {
    // Words of the message, not the code: the table of codes is in every build of the source.
    expect(await bundleOf("look.ts", true)).toContain("mirror it with flipX");
  });
});
