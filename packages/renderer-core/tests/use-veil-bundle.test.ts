/** The veil node stays out of a build that does not import `useVeil` (renderer-core source). */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { describe, expect, it } from "vitest";
import { gwenSourceAliases } from "../../../vitest.aliases.ts";

const fixture = fileURLToPath(new URL("./fixtures/veil", import.meta.url));
const alias = gwenSourceAliases().filter((entry) => entry.find.test("@gwenjs/renderer-core"));

const MARKER = "data-gwen-veil";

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
      // The engine and the kit stay imports: the marker can only come from renderer-core.
      rollupOptions: { external: [/^@gwenjs\/(kit|schema|math)(\/|$)/, /^#gwen\//] },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

describe("veil bundle", () => {
  it("a build without the useVeil import holds no data-gwen-veil", async () => {
    // The positive control first: a build that imports useVeil holds the marker.
    expect((await bundleOf("src/veil.ts")).includes(MARKER)).toBe(true);
    expect((await bundleOf("src/viewports.ts")).includes(MARKER)).toBe(false);
  });
});
