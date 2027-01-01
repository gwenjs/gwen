/**
 * Production builds of the fixture `scene-lean` with the flag `__GWEN_SCENE_NAV__` on and off,
 * and of the fixture `features-off`, run in a child `node` process per flag.
 * Run with `pnpm --filter @gwenjs/vite test:bundle`. It reads the built `dist` of `@gwenjs/core`.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { build } from "./isolated-server.js";
import { gwen } from "../src/index.js";
import type { GwenDefiner } from "../src/pipeline/types.js";
import { gwenFeaturesPlugin } from "../src/plugins/features.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = path.join(repoRoot, "packages/vite/tests/fixtures/scene-lean");
const bootstrapDist = path.join(repoRoot, "packages/core/dist/bootstrap.js");

const NAVIGATOR_MARKERS = ["superseded", "empty-history", "Known scenes:"] as const;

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

// ─── The lean start in a built game ──────────────────────────────────────────

/** What the games below share: what they saw, and the gates that hold a callback. */
const LEAN_PROBE = `
const gate = () => {
  let open = (): void => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });
  return { opened, open: () => open() };
};
export const probe = {
  runs: [],
  log: [],
  errors: [],
  events: [],
  progress: [],
  enters: 0,
  cleanups: 0,
  frames: 0,
  entering: gate(),
  release: gate(),
};
export const sleep = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
export const codeOf = (error: unknown): unknown =>
  typeof error === "object" && error !== null && "code" in error ? error.code : String(error);
`;

/** The head of `src/main.ts`, the browser entry of a game: `body` runs and fills `out`. */
const leanEntry = (body: string): string => `
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { codeOf, probe } from "./probe";
import { Main } from "./scenes/main";
const scenes = (registry) => registry.register(Main);
const engines = [];
const boot = async () => {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  await engine.startExternal();
  engine.hooks.hook("scene:enter", () => {
    probe.enters += 1;
  });
  engine.errors.on(({ level, code, source, context }) => {
    probe.errors.push({ level, code, source, from: context?.from, to: context?.to });
  });
  return engine;
};
const frames = async (engine, count) => {
  for (let frame = 0; frame < count; frame += 1) await engine.advance(1 / 60);
};
const out: Record<string, unknown> = {};
try {
${body}
} catch (error) {
  out.failed = codeOf(error);
} finally {
  for (const engine of engines) await engine.stop();
}
console.log(JSON.stringify(out));
`;

interface LeanBuild {
  /** The feature `sceneNavigation` the build of `gwen()` settled. */
  navigation: unknown;
  /** The built JavaScript. */
  text: string;
  /** The line the game printed, parsed. */
  out: unknown;
}

/** A production build of the game `files` through `gwen()`, `body` as its entry, run in node. */
async function playLean(files: Record<string, string>, body: string): Promise<LeanBuild> {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-lean-start-")));
  try {
    mkdirSync(path.join(root, "node_modules/@gwenjs"), { recursive: true });
    for (const name of ["app", "core", "kit", "vite"]) {
      const target = path.join(repoRoot, "packages", name);
      symlinkSync(target, path.join(root, "node_modules/@gwenjs", name), "dir");
    }
    // `@gwenjs/core/node` looks for the wasm next to its own folder: `<dist>/../wasm`.
    symlinkSync(path.join(coreRoot, "wasm"), path.join(root, "wasm"), "dir");
    const game = {
      "package.json": `{ "name": "game", "type": "module" }`,
      "index.html": `<!doctype html><html><body><script type="module" src="/@gwenjs/gwen-entry"></script></body></html>`,
      "gwen.config.ts": `import { defineConfig } from "@gwenjs/app";\nexport default defineConfig({ mainScene: "main" });\n`,
      "src/probe.ts": LEAN_PROBE,
      "src/main.ts": leanEntry(body),
      ...files,
    };
    for (const [file, text] of Object.entries(game)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    const plugins = gwen();
    const result = await build({
      root,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins,
      ssr: { noExternal: true },
      build: {
        ssr: path.join(root, "src/main.ts"),
        outDir: path.join(root, "dist"),
        minify: true,
        rollupOptions: { output: { format: "es", entryFileNames: "out.mjs" } },
      },
    });
    const api: unknown = plugins.find((plugin) => plugin.name === "gwen:features")?.api;
    const flags =
      typeof api === "object" && api !== null && "flags" in api && typeof api.flags === "function"
        ? api.flags("ssr")
        : undefined;
    const run = spawnSync(process.execPath, [path.join(root, "dist/out.mjs")], {
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.status, run.stderr).toBe(0);
    return {
      navigation: flags instanceof Map ? flags.get("sceneNavigation") : undefined,
      text: (Array.isArray(result) ? result : [result])
        .flatMap((group) => ("output" in group ? group.output : []))
        .flatMap((item) => (item.type === "chunk" ? [item.code] : []))
        .join("\n"),
      out: JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "null"),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Plays the game whose main scene is `main`, and says what the build and the run gave. */
async function playMain(main: string, body: string, more: Record<string, string> = {}) {
  const { navigation, out } = await playLean({ "src/scenes/main.ts": main, ...more }, body);
  return { navigation, out };
}

/** The four frame hooks of a factory, each counted in `counts`. */
const FOUR_HOOKS = `
  onBeforeUpdate(() => {
    counts.before += 1;
  });
  onUpdate(() => {
    counts.update += 1;
  });
  onAfterUpdate(() => {
    counts.after += 1;
  });
  onRender(() => {
    counts.render += 1;
  });
`;

const FOUR_SCENE = `
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { onAfterUpdate, onBeforeUpdate, onRender, onUpdate } from "@gwenjs/core/system";
import { probe } from "../probe";
export const Main = defineScene("main", () => {
  const counts = { before: 0, update: 0, after: 0, render: 0 };
  probe.runs.push(counts);
${FOUR_HOOKS}
  onEnter(async () => {
    probe.entering.open();
    await probe.release.opened;
  });
});
`;

it("lean built: four factory frame hooks from onEnter end to stop", async () => {
  const other = `
import { defineScene } from "@gwenjs/core/scene";
import { onUpdate } from "@gwenjs/core/system";
import { probe } from "../probe";
export const Other = defineScene("other", () => {
  onUpdate(() => {
    probe.frames += 1;
  });
});
`;
  const body = `
  const { Other } = await import("./scenes/other");
  const both = (registry) => {
    registry.register(Main);
    registry.register(Other);
  };
  const total = (c) => c.before + c.update + c.after + c.render;
  const first = await boot();
  const second = await boot();
  const starting = startScenes(first, both, "main");
  await Promise.race([probe.entering.opened, starting]);
  await frames(first, 3);
  out.early = probe.runs.map(total);
  probe.release.open();
  await starting;
  await frames(first, 10);
  out.during = { ...probe.runs[0] };
  await startScenes(second, both, "main");
  await frames(second, 3);
  out.two = probe.runs.map(total);
  await first.stop();
  await first.advance(1 / 60).catch(() => {});
  await frames(second, 1);
  out.stopped = probe.runs.map(total);
  out.other = probe.frames;
`;

  expect(await playMain(FOUR_SCENE, body, { "src/scenes/other.ts": other })).toEqual({
    navigation: false,
    out: {
      early: [0],
      during: { before: 10, update: 10, after: 10, render: 10 },
      two: [40, 12],
      stopped: [40, 16],
      other: 0,
    },
  });
});

it("lean built: no frame hook after a rejected or stopped onEnter", async () => {
  const main = `
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { onAfterUpdate, onBeforeUpdate, onRender, onUpdate } from "@gwenjs/core/system";
import { probe } from "../probe";
export const Main = defineScene("main", () => {
  const counts = { before: 0, update: 0, after: 0, render: 0 };
  probe.runs.push(counts);
${FOUR_HOOKS}
  onEnter(async () => {
    if (probe.failure !== undefined) throw probe.failure;
    probe.entering.open();
    await probe.release.opened;
  });
});
`;
  const body = `
  const first = await boot();
  probe.failure = new Error("no entry");
  out.rejected = await startScenes(first, scenes, "main").then(
    () => "resolved",
    (error) => (error === probe.failure ? "same error" : codeOf(error)),
  );
  await frames(first, 3);
  probe.failure = undefined;
  const second = await boot();
  const starting = startScenes(second, scenes, "main");
  await Promise.race([probe.entering.opened, starting]);
  await second.stop();
  probe.release.open();
  out.stopped = await starting.then(() => "resolved", codeOf);
  await second.advance(1 / 60).catch(() => {});
  out.counts = probe.runs;
  out.enters = probe.enters;
`;
  const none = { before: 0, update: 0, after: 0, render: 0 };

  expect(await playMain(main, body)).toEqual({
    navigation: false,
    out: { rejected: "same error", stopped: "resolved", counts: [none, none], enters: 0 },
  });
});

it("lean built: factory, system, actor hooks; onEnter refused", async () => {
  const main = `
import { defineActor, useActor } from "@gwenjs/core/actor";
import { defineScene, onEnter, useSystem } from "@gwenjs/core/scene";
import { defineSystem, onUpdate } from "@gwenjs/core/system";
import { codeOf, probe } from "../probe";
const ticks = { factory: 0, system: 0, actor: 0 };
probe.runs.push(ticks);
const Tick = defineSystem("LeanStartTick", () => {
  onUpdate(() => {
    ticks.system += 1;
  });
});
const Ghost = defineActor(() => {
  onUpdate(() => {
    ticks.actor += 1;
  });
});
export const Main = defineScene("main", () => {
  useSystem(Tick());
  const ghost = useActor(Ghost);
  onUpdate(() => {
    ticks.factory += 1;
  });
  onEnter(() => {
    ghost.spawn();
    try {
      onUpdate(() => {});
      probe.inEnter = "accepted";
    } catch (error) {
      probe.inEnter = codeOf(error);
    }
  });
});
`;
  const body = `
  const engine = await boot();
  await startScenes(engine, scenes, "main");
  await frames(engine, 10);
  out.ticks = probe.runs[0];
  out.inEnter = probe.inEnter;
`;

  expect(await playMain(main, body)).toEqual({
    navigation: false,
    out: {
      ticks: { factory: 10, system: 10, actor: 10 },
      inEnter: "CORE:OUTSIDE_SYSTEM_CONTEXT",
    },
  });
});

/** Starts the main scene once and says what it logged. */
const START_AND_LOG = `
  const engine = await boot();
  await startScenes(engine, scenes, "main");
  out.log = probe.log;
`;

it("lean built: onEnter sees what onPreload loaded", async () => {
  const main = `
import { defineScene, onEnter, onPreload } from "@gwenjs/core/scene";
import { probe, sleep } from "../probe";
export const Main = defineScene("main", () => {
  let level = "none";
  onPreload(async () => {
    await sleep();
    level = "level-1";
  });
  onEnter(() => {
    probe.log.push(level);
  });
});
`;

  expect(await playMain(main, START_AND_LOG)).toEqual({
    navigation: false,
    out: { log: ["level-1"] },
  });
});

it("lean built: preload option ends before onEnter", async () => {
  const main = `
import { defineScene, onEnter } from "@gwenjs/core/scene";
import { probe, sleep } from "../probe";
export const Main = defineScene(
  "main",
  () => {
    onEnter(() => {
      probe.log.push("enter");
    });
  },
  {
    preload: async () => {
      await sleep();
      probe.log.push("preload");
    },
  },
);
`;

  expect(await playMain(main, START_AND_LOG)).toEqual({
    navigation: false,
    out: { log: ["preload", "enter"] },
  });
});

it("lean built: both preloads and their progress", async () => {
  const main = `
import { defineScene, onEnter, onPreload } from "@gwenjs/core/scene";
import { probe, sleep } from "../probe";
export const Main = defineScene(
  "main",
  () => {
    onPreload(async (event) => {
      event.progress("level", 0, 1);
      await sleep();
      await sleep();
      event.progress("level", 1, 1);
      probe.log.push("onPreload");
    });
    onEnter(() => {
      probe.log.push("enter");
    });
  },
  {
    preload: async (event) => {
      event.progress("option", 0, 1);
      await sleep();
      event.progress("option", 1, 1);
      probe.log.push("option");
    },
  },
);
`;
  const body = `
  const engine = await boot();
  engine.hooks.hook("scene:preload", ({ from, to }) => {
    probe.events.push({ from, to });
  });
  engine.hooks.hook("scene:preload:progress", ({ progress }) => {
    probe.progress.push(progress);
  });
  await startScenes(engine, scenes, "main");
  out.log = probe.log;
  out.events = probe.events;
  out.progress = probe.progress;
`;

  expect(await playMain(main, body)).toEqual({
    navigation: false,
    out: {
      log: ["option", "onPreload", "enter"],
      events: [{ from: null, to: "main" }],
      progress: [0, 0.5, 1],
    },
  });
});

it("lean built: a failed preload is reported", async () => {
  const main = `
import { onCleanup } from "@gwenjs/core";
import { defineScene, onEnter, onPreload } from "@gwenjs/core/scene";
import { probe } from "../probe";
export const Main = defineScene("main", () => {
  onCleanup(() => {
    probe.cleanups += 1;
  });
  onCleanup(() => {
    throw new Error("cleanup broke");
  });
  onPreload(async () => {
    throw new Error("no level");
  });
  onEnter(() => {
    probe.log.push("enter");
  });
});
`;
  const body = `
  const engine = await boot();
  engine.hooks.hook("scene:error", () => {
    probe.log.push("scene:error");
  });
  out.rejected = await startScenes(engine, scenes, "main").then(() => "resolved", codeOf);
  await engine.stop();
  out.errors = probe.errors;
  out.log = probe.log;
  out.cleanups = probe.cleanups;
`;

  expect(await playMain(main, body)).toEqual({
    navigation: false,
    out: {
      rejected: "CORE:SCENE_PRELOAD_FAILED",
      errors: [
        {
          level: "warning",
          code: "CORE:SCENE_PRELOAD_FAILED",
          source: "scene:main",
          from: null,
          to: "main",
        },
      ],
      log: [],
      cleanups: 1,
    },
  });
});

it("lean built: stop during a preload", async () => {
  const main = `
import { onCleanup } from "@gwenjs/core";
import { defineScene, onEnter, onPreload } from "@gwenjs/core/scene";
import { probe } from "../probe";
export const Main = defineScene("main", () => {
  onCleanup(() => {
    probe.cleanups += 1;
  });
  onPreload(async () => {
    probe.entering.open();
    await probe.release.opened;
  });
  onEnter(() => {
    probe.log.push("enter");
  });
});
`;
  const body = `
  const engine = await boot();
  const starting = startScenes(engine, scenes, "main");
  await Promise.race([probe.entering.opened, starting]);
  await engine.stop();
  probe.release.open();
  out.started = await starting.then(() => "resolved", codeOf);
  out.log = probe.log;
  out.enters = probe.enters;
  out.errors = probe.errors;
  out.cleanups = probe.cleanups;
`;

  expect(await playMain(main, body)).toEqual({
    navigation: false,
    out: { started: "resolved", log: [], enters: 0, errors: [], cleanups: 1 },
  });
});

it("lean built: preload code only with scenePreload on", async () => {
  const scene = (preload: string): string => `
import { defineScene, onPreload } from "@gwenjs/core/scene";
export const Main = defineScene("main", () => {
${preload}
});
`;
  const built = async (preload: string) => {
    const { navigation, text } = await playLean(
      { "src/scenes/main.ts": scene(preload) },
      START_AND_LOG,
    );
    return { navigation, holds: text.includes("scene:preload:progress") };
  };

  expect({ on: await built("  onPreload(() => {});"), off: await built("") }).toEqual({
    on: { navigation: false, holds: true },
    off: { navigation: false, holds: false },
  });
});

// ─── A package function that passes its options to `defineScene` ─────────────

const KIT_LEVEL: GwenDefiner = { call: "defineLevel", from: "my-kit", makes: "scene" };
const TIED_LEVEL: GwenDefiner = { ...KIT_LEVEL, optionsAt: 1 };

/** The head of `index.js` of the package: `log` says when the scene of a level is destroyed. */
const KIT_HEAD = `
import { onCleanup } from "@gwenjs/core";
import { defineScene } from "@gwenjs/core/scene";
const destroyed = () => onCleanup(() => globalThis.log.push("destroyed"));
`;

/** The game: the level `Cave`, then `body` with the engine started on it. */
const kitGame = (body: string): string => `
import { startScenes } from "@gwenjs/core/bootstrap";
import { createEngine } from "@gwenjs/core/node";
import { defineScene } from "@gwenjs/core/scene";
import { defineLevel } from "my-kit";
const log = (globalThis.log = []);
const engine = await createEngine({ maxEntities: 16 });
await engine.startExternal();
engine.errors.on(({ code }) => log.push(code));
try {
  const Cave = defineLevel("Cave", { blocks: [] });
  const Other = defineScene("Other", () => {});
  const scenes = (registry) => {
    registry.register(Cave);
    registry.register(Other);
  };
${body}
} catch (error) {
  log.push(error.code, error.message);
}
console.log(JSON.stringify(log));
await engine.stop();
`;

/** Starts `Cave` and leaves it by a `push`: a kept scene is not destroyed. */
const LEAVE_BY_PUSH = `
  await startScenes(engine, scenes, "Cave");
  await engine.tryInject("scenes").push("Other");
`;

/**
 * A production build on the built core of a game whose package `my-kit` has `kit` as `index.js`,
 * with the definer `definer`, run in node.
 */
async function playKit(kit: string, main: string, definer: GwenDefiner) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "gwen-lean-kit-")));
  try {
    mkdirSync(path.join(root, "node_modules/@gwenjs"), { recursive: true });
    symlinkSync(coreRoot, path.join(root, "node_modules/@gwenjs/core"), "dir");
    // `@gwenjs/core/node` looks for the wasm next to its own folder: `<dist>/../wasm`.
    symlinkSync(path.join(coreRoot, "wasm"), path.join(root, "wasm"), "dir");
    const game = {
      "package.json": `{ "name": "game", "type": "module" }`,
      "node_modules/my-kit/package.json": `{ "name": "my-kit", "type": "module" }`,
      "node_modules/my-kit/index.js": kit,
      "main.js": main,
    };
    for (const [file, text] of Object.entries(game)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    const plugin = gwenFeaturesPlugin(undefined, undefined, undefined, undefined, () => [definer]);
    const result = await build({
      root,
      configFile: false,
      mode: "production",
      logLevel: "silent",
      plugins: [plugin],
      define: { __GWEN_DEV__: "false" },
      ssr: { noExternal: true },
      build: {
        ssr: path.join(root, "main.js"),
        outDir: path.join(root, "dist"),
        minify: true,
        rollupOptions: { output: { format: "es", entryFileNames: "out.mjs" } },
      },
    });
    const chunks = (Array.isArray(result) ? result : [result])
      .flatMap((group) => ("output" in group ? group.output : []))
      .flatMap((item) => (item.type === "chunk" ? [item.code] : []));
    const run = spawnSync(process.execPath, [path.join(root, "dist/out.mjs")], {
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.status, run.stderr).toBe(0);
    const log: unknown = JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "null");
    return {
      log,
      keepAlive: plugin.api?.flags("ssr").get("sceneKeepAlive"),
      min: chunks.reduce((sum, code) => sum + Buffer.byteLength(code), 0),
      gzip: chunks.reduce((sum, code) => sum + gzipSync(code, { level: 9 }).length, 0),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** What the run saw and the value of `sceneKeepAlive`. */
async function left(kit: string) {
  const { log, keepAlive } = await playKit(KIT_HEAD + kit, kitGame(LEAVE_BY_PUSH), TIED_LEVEL);
  return { log, keepAlive };
}

it("a write in setup keeps the feature", async () => {
  const level = (write: string): string => `
export const defineLevel = (name, level) =>
  defineScene(name, () => { destroyed(); ${write} }, level);
`;

  expect({
    written: await left(level("level.keepAlive = true;")),
    not: await left(level("")),
  }).toEqual({
    written: { log: [], keepAlive: true },
    not: { log: ["destroyed"], keepAlive: false },
  });
});

it("a helper write before a copy throws", async () => {
  const kit = `
const prepare = (level, name) => {
  level.overlay = "modal";
  return name;
};
export const defineLevel = (name, level) =>
  defineScene(prepare(level, name), () => {}, { ...level });
`;

  const { log } = await playKit(KIT_HEAD + kit, kitGame(""), TIED_LEVEL);

  expect(log).toEqual([
    "CORE:FEATURE_DISABLED",
    expect.stringContaining('features.sceneStack is off (defineScene("Cave", ..., { overlay }))'),
  ]);
});

it("a write after a copy changes nothing", async () => {
  const kit = `
const late = (level) => {
  level.keepAlive = true;
};
export const defineLevel = (name, level) => {
  const scene = defineScene(name, destroyed, { ...level });
  late(level);
  return scene;
};
`;

  expect(await left(kit)).toEqual({ log: ["destroyed"], keepAlive: false });
});

it("passing kit is smaller", async () => {
  const kit = `${KIT_HEAD}export const defineLevel = (name, level) => defineScene(name, destroyed, level);\n`;
  const main = kitGame(`  await startScenes(engine, scenes, "Cave");`);

  const tied = await playKit(kit, main, TIED_LEVEL);
  const plain = await playKit(kit, main, KIT_LEVEL);

  expect({ tied: tied.log, min: tied.min < plain.min, gzip: tied.gzip < plain.gzip }).toEqual({
    tied: [],
    min: true,
    gzip: true,
  });
});
