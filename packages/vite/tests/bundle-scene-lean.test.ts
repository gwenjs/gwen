/**
 * Production builds of the fixture `scene-lean` with the flag `__GWEN_SCENE_NAV__` on and off,
 * and of the fixture `features-off`, run in a child `node` process per flag.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";
import { gwen } from "../src/index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/scene-lean");
const bootstrapDist = path.join(repoRoot, "packages/core/dist/bootstrap.js");

const NAVIGATOR_MARKERS = ["superseded", "threw after a rollback", "Known scenes:"] as const;

const TRAP_MARKERS = [
  "was awaited inside onEnter or onExit",
  "frames behind an onEnter or onExit that has not ended",
] as const;

async function buildWith(flag: boolean, dev = false): Promise<string> {
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias: { "@gwenjs/core/bootstrap": bootstrapDist } },
    define: { __GWEN_DEV__: String(dev), __GWEN_SCENE_NAV__: String(flag) },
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

/**
 * What only the code of each scene sub-feature holds. A minifier keeps string literals and `?.` reads.
 * Error code names are left out: `CoreErrorCodes` is one object and stays whole in every build.
 */
const SUB_FLAGS = [
  { flag: "__GWEN_SCENE_GUARDS__", markers: ["?.canEnter", "redirected more than"] },
  { flag: "__GWEN_SCENE_STACK__", markers: ["already-open", "too-deep", "not-open"] },
  {
    flag: "__GWEN_SCENE_KEEPALIVE__",
    markers: ["scene:wake", "scene:sleep", "a kept scene failed to be destroyed"],
  },
] as const;

/** A prod build with `__GWEN_SCENE_NAV__` on, the sub-flag named `off` (if any) off, the rest on. */
async function buildSubFlags(off: string | null): Promise<{ text: string; gzip: number }> {
  const define: Record<string, string> = { __GWEN_DEV__: "false", __GWEN_SCENE_NAV__: "true" };
  for (const { flag } of SUB_FLAGS) define[flag] = String(flag !== off);
  const result = await build({
    root: fixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: { alias: { "@gwenjs/core/bootstrap": bootstrapDist } },
    define,
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(fixture, "src/main.ts"), formats: ["es"], fileName: "out" },
    },
  });
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []));
  return {
    text: chunks.join("\n"),
    gzip: chunks.reduce((sum, code) => sum + gzipSync(code, { level: 9 }).length, 0),
  };
}

describe("scene lean bundle", () => {
  it("a build with the flag off holds no navigator marker", async () => {
    const off = await buildWith(false);
    const on = await buildWith(true);

    const found = (text: string): string[] => NAVIGATOR_MARKERS.filter((m) => text.includes(m));
    expect({ off: found(off), on: found(on) }).toEqual({ off: [], on: [...NAVIGATOR_MARKERS] });
  });

  it("prod build has no trap text, dev build has it", async () => {
    const prod = await buildWith(true);
    const dev = await buildWith(true, true);

    const found = (text: string): string[] => TRAP_MARKERS.filter((m) => text.includes(m));
    expect({ prod: found(prod), dev: found(dev) }).toEqual({ prod: [], dev: [...TRAP_MARKERS] });
  });

  it("each scene sub-flag off leaves none of its markers, navigation on", async () => {
    const all = await buildSubFlags(null);
    const found: Record<string, readonly string[]> = {};
    const smaller: Record<string, boolean> = {};
    const expectedFound: Record<string, readonly string[]> = {};
    const expectedSmaller: Record<string, boolean> = {};
    for (const { flag, markers } of SUB_FLAGS) {
      const built = await buildSubFlags(flag);
      found[flag] = markers.filter((marker) => built.text.includes(marker));
      smaller[flag] = built.gzip < all.gzip;
      expectedFound[flag] = [];
      expectedSmaller[flag] = true;
    }
    expect({ found, smaller }).toEqual({ found: expectedFound, smaller: expectedSmaller });
  });
});

/** The `source` of the errors a zone rebuilt by a hot swap reports. A minifier keeps a string literal. */
const HOT_MARKER = "zone-hot-swap";
const zoneFixture = path.join(repoRoot, "packages/vite/tests/fixtures/zone-hot-lean");
const coreDist = (file: string): string => path.join(repoRoot, "packages/core/dist", file);

/** A build of `zone-hot-lean`, a scene that calls `useZones`, with no HMR runtime. */
async function buildZones(devBuild: boolean): Promise<string> {
  const result = await build({
    root: zoneFixture,
    configFile: false,
    logLevel: "silent",
    mode: "production",
    resolve: {
      alias: {
        "@gwenjs/core/bootstrap": coreDist("bootstrap.js"),
        "@gwenjs/core/scene": coreDist("scene-entry.js"),
        "@gwenjs/core/zone": coreDist("zone-entry.js"),
      },
    },
    define: { __GWEN_DEV__: String(devBuild), __GWEN_SCENE_NAV__: "true" },
    build: {
      write: false,
      minify: true,
      lib: { entry: path.join(zoneFixture, "src/main.ts"), formats: ["es"], fileName: "out" },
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

/** The event name `holdWhenHidden` listens to. A minifier keeps a string literal. */
const HOLD_MARKER = "visibilitychange";
const lightApp = path.join(repoRoot, "packages/vite/tests/fixtures/app-light");

interface Built {
  text: string;
  gzipBytes: number;
  /** The value of the feature `sceneNavigation` the build settled, read from `gwen:features`. */
  navigation: boolean | undefined;
}

/**
 * A production build of `app-light` through `gwen()`. `undefined` keeps the default features.
 * `sceneNavigation` fixes that feature when given.
 */
async function buildLight(
  hiddenHold: boolean | undefined,
  sceneNavigation?: boolean,
): Promise<Built> {
  const features = {
    ...(hiddenHold === undefined ? {} : { hiddenHold }),
    ...(sceneNavigation === undefined ? {} : { sceneNavigation }),
  };
  const plugins = gwen(Object.keys(features).length === 0 ? {} : { features });
  const result = await build({
    root: lightApp,
    configFile: false,
    plugins,
    logLevel: "silent",
    mode: "production",
    build: { write: false, minify: true },
  });
  const chunks = (Array.isArray(result) ? result : [result])
    .flatMap((group) => ("output" in group ? group.output : []))
    .flatMap((item) => (item.type === "chunk" ? [item.code] : []));
  const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
  const flags =
    typeof api === "object" && api !== null && "flags" in api && typeof api.flags === "function"
      ? api.flags()
      : undefined;
  return {
    text: chunks.join("\n"),
    gzipBytes: chunks.reduce((sum, code) => sum + gzipSync(code, { level: 9 }).length, 0),
    navigation: flags instanceof Map ? flags.get("sceneNavigation") : undefined,
  };
}

describe("hidden hold bundle", () => {
  const builds = { on: buildLight(undefined), off: buildLight(false) };

  it("the default build holds the hold module and hiddenHold false leaves it out", async () => {
    const on = await builds.on;
    const off = await builds.off;
    expect({ on: on.text.includes(HOLD_MARKER), off: off.text.includes(HOLD_MARKER) }).toEqual({
      on: true,
      off: false,
    });
  });

  it("the build with hiddenHold false has a lower JS gzip", async () => {
    const on = await builds.on;
    const off = await builds.off;
    expect(off.gzipBytes).toBeLessThan(on.gzipBytes);
  });
});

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

describe("scope lean bundle", () => {
  it("a one-scene game reads sceneNavigation false and its prod bundle holds no scope marker", async () => {
    const off = await buildLight(undefined);
    const on = await buildLight(undefined, true);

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

/** The fixture of the prod dist test below: one process per flag. */
const featuresOffFixture = path.join(repoRoot, "packages/vite/tests/fixtures/features-off");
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
      root: featuresOffFixture,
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
        ssr: path.join(featuresOffFixture, "src/main.ts"),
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
