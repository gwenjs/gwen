/** `useOwnerVisibility` and `HUD_TEXT_STYLE` stay out of a build that imports neither. */
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { expect, it } from "vitest";

const fixture = fileURLToPath(new URL("./fixtures/owner-visibility", import.meta.url));
/** The source of this package: the bundle is judged on the code, not on a build of it. */
const alias = {
  "@gwenjs/renderer-core": fileURLToPath(new URL("../src/index.ts", import.meta.url)),
};

/** What only the function reads of the engine, and what only the sheet names. */
const MARKERS = ["isEntityDormant", "data-gwen-hud"];

/** The published package is one file: every module of the source is kept here in the same way. */
const asOneFile: Plugin = {
  name: "as-one-file",
  transform: (code) => ({ code, map: null, moduleSideEffects: true }),
};

/** Which markers the production bundle of `entry` holds. */
async function markersOf(entry: string, plugins: Plugin[]): Promise<string[]> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    plugins,
    resolve: { alias },
    define: { __GWEN_DEV__: "false", __GWEN_SCENES__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, entry), formats: ["es"], fileName: "out" },
      rollupOptions: { external: [/^@gwenjs\/(kit|schema|math)(\/|$)/, /^#gwen\//] },
    },
  });
  const code = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
  return MARKERS.filter((marker) => code.includes(marker));
}

it("owner visibility and the HUD sheet only when imported", async () => {
  for (const plugins of [[], [asOneFile]]) {
    expect(await markersOf("src/neither.ts", plugins)).toEqual([]);
    expect(await markersOf("src/both.ts", plugins)).toEqual(MARKERS);
  }
});
