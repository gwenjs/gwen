/**
 * Production and dev builds of the fixture `zone-hot-lean` (a scene that calls `useZones`, no HMR
 * runtime): the hot swap of a zone stays out of a production bundle.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/zone-hot-lean");
const dist = (file: string): string => path.join(repoRoot, "packages/core/dist", file);

/** The `source` of the errors a zone rebuilt by a hot swap reports. A minifier keeps a string literal. */
const HOT_MARKER = "zone-hot-swap";

async function buildZones(devBuild: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: {
      alias: {
        "@gwenjs/core/bootstrap": dist("bootstrap.js"),
        "@gwenjs/core/scene": dist("scene-entry.js"),
        "@gwenjs/core/zone": dist("zone-entry.js"),
      },
    },
    define: { __GWEN_DEV__: String(devBuild), __GWEN_SCENE_NAV__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, "src/main.ts"), formats: ["es"], fileName: "out" },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
}

describe("zone hot bundle", () => {
  it("dev build holds the marker, prod does not", async () => {
    const built = { dev: await buildZones(true), prod: await buildZones(false) };
    expect([built.dev.includes(HOT_MARKER), built.prod.includes(HOT_MARKER)]).toEqual([
      true,
      false,
    ]);
  });
});
