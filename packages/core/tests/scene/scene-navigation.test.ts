/**
 * @file Scene navigation queue: one request at a time, the last one wins, one result. Every test
 * starts a real engine with `startScenes` and reaches the navigator with `engine.inject("scenes")`.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { GwenSceneNavigator, NavigationResult } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { createEngine } from "../../src/node.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";

const engines: GwenEngine[] = [];

async function boot(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 64 });
  engines.push(engine);
  await engine.startExternal();
  return engine;
}

afterEach(async () => {
  let failure: { error: unknown } | undefined;
  for (const engine of engines.splice(0)) {
    try {
      await engine.stop();
    } catch (error) {
      failure ??= { error };
    }
  }
  if (failure) throw failure.error;
});

/** A manifest that registers each given scene. */
function manifestOf(
  ...scenes: SceneFactory[]
): (registry: { register(s: SceneFactory): void }) => void {
  return (registry) => {
    for (const scene of scenes) registry.register(scene);
  };
}

/** The navigator of `engine`. A missing one fails here, on an assertion, not on a later read. */
function navigatorOf(engine: GwenEngine): GwenSceneNavigator {
  const navigator = engine.tryInject("scenes");
  expect(navigator).toBeDefined();
  if (navigator === undefined) throw new Error("no scenes navigator was provided");
  return navigator;
}

/** A scene that logs `enter:<name>` in `log` when it is entered. */
function loggedScene(name: string, log: string[]): SceneFactory {
  return defineScene(name, () => {
    onEnter(() => {
      log.push(`enter:${name}`);
    });
  });
}

describe("scene navigation queue", () => {
  it("last request wins", async () => {
    const engine = await boot();
    const log: string[] = [];
    const [A, B, C] = [loggedScene("A", log), loggedScene("B", log), loggedScene("C", log)];
    await startScenes(engine, manifestOf(A, B, C), "A");
    const navigator = navigatorOf(engine);

    const first = navigator.replace("B");
    const second = navigator.replace("C");
    const results = await Promise.all([first, second]);

    expect({ results, log, current: navigator.current }).toEqual({
      results: [
        { ok: false, reason: "superseded" },
        { ok: true, scene: "C", from: "A" },
      ],
      log: ["enter:A", "enter:C"],
      current: "C",
    });
  });

  it("identical request shares the promise", async () => {
    const engine = await boot();
    const log: string[] = [];
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let seen: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      seen = resolve;
    });
    const A = defineScene("A", () => {
      onExit(async () => {
        seen();
        await gate;
      });
    });
    const B = loggedScene("B", log);
    try {
      await startScenes(engine, manifestOf(A, B), "A");
      const navigator = navigatorOf(engine);

      const twice = [navigator.replace("B", { n: 1 }), navigator.replace("B", { n: 1 })];
      await started; // the request is running: A is leaving
      const during = navigator.replace("B", { n: 1 });
      open();
      const results = await Promise.all([...twice, during]);

      expect({
        samePair: twice[0] === twice[1],
        sameRunning: twice[0] === during,
        oks: results.map((result) => result.ok),
        log,
      }).toEqual({ samePair: true, sameRunning: true, oks: [true, true, true], log: ["enter:B"] });
    } finally {
      open(); // the engine stop must never wait on this gate
    }
  });

  it("system replacing twice per frame", async () => {
    const engine = await boot();
    const scenes = (): GwenSceneNavigator => navigatorOf(engine);
    const entered: number[] = [];
    const results: Promise<NavigationResult>[] = [];
    let factories = 0;
    let index = 1;
    let reached = false;
    let sawDeadLevel = false;
    let secondLevelTicks = 0;
    const Hp = stubValue("NavigationHp");
    const Hero = defineActor(definePrefab([{ def: Hp, defaults: { value: 1 } }]), () => {});
    await engine.use(Hero._plugin);
    const Asker = defineSystem("NavigationAsker", () => {
      onUpdate(() => {
        if (!reached) return;
        for (let ask = 0; ask < 2; ask++) {
          results.push(scenes().replace("Level", { index: index + 1 }));
        }
      });
    });
    const Watcher = defineSystem("NavigationWatcher", (hero: { count(): number }) => {
      onUpdate(() => {
        if (hero.count() === 0) sawDeadLevel = true;
        if (index === 2) secondLevelTicks++;
      });
    });
    const Level = defineScene("Level", () => {
      factories++;
      const hero = useActor(Hero);
      useSystem(Asker());
      useSystem(Watcher(hero));
      onEnter((params) => {
        index = typeof params?.index === "number" ? params.index : 1;
        entered.push(index);
        reached = false;
        hero.spawn();
      });
    });
    await startScenes(engine, manifestOf(Level), "Level");
    reached = true;

    for (let frame = 0; frame < 10 && entered.length < 2; frame++) await engine.advance(1 / 60);
    for (let frame = 0; frame < 40; frame++) await engine.advance(1 / 60);
    const settled = await Promise.all(results);

    expect({
      entered,
      factories,
      allOk: settled.length > 0 && settled.every((result) => result.ok),
      sawDeadLevel,
      secondLevelTicked: secondLevelTicks > 0,
    }).toEqual({
      entered: [1, 2],
      factories: 2,
      allOk: true,
      sawDeadLevel: false,
      secondLevelTicked: true,
    });
  });

  it("replace in onUpdate enters after the frame", async () => {
    const engine = await boot();
    const order: string[] = [];
    let asked: Promise<NavigationResult> | undefined;
    const Asker = defineSystem("NavigationOnce", () => {
      let done = false;
      onUpdate(() => {
        if (done) return;
        done = true;
        asked = navigatorOf(engine).replace("B");
        order.push(`update:${navigatorOf(engine).current}`);
      });
    });
    const A = defineScene("A", () => {
      useSystem(Asker());
    });
    const B = defineScene("B", () => {
      onEnter(() => {
        order.push("enter:B");
      });
    });
    // An async handler of the last phase: the frame yields here, many ticks long.
    engine.hooks.hook("engine:afterTick", async () => {
      for (let tick = 0; tick < 25; tick++) await Promise.resolve();
      order.push(`afterTick:${navigatorOf(engine).current}`);
    });
    await startScenes(engine, manifestOf(A, B), "A");

    await engine.advance(1 / 60);
    const result = await asked;

    expect({ order, result, current: navigatorOf(engine).current }).toEqual({
      order: ["update:A", "afterTick:A", "enter:B"],
      result: { ok: true, scene: "B", from: "A" },
      current: "B",
    });
  });

  it("two engines two navigators", async () => {
    const first = await boot();
    const second = await boot();
    const logs: Record<string, string[]> = { first: [], second: [] };
    const scenesOf = (log: string[]): SceneFactory[] => [
      loggedScene("A", log),
      loggedScene("B", log),
    ];
    await startScenes(first, manifestOf(...scenesOf(logs.first ?? [])), "A");
    await startScenes(second, manifestOf(...scenesOf(logs.second ?? [])), "A");
    const [one, two] = [navigatorOf(first), navigatorOf(second)];

    await one.replace("B");

    expect({
      distinct: one !== two,
      currents: [one.current, two.current],
      logs,
    }).toEqual({
      distinct: true,
      currents: ["B", "A"],
      logs: { first: ["enter:A", "enter:B"], second: ["enter:A"] },
    });
  });

  it("startScenes provides the navigator", async () => {
    const unknown = await boot();
    const known = await boot();
    const bare = await boot();
    const log: string[] = [];
    const before = unknown.disposables.size;
    const provideBefore = unknown.tryInject("scenes");

    const none = await startScenes(unknown, manifestOf(loggedScene("A", log)), "Nope");
    const missing = await startScenes(unknown, manifestOf(), undefined);
    await startScenes(known, manifestOf(loggedScene("A", log)), "A");
    const bareBefore = bare.disposables.size;
    await startScenes(bare, manifestOf(), undefined);

    expect({
      before: provideBefore,
      results: [none, missing],
      disposables: [unknown.disposables.size - before, bare.disposables.size - bareBefore],
      bareCurrent: navigatorOf(bare).current,
      unknownCurrent: navigatorOf(unknown).current,
      knownCurrent: navigatorOf(known).current,
      log,
    }).toEqual({
      before: undefined,
      results: [undefined, undefined],
      disposables: [0, 0],
      bareCurrent: null,
      unknownCurrent: null,
      knownCurrent: "A",
      log: ["enter:A"],
    });
  });
});
