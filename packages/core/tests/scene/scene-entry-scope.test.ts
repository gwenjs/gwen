/** @file Every `onEnter` runs in an entry scope, in every build: current scope, `onCleanup`, order of the cleanups. The flags are read at load: each build reloads the modules. */

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GwenEngine } from "../../src/index.js";

const engines: GwenEngine[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  const stops = await Promise.allSettled(engines.splice(0).map((engine) => engine.stop()));
  const failed = stops.find((stop) => stop.status === "rejected");
  if (failed) throw failed.reason;
});

interface Build {
  readonly name: string;
  readonly keepAlive: boolean;
  readonly nav: boolean;
}

const BUILDS: readonly Build[] = [
  { name: "default", keepAlive: true, nav: true },
  { name: "keepAlive off", keepAlive: false, nav: true },
  { name: "lean", keepAlive: true, nav: false },
];

/** Load the scene modules with the flags of `build`: a fresh copy, so a flag is read again. */
async function load(build: Build) {
  vi.unstubAllGlobals();
  vi.stubGlobal("__GWEN_SCENE_KEEPALIVE__", build.keepAlive);
  vi.stubGlobal("__GWEN_SCENE_NAV__", build.nav);
  vi.resetModules();
  const bootstrap = await import("../../src/bootstrap.js");
  const node = await import("../../src/node.js");
  const sceneEntry = await import("../../src/scene-entry.js");
  const core = await import("../../src/index.js");
  const kit = await import("@gwenjs/kit");

  const boot = async (): Promise<GwenEngine> => {
    const engine = await node.createEngine({ maxEntities: 64 });
    engines.push(engine);
    await engine.startExternal();
    return engine;
  };
  const start = (
    engine: GwenEngine,
    main: string,
    ...scenes: ReturnType<typeof sceneEntry.defineScene>[]
  ) =>
    bootstrap.startScenes(
      engine,
      (registry) => scenes.forEach((scene) => registry.register(scene)),
      main,
    );
  /** `onCleanup` that records what it throws in `refused`, so a refusal fails on an assertion. */
  const cleanupInto =
    (refused: string[]) =>
    (fn: () => void): void => {
      try {
        core.onCleanup(fn);
      } catch (error) {
        refused.push(error instanceof Error && "code" in error ? String(error.code) : "other");
      }
    };
  return {
    ...sceneEntry,
    cleanupInto,
    onCleanup: core.onCleanup,
    getCurrentScope: kit.getCurrentScope,
    boot,
    start,
  };
}

describe("the entry scope of onEnter", () => {
  it("entry scope is current in onEnter and its cleanup runs at stop", async () => {
    const logs: Record<string, string[]> = {};
    for (const build of BUILDS) {
      const lib = await load(build);
      const log: string[] = [];
      const Main = lib.defineScene("EntryScopeMain", () => {
        lib.onEnter(() => {
          const scope = lib.getCurrentScope();
          log.push(`scope ${scope?.meta.type} ${scope?.meta.name}`);
          scope?.onCleanup(() => void log.push("kit cleanup"));
        });
      });
      const engine = await lib.boot();
      await lib.start(engine, "EntryScopeMain", Main);
      await engine.stop();
      logs[build.name] = log;
    }

    const expected = ["scope zone entry", "kit cleanup"];
    expect(logs).toEqual({ default: expected, "keepAlive off": expected, lean: expected });
  }, 30_000);

  it("onCleanup in onEnter is accepted and runs at stop", async () => {
    const results: Record<string, { threw: boolean; beforeStop: number; atStop: number }> = {};
    for (const build of BUILDS) {
      const lib = await load(build);
      let runs = 0;
      let threw = false;
      const Main = lib.defineScene("EntryScopeCleanup", () => {
        lib.onEnter(() => {
          try {
            lib.onCleanup(() => void runs++);
          } catch {
            threw = true;
          }
        });
      });
      const engine = await lib.boot();
      await lib.start(engine, "EntryScopeCleanup", Main);
      const beforeStop = runs;
      await engine.stop();
      results[build.name] = { threw, beforeStop, atStop: runs - beforeStop };
    }

    const expected = { threw: false, beforeStop: 0, atStop: 1 };
    expect(results).toEqual({ default: expected, "keepAlive off": expected, lean: expected });
  });

  it("keepAlive off: replace runs the entry cleanup once before the next onEnter", async () => {
    const lib = await load({ name: "keepAlive off", keepAlive: false, nav: true });
    const log: string[] = [];
    const refused: string[] = [];
    const cleanup = lib.cleanupInto(refused);
    const A = lib.defineScene("EntryReplaceA", () => {
      lib.onEnter(() => {
        log.push("A enter");
        cleanup(() => void log.push("A cleanup"));
      });
    });
    const B = lib.defineScene("EntryReplaceB", () => {
      lib.onEnter(() => void log.push("B enter"));
    });
    const engine = await lib.boot();
    await lib.start(engine, "EntryReplaceA", A, B);
    await engine.tryInject("scenes")?.replace("EntryReplaceB");

    expect({ refused, log }).toEqual({ refused: [], log: ["A enter", "A cleanup", "B enter"] });
  });

  it("keepAlive off: re-entry twice runs each entry cleanup once", async () => {
    const lib = await load({ name: "keepAlive off", keepAlive: false, nav: true });
    const log: string[] = [];
    const refused: string[] = [];
    const cleanup = lib.cleanupInto(refused);
    let entries = 0;
    const A = lib.defineScene("EntryAgain", () => {
      lib.onEnter(() => {
        const id = ++entries;
        log.push(`enter ${id}`);
        cleanup(() => void log.push(`cleanup ${id}`));
      });
    });
    const engine = await lib.boot();
    await lib.start(engine, "EntryAgain", A);
    await engine.tryInject("scenes")?.replace("EntryAgain", { round: 1 });
    await engine.tryInject("scenes")?.replace("EntryAgain", { round: 2 });
    const beforeStop = [...log];
    await engine.stop();

    expect({ refused, beforeStop, atStop: log.slice(beforeStop.length) }).toEqual({
      refused: [],
      beforeStop: ["enter 1", "cleanup 1", "enter 2", "cleanup 2", "enter 3"],
      atStop: ["cleanup 3"],
    });
  });

  it("keepAlive off: stopping one engine runs only its own entry cleanup", async () => {
    const lib = await load({ name: "keepAlive off", keepAlive: false, nav: true });
    const cleaned: number[] = [];
    const refused: string[] = [];
    const cleanup = lib.cleanupInto(refused);
    let entries = 0;
    const A = lib.defineScene("EntryTwoEngines", () => {
      lib.onEnter(() => {
        const id = ++entries;
        cleanup(() => void cleaned.push(id));
      });
    });
    const first = await lib.boot();
    await lib.start(first, "EntryTwoEngines", A);
    const second = await lib.boot();
    await lib.start(second, "EntryTwoEngines", A);
    await first.stop();
    const afterFirst = [...cleaned];
    await second.stop();

    expect({ refused, afterFirst, afterSecond: cleaned }).toEqual({
      refused: [],
      afterFirst: [1],
      afterSecond: [1, 2],
    });
  });

  it("lean: stop runs onExit, then the entry cleanup, then the factory cleanup", async () => {
    const lib = await load({ name: "lean", keepAlive: true, nav: false });
    const log: string[] = [];
    const refused: string[] = [];
    const cleanup = lib.cleanupInto(refused);
    const Main = lib.defineScene("EntryLeanOrder", () => {
      lib.onCleanup(() => void log.push("factory cleanup"));
      lib.onEnter(() => cleanup(() => void log.push("entry cleanup")));
      lib.onExit(() => void log.push("exit"));
    });
    const engine = await lib.boot();
    await lib.start(engine, "EntryLeanOrder", Main);
    await engine.stop();

    expect({ refused, log }).toEqual({
      refused: [],
      log: ["exit", "entry cleanup", "factory cleanup"],
    });
  });
});
