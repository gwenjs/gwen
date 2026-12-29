/** A production build of the render host holds no code and no text of the root size warning. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { describe, expect, it } from "vitest";
import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const fixture = fileURLToPath(new URL("./fixtures/root-size", import.meta.url));
const alias = gwenSourceAliases().filter((entry) => entry.find.test("@gwenjs/renderer-core"));

/** The published package is one file: every module of the source is kept here in the same way. */
const asOneFile: Plugin = {
  name: "as-one-file",
  transform: (code) => ({ code, map: null, moduleSideEffects: true }),
};

async function bundleOf(dev: boolean): Promise<string> {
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
      lib: { entry: path.join(fixture, "src/host.ts"), formats: ["es"], fileName: "out" },
      rollupOptions: { external: [/^@gwenjs\/(kit|schema|math|core)(\/|$)/, /^#gwen\//] },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n")
    .replace(/^\/\/.*\n/gm, ""); // the path of each module
}

const TEXT = ["ROOT_NO_SIZE", "draw nothing", "Add this CSS", "100dvh"];

describe("root size bundle", () => {
  it("production holds nothing of it", async () => {
    const dev = await bundleOf(true);
    const production = await bundleOf(false);
    for (const words of TEXT) {
      expect(dev, words).toContain(words);
      expect(production, words).not.toContain(words);
    }
  });
});
