/**
 * A production build of the fixture `app-light` (one scene) through `gwen()`: with `sceneNavigation`
 * off it holds no halt cascade, no owner tracking and no per-handler scope tracking.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";
import { gwen } from "../src/index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const lightApp = path.join(repoRoot, "packages/vite/tests/fixtures/app-light");

/** What only the scope code holds. A minifier keeps property names and `?.` calls as written. */
const SCOPE_MARKERS = [
  // Owner tracking of `scope.ts`. `plugin-registry` holds its own `_owned`, so the match is longer.
  "_owned?.add",
  // The halt cascade: `leaveFrame` calls the after-frame function of the engine.
  ".after?.()",
  // Per-handler tracking of `scoped-hookable` and `scope-track`. A bare `_wrap` also matches the
  // `__wrap` of the wasm-bindgen glue, which every build holds.
  "._wrap?.(",
] as const;

interface Built {
  text: string;
  navigation: boolean | undefined;
}

/** A production build of `app-light` through `gwen()`, and the `sceneNavigation` flag it settled. */
async function buildLight(sceneNavigation: boolean | undefined): Promise<Built> {
  const plugins = gwen(sceneNavigation === undefined ? {} : { features: { sceneNavigation } });
  const result = await build({
    root: lightApp,
    configFile: false,
    plugins,
    logLevel: "silent",
    mode: "production",
    build: { write: false, minify: true },
  });
  const text = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
    .join("\n");
  const features = plugins.find((plugin) => plugin.name === "gwen:features");
  const api: unknown = features?.api;
  const flags =
    typeof api === "object" && api !== null && "flags" in api && typeof api.flags === "function"
      ? api.flags()
      : undefined;
  return {
    text,
    navigation: flags instanceof Map ? flags.get("sceneNavigation") : undefined,
  };
}

describe("scope lean bundle", () => {
  it("a one-scene game reads sceneNavigation false and its prod bundle holds no scope marker", async () => {
    const off = await buildLight(undefined);
    const on = await buildLight(true);

    const found = (text: string): string[] =>
      SCOPE_MARKERS.filter((marker) => text.includes(marker));
    expect({
      off: { navigation: off.navigation, markers: found(off.text) },
      on: { navigation: on.navigation, markers: found(on.text) },
    }).toEqual({
      off: { navigation: false, markers: [] },
      on: { navigation: true, markers: [...SCOPE_MARKERS] },
    });
  });
});
