/** IndexedDB stays out of a build that does not use `indexedDbStorage` (renderer-core source). */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const alias = [
  { find: /^@gwenjs\/renderer-core$/, replacement: path.resolve(here, "../src/index.ts") },
];

const MARKER = "indexedDB";

async function bundleOf(fixture: string, entry: string): Promise<string> {
  const root = path.join(here, "fixtures", fixture);
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias },
    define: { __GWEN_DEV__: "false", __GWEN_SCENES__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(root, entry), formats: ["es"], fileName: "out" },
      rollupOptions: { external: [/^@gwenjs\/(kit|schema|math)(\/|$)/, /^#gwen\//] },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

describe("save storage bundle", () => {
  it("only a build using the storage holds its code", async () => {
    expect((await bundleOf("save-storage", "src/storage.ts")).includes(MARKER)).toBe(true);
    expect((await bundleOf("veil", "src/viewports.ts")).includes(MARKER)).toBe(false);
  });
});
