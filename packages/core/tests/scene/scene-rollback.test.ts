/**
 * @file A failed `replace` puts the previous scene back. Every test goes through `startScenes`,
 * `engine.inject("scenes")` and `engine.advance` on a real engine.
 */

import { afterEach, describe, expect, it } from "vitest";
import { getCurrentScope } from "@gwenjs/kit";
import type { IGwenScope } from "@gwenjs/schema";

import { startScenes } from "../../src/bootstrap.js";
import type { GwenEngine } from "../../src/index.js";
import { onCleanup } from "../../src/index.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { defineSystem, onUpdate } from "../../src/system/index.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { stubValue } from "../helpers/stub-component";
import {
  boot,
  manifestOf,
  navigatorOf,
  plainScenes,
  rejectionOf,
  stopEngines,
} from "./support/scene-nav-harness.js";

afterEach(stopEngines);

const Hp = stubValue("SceneRollbackHp");
const Prefab = definePrefab([{ def: Hp, defaults: { value: 1 } }]);

/** What `onEnter` of a scene received: its params and its info. */
type Entry = readonly [Record<string, unknown> | undefined, unknown];

interface Menu {
  readonly scene: SceneFactory;
  readonly entries: Entry[];
  readonly ticks: () => number;
}

/**
 * A scene `Menu` with a ticking system. Its `onEnter` records what it got, and throws from the
 * entry number `failFrom` on (never when it is 0).
 */
function menuScene(failFrom = 0, failure: unknown = new Error("Menu rejects")): Menu {
  const entries: Entry[] = [];
  let ticks = 0;
  const Tick = defineSystem("RollbackMenuTick", () => {
    onUpdate(() => {
      ticks++;
    });
  });
  const scene = defineScene("Menu", () => {
    useSystem(Tick());
    onEnter((params, info) => {
      entries.push([params, info]);
      if (failFrom !== 0 && entries.length >= failFrom) throw failure;
    });
  });
  return { scene, entries, ticks: () => ticks };
}

type Mode = "async" | "sync" | "factory";

/** A scene `Bad` that fails in the given way with `failure`. */
function badScene(mode: Mode, failure: unknown): SceneFactory {
  return defineScene("Bad", () => {
    if (mode === "factory") throw failure;
    onEnter(
      mode === "sync"
        ? () => {
            throw failure;
          }
        : async () => {
            await Promise.resolve();
            throw failure;
          },
    );
  });
}

/** Record the scene names of the hook `scene:error` and, once asked, of `scene:enter`. */
function watch(engine: GwenEngine): { errors: string[]; enters: string[]; listen(): void } {
  const errors: string[] = [];
  const enters: string[] = [];
  engine.hooks.hook("scene:error", (payload) => void errors.push(payload.scene));
  return {
    errors,
    enters,
    listen() {
      engine.hooks.hook("scene:enter", (name) => void enters.push(name));
    },
  };
}

/** Enter `Menu` with `{ slot: 2 }`, fail `replace("Bad")`, and report what is left. */
async function failBad(mode: Mode) {
  const engine = await boot();
  const failure = new Error("Bad fails");
  const menu = menuScene();
  const seen = watch(engine);
  await startScenes(
    engine,
    manifestOf(...plainScenes("Start"), menu.scene, badScene(mode, failure)),
    "Start",
  );
  const navigator = navigatorOf(engine);
  await navigator.replace("Menu", { slot: 2 });
  seen.listen();

  const rejected = await rejectionOf(navigator.replace("Bad"));
  const ticksBefore = menu.ticks();
  await engine.advance(1 / 60);

  return {
    sameError: rejected === failure,
    current: navigator.current,
    history: [...navigator.history],
    stack: [...navigator.stack],
    entries: menu.entries,
    enters: seen.enters,
    errors: seen.errors,
    holds: [...engine.time.simulationHoldReasons],
    ticked: menu.ticks() - ticksBefore,
  };
}

const MENU_TWICE: Entry[] = [
  [{ slot: 2 }, { from: "Start", fresh: true }],
  [{ slot: 2 }, { from: "Bad", fresh: true }],
];

describe("replace rollback", () => {
  it("a rejecting onEnter puts the previous scene back with its params", async () => {
    expect(await failBad("async")).toEqual({
      sameError: true,
      current: "Menu",
      history: ["Menu"],
      stack: ["Menu"],
      entries: MENU_TWICE,
      enters: ["Menu"],
      errors: ["Bad"],
      holds: [],
      ticked: 1,
    });
  });

  it("a sync throw in onEnter puts the previous scene back", async () => {
    expect(await failBad("sync")).toEqual({
      sameError: true,
      current: "Menu",
      history: ["Menu"],
      stack: ["Menu"],
      entries: MENU_TWICE,
      enters: ["Menu"],
      errors: ["Bad"],
      holds: [],
      ticked: 1,
    });
  });

  it("a throw in the factory puts the previous scene back", async () => {
    expect(await failBad("factory")).toEqual({
      sameError: true,
      current: "Menu",
      history: ["Menu"],
      stack: ["Menu"],
      entries: MENU_TWICE,
      enters: ["Menu"],
      errors: ["Bad"],
      holds: [],
      ticked: 1,
    });
  });

  it("a failed re-entry enters the same scene again", async () => {
    const engine = await boot();
    const failure = new Error("level 99 fails");
    const levels: unknown[] = [];
    let ticks = 0;
    const Tick = defineSystem("RollbackLevelTick", () => {
      onUpdate(() => {
        ticks++;
      });
    });
    const Level = defineScene("Level", () => {
      useSystem(Tick());
      onEnter((params) => {
        if (params?.level === 99) throw failure;
        levels.push(params?.level);
      });
    });
    await startScenes(engine, manifestOf(...plainScenes("Start"), Level), "Start");
    const navigator = navigatorOf(engine);
    await navigator.replace("Level", { level: 1 });

    const rejected = await rejectionOf(navigator.replace("Level", { level: 99 }));
    const before = ticks;
    await engine.advance(1 / 60);

    expect({
      sameError: rejected === failure,
      current: navigator.current,
      history: [...navigator.history],
      levels,
      holds: [...engine.time.simulationHoldReasons],
      ticked: ticks - before,
    }).toEqual({
      sameError: true,
      current: "Level",
      history: ["Level"],
      levels: [1, 1],
      holds: [],
      ticked: 1,
    });
  });

  it("a failed rollback leaves no scene and keeps its history entry", async () => {
    const engine = await boot();
    const failure = new Error("Bad fails");
    const menu = menuScene(2);
    const seen = watch(engine);
    await startScenes(
      engine,
      manifestOf(...plainScenes("Start"), menu.scene, badScene("async", failure)),
      "Start",
    );
    const navigator = navigatorOf(engine);
    await navigator.replace("Menu", { slot: 2 });
    seen.listen();

    const rejected = await rejectionOf(navigator.replace("Bad"));

    expect({
      sameError: rejected === failure,
      current: navigator.current,
      history: [...navigator.history],
      stack: [...navigator.stack],
      errors: seen.errors,
      enters: seen.enters,
      holds: [...engine.time.simulationHoldReasons],
    }).toEqual({
      sameError: true,
      current: null,
      history: ["Menu"],
      stack: [],
      errors: ["Bad", "Menu"],
      enters: [],
      holds: [],
    });
  });

  it("a replace after a failed one is ok", async () => {
    const single = await boot();
    const double = await boot();
    const failure = new Error("Bad fails");
    const pairs = [
      [single, menuScene()],
      [double, menuScene(2)],
    ] as const;
    for (const [engine, menu] of pairs) {
      await startScenes(
        engine,
        manifestOf(...plainScenes("Start", "Other"), menu.scene, badScene("sync", failure)),
        "Start",
      );
      await navigatorOf(engine).replace("Menu", { slot: 2 });
      await rejectionOf(navigatorOf(engine).replace("Bad"));
    }

    const afterSingle = await navigatorOf(single).replace("Other");
    const afterDouble = await navigatorOf(double).replace("Other");

    expect({
      afterSingle,
      afterDouble,
      histories: [[...navigatorOf(single).history], [...navigatorOf(double).history]],
      holds: [[...single.time.simulationHoldReasons], [...double.time.simulationHoldReasons]],
    }).toEqual({
      afterSingle: { ok: true, scene: "Other", from: "Menu" },
      afterDouble: { ok: true, scene: "Other", from: null },
      histories: [["Other"], ["Other"]],
      holds: [[], []],
    });
  });

  it("200 replace cycles leave no disposable", async () => {
    const engine = await boot();
    const born: IGwenScope[] = [];
    const lives: IGwenScope[] = [];
    let cleanups = 0;
    const Thing = defineActor(Prefab, () => {
      const scope = getCurrentScope();
      if (scope !== null) born.push(scope);
    });
    await engine.use(Thing._plugin);
    const loose = engine.run(() => useActor(Thing));
    engine.hooks.hook("engine:update", () => {
      loose.spawn();
    });
    const counted = (name: string): SceneFactory =>
      defineScene(name, () => {
        const scope = getCurrentScope();
        if (scope !== null) lives.push(scope);
        onCleanup(() => {
          cleanups++;
        });
      });
    await startScenes(engine, manifestOf(counted("A"), counted("B")), "A");
    const navigator = navigatorOf(engine);
    const sizeBefore = engine.disposables.size;

    for (let cycle = 0; cycle < 200; cycle++) {
      await navigator.replace(cycle % 2 === 0 ? "B" : "A");
    }
    const sizeAfter = engine.disposables.size;
    await engine.advance(1 / 60);
    const beforeStop = cleanups;
    await engine.stop();

    expect({
      current: navigator.current,
      sizes: [sizeBefore, sizeAfter],
      cleanups: [beforeStop, cleanups],
      frameOwnerIsLive: born[0]?.owner === lives[lives.length - 1],
    }).toEqual({
      current: "A",
      sizes: [sizeBefore, sizeBefore],
      cleanups: [200, 201],
      frameOwnerIsLive: true,
    });
  });

  it("a failed replace leaves the other engine unchanged", async () => {
    const first = await boot();
    const second = await boot();
    const failure = new Error("Bad fails");
    for (const engine of [first, second]) {
      await startScenes(
        engine,
        manifestOf(...plainScenes("Start"), menuScene().scene, badScene("async", failure)),
        "Start",
      );
      await navigatorOf(engine).replace("Menu", { slot: 2 });
    }
    const releaseSecond = second.time.holdSimulation("probe");

    try {
      const rejected = await rejectionOf(navigatorOf(first).replace("Bad"));

      expect({
        sameError: rejected === failure,
        first: [navigatorOf(first).current, [...first.time.simulationHoldReasons]],
        second: [navigatorOf(second).current, [...second.time.simulationHoldReasons]],
      }).toEqual({
        sameError: true,
        first: ["Menu", []],
        second: ["Menu", ["probe"]],
      });
    } finally {
      releaseSecond();
    }
  });

  it("a replace keeps the old history entry until the target is in", async () => {
    const engine = await boot();
    const order: string[] = [];
    const histories: string[][] = [];
    const Menu = defineScene("Menu", () => {
      onCleanup(() => {
        order.push("cleanup:Menu");
      });
    });
    const Game = defineScene("Game", () => {
      onEnter(() => {
        order.push("onEnter:Game");
        histories.push([...navigatorOf(engine).history]);
      });
    });
    await startScenes(engine, manifestOf(Menu, Game), "Menu");
    engine.hooks.hook("scene:beforeLeave", (name) => void order.push(`beforeLeave:${name}`));
    engine.hooks.hook("scene:leave", (name) => void order.push(`leave:${name}`));
    engine.hooks.hook("scene:enter", (name) => void order.push(`enter:${name}`));

    await navigatorOf(engine).replace("Game");
    histories.push([...navigatorOf(engine).history]);

    expect({ order, histories }).toEqual({
      order: ["beforeLeave:Menu", "cleanup:Menu", "leave:Menu", "onEnter:Game", "enter:Game"],
      histories: [["Menu"], ["Game"]],
    });
  });
});
