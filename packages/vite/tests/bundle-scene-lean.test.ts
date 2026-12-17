/**
 * Production builds of the fixture `scene-lean` with the flag `__GWEN_SCENE_NAV__` on and off.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/scene-lean");
const bootstrapDist = path.join(repoRoot, "packages/core/dist/bootstrap.js");

/** Text only the scene navigator holds: its refusal, its denial and its unknown scene message. */
const NAVIGATOR_MARKERS = ["superseded", "is not available yet", "Known scenes:"] as const;

/** The JS of a production build of the fixture, with `__GWEN_SCENE_NAV__` set to `flag`. */
async function buildWith(flag: boolean): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias: { "@gwenjs/core/bootstrap": bootstrapDist } },
    define: { __GWEN_DEV__: "false", __GWEN_SCENE_NAV__: String(flag) },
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

describe("scene lean bundle", () => {
  it("a build with the flag off holds no navigator marker", async () => {
    const off = await buildWith(false);
    const on = await buildWith(true);

    const found = (text: string): string[] => NAVIGATOR_MARKERS.filter((m) => text.includes(m));
    expect({ off: found(off), on: found(on) }).toEqual({ off: [], on: [...NAVIGATOR_MARKERS] });
  });
});
