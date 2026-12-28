/**
 * A production build holds no byte of the colour check, and the picture loader only where
 * `pictureOf` is used. Every module is kept here as if it had side effects, as the one file of the
 * published package is.
 */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const fixture = fileURLToPath(new URL("./fixtures/pictures", import.meta.url));
const alias = gwenSourceAliases().filter(
  (entry) => entry.find.test("@gwenjs/renderer-core") || entry.find.test("@gwenjs/schema"),
);

async function bundleOf(entry: string, dev: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias },
    define: { __GWEN_DEV__: String(dev), __GWEN_SCENES__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, entry), formats: ["es"], fileName: "out" },
      rollupOptions: {
        external: [/^@gwenjs\/(kit|math|core)(\/|$)/, /^#gwen\//],
        treeshake: { moduleSideEffects: true },
      },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n")
    .replace(/^\/\/.*\n/gm, ""); // the path of each module, which differs by entry
}

/** What only the loader writes. */
const LOADER = "crossOrigin";

describe("pictures bundle", () => {
  it("a build holds only what it calls", async () => {
    const none = await bundleOf("none.ts", false);
    expect(await bundleOf("colour.ts", false)).toBe(none);
    // The same build in development does hold the check: the equality above can fail.
    expect(await bundleOf("colour.ts", true)).toContain("#rrggbb");

    expect(none).not.toContain(LOADER);
    expect(await bundleOf("picture.ts", false)).toContain(LOADER);
  });
});
