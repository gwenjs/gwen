/**
 * The prod dist of the fixture `features-off`, one build and one child `node` process per flag
 * (that flag false, `__GWEN_DEV__` false) and one with every flag on. Each use of a feature the
 * flag turned off throws `CORE:FEATURE_DISABLED` with the short message.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 * The normal suite leaves it out (`tests/bundle-*.test.ts`).
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/features-off");
const coreRoot = path.join(repoRoot, "packages/core");

/** One flag, the feature it carries, the probe of the fixture that uses it and what that use is. */
const CASES = [
  {
    flag: "__GWEN_SCENE_NAV__",
    feature: "sceneNavigation",
    probe: "navigation",
    what: "useScenes()",
  },
  {
    flag: "__GWEN_SCENE_STACK__",
    feature: "sceneStack",
    probe: "overlay",
    what: 'defineScene("Menu", ..., { overlay })',
  },
  {
    flag: "__GWEN_SCENE_KEEPALIVE__",
    feature: "sceneKeepAlive",
    probe: "keepAlive",
    what: 'defineScene("Kept", ..., { keepAlive })',
  },
  {
    flag: "__GWEN_SCENE_GUARDS__",
    feature: "sceneGuards",
    probe: "guards",
    what: 'defineScene("Guarded", ..., { canEnter })',
  },
  {
    flag: "__GWEN_SCENE_PRELOAD__",
    feature: "scenePreload",
    probe: "preload",
    what: 'defineScene("Loaded", ..., { preload })',
  },
  { flag: "__GWEN_SCENE_HISTORY__", feature: "sceneHistory", probe: "history", what: "push()" },
  { flag: "__GWEN_SIM_HOLD__", feature: "simulationHold", probe: "hold", what: "holdSimulation()" },
] as const;

type Probes = Record<string, unknown>;

/** Builds the fixture for node with `flag` false (or none: every flag on), runs it, reads its line. */
async function runWith(flag: string | undefined): Promise<Probes> {
  const dir = mkdtempSync(path.join(tmpdir(), "gwen-features-off-"));
  try {
    const dist = path.join(dir, "dist");
    mkdirSync(dist);
    // `node.js` looks for the wasm next to its own folder: `<dist>/../wasm`.
    symlinkSync(path.join(coreRoot, "wasm"), path.join(dir, "wasm"), "dir");
    await build({
      root: fixture,
      configFile: false,
      logLevel: "silent",
      mode: "production",
      resolve: {
        alias: {
          "@gwenjs/core/bootstrap": path.join(coreRoot, "dist/bootstrap.js"),
          "@gwenjs/core/node": path.join(coreRoot, "dist/node.js"),
          "@gwenjs/core/scene": path.join(coreRoot, "dist/scene-entry.js"),
          "@gwenjs/core/system": path.join(coreRoot, "dist/system-entry.js"),
        },
      },
      define: { __GWEN_DEV__: "false", ...(flag === undefined ? {} : { [flag]: "false" }) },
      ssr: { noExternal: true },
      build: {
        ssr: path.join(fixture, "src/main.ts"),
        outDir: dist,
        emptyOutDir: true,
        minify: true,
        rollupOptions: { output: { format: "es", entryFileNames: "out.mjs" } },
      },
    });
    const run = spawnSync(process.execPath, [path.join(dist, "out.mjs")], {
      encoding: "utf8",
      timeout: 60_000,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")),
      ),
    });
    const line = run.stdout.trim().split("\n").at(-1) ?? "";
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(line);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What a use did: `ok`, or the code, and whether the message names the use and holds `src/`. */
function shape(outcome: unknown, what: string, feature: string) {
  if (typeof outcome !== "object" || outcome === null) return outcome;
  const message = "message" in outcome ? String(outcome.message) : "";
  return {
    code: "code" in outcome ? outcome.code : undefined,
    short: message.includes(`features.${feature} is off (${what})`),
    src: message.includes("src/"),
  };
}

describe("features off, prod dist", () => {
  it("one prod dist process per flag throws at each entry", async () => {
    const thrown = { code: "CORE:FEATURE_DISABLED", short: true, src: false };
    const observed: Record<string, unknown> = {};
    for (const one of CASES) {
      const probes = await runWith(one.flag);
      observed[one.flag] = shape(probes[one.probe], one.what, one.feature);
      // The scene of `Main` runs its update in every frame, with `useScenes()` refused or not.
      if (one.flag === "__GWEN_SCENE_NAV__") observed.ticks = probes.ticks;
    }
    const allOn = await runWith(undefined);

    expect(allOn).toEqual({
      hold: "ok",
      overlay: "ok",
      keepAlive: "ok",
      guards: "ok",
      preload: "ok",
      navigation: "ok",
      start: "ok",
      ticks: 5,
      history: "ok",
    });
    expect(observed).toEqual({
      ...Object.fromEntries(CASES.map((one) => [one.flag, thrown])),
      ticks: 5,
    });
  });
});
