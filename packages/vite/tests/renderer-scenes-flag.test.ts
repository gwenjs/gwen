/** The scope-owned viewport code stays out of a build with the `scenes` flag off (renderer-core source). */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gwenSourceAliases } from "../../../vitest.aliases.ts";
import { build } from "./isolated-server.js";

const fixture = fileURLToPath(new URL("./fixtures/renderer-scenes", import.meta.url));
const alias = gwenSourceAliases().filter((entry) => entry.find.test("@gwenjs/renderer-core"));

const MARKER = "onCleanup"; // the scope-owned code calls it; a minifier keeps a property name

async function buildViewports(scenes: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias },
    define: { __GWEN_DEV__: "false", __GWEN_SCENES__: String(scenes) },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, "src/main.ts"), formats: ["es"], fileName: "out" },
      // The engine and the kit stay imports: the marker can only come from renderer-core.
      rollupOptions: { external: [/^@gwenjs\/(kit|schema)(\/|$)/, /^#gwen\//] },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

describe("renderer scenes bundle", () => {
  it("flag off drops scope code", async () => {
    expect((await buildViewports(false)).includes(MARKER)).toBe(false);
    expect((await buildViewports(true)).includes(MARKER)).toBe(true);
  });
});
