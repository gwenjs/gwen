/**
 * Production and dev builds of the fixture `scene-lean` (`startScenes`): the hot replace code of
 * `scene-hot.ts` stays out of a production bundle.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/scene-lean");
const bootstrapDist = path.join(repoRoot, "packages/core/dist/bootstrap.js");

/** The error bus source of `scene-hot.ts` for a `scene:stack` listener that fails. A minifier keeps a string literal. */
const HOT_MARKER = "scene-hot:stack";

async function buildScenes(dev: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias: { "@gwenjs/core/bootstrap": bootstrapDist } },
    define: { __GWEN_DEV__: String(dev), __GWEN_SCENE_NAV__: "true" },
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

describe("scene hot bundle", () => {
  it("prod build holds no scene-hot code", async () => {
    const prod = await buildScenes(false);
    expect(prod.includes(HOT_MARKER)).toBe(false);
  });

  it("dev build holds the scene-hot marker", async () => {
    const dev = await buildScenes(true);
    expect(dev.includes(HOT_MARKER)).toBe(true);
  });
});
