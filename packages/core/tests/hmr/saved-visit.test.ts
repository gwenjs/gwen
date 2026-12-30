/** Dev only: a saved system or layout keeps its new code at each later use (#2300). */
import { afterEach, describe, expect, it } from "vitest";
import { definePlugin } from "@gwenjs/kit/plugin";

import { defineLayout } from "../../src/actor/runtime/define-layout";
import { useLayout } from "../../src/actor/runtime/use-layout";
import * as bootstrap from "../../src/bootstrap.js";
import { useEngine } from "../../src/engine/engine-local.js";
import { hotReplaceLayout, hotReplaceSystem } from "../../src/hmr-entry.js";
import type { GwenEngine } from "../../src/index.js";
import { defineScene, onEnter, onPreload, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import {
  defineSystem,
  onUpdate,
  type DiscoverablePlugin,
} from "../../src/system/runtime/define-system";
import {
  boot,
  gate,
  manifestOf,
  navigatorOf,
  plainScenes,
  stopEngines,
} from "../scene/support/scene-nav-harness.js";

/** The tag of each system setup and layout load, in order. */
const setups: string[] = [];
/** The tag of each system tick, in order. */
const ticks: string[] = [];

afterEach(async () => {
  setups.length = 0;
  ticks.length = 0;
  await stopEngines();
});

/** The system `Counter` as one version of its file defines it. */
const system = (tag: string) =>
  defineSystem("Counter", () => {
    setups.push(tag);
    onUpdate(() => void ticks.push(tag));
  });

/** What the next frame of `engine` ticks. */
async function frame(engine: GwenEngine): Promise<string[]> {
  ticks.length = 0;
  await engine.advance(0.016);
  return ticks.splice(0);
}

/** The scene file of `Level`: it is not run again by a save of the system file. */
const levelOf = (plugin: () => DiscoverablePlugin, keepAlive = false) =>
  defineScene("Level", () => void useSystem(plugin()), { keepAlive });

/** An engine on `Menu`, with `Level` and an overlay `Pause` registered. */
async function game(Level: SceneFactory) {
  const engine = await boot();
  const Pause = defineScene("Pause", () => {}, { overlay: "modal" });
  const scenes = manifestOf(Level, Pause, ...plainScenes("Menu", "Side"));
  await bootstrap.startScenes(engine, scenes, "Menu");
  const nav = navigatorOf(engine);
  /** Leave for `Menu`, enter `Level` again, and tick one frame. */
  const visit = async (): Promise<string[]> => {
    await nav.replace("Menu");
    await nav.replace("Level");
    return frame(engine);
  };
  return { engine, nav, visit };
}

describe.runIf(__GWEN_DEV__)("a saved system runs its new code", () => {
  it("three saves", async () => {
    let current = system("v0");
    const Old = current;
    const { engine, visit } = await game(levelOf(() => Old()));
    await visit();

    const seen: unknown[] = [];
    for (const tag of ["v1", "v2", "v3"]) {
      const next = system(tag);
      const report = await hotReplaceSystem(current, next);
      current = next;
      seen.push({ report, live: await frame(engine), again: await visit() });
    }

    const applied = { status: "applied", kind: "system", name: "Counter", count: 1 };
    expect(seen).toEqual(
      ["v1", "v2", "v3"].map((tag) => ({ report: applied, live: [tag], again: [tag] })),
    );
  });

  it("two engines", async () => {
    const Old = system("old");
    const Level = levelOf(() => Old());
    const live = await game(Level);
    const left = await game(Level);
    await live.visit();
    await left.visit();
    await left.nav.replace("Menu");

    const report = await hotReplaceSystem(Old, system("new"));

    expect({
      count: report.status === "applied" ? report.count : -1,
      live: await frame(live.engine),
      left: await left.visit(),
      liveAgain: await live.visit(),
    }).toEqual({ count: 1, live: ["new"], left: ["new"], liveAgain: ["new"] });
  });

  it("a version used before its swap", async () => {
    const Old = system("v0");
    const V1 = system("v1");
    const first = await boot();
    await first.use(Old());
    const early = await boot();
    await early.use(V1());
    setups.length = 0;

    await hotReplaceSystem(Old, V1);
    const atSwap = setups.splice(0);
    await hotReplaceSystem(V1, system("v2"));
    const later = await boot();
    await later.use(Old());

    expect({
      atSwap,
      first: await frame(first),
      early: await frame(early),
      later: await frame(later),
    }).toEqual({ atSwap: ["v1"], first: ["v2"], early: ["v2"], later: ["v2"] });
  });

  it("overlay or sleep", async () => {
    const V0 = system("v0");
    const V1 = system("v1");
    const covered = await game(levelOf(() => V0()));
    await covered.visit();
    await covered.nav.push("Pause");
    await hotReplaceSystem(V0, V1);
    await covered.nav.close("Pause");
    const afterClose = await frame(covered.engine);
    const freshAfterOverlay = await covered.visit();

    const W0 = system("w0");
    const asleep = await game(levelOf(() => W0(), true));
    await asleep.visit();
    await asleep.nav.push("Side");
    await hotReplaceSystem(W0, system("w1"));
    await asleep.nav.back();
    const afterWake = await frame(asleep.engine);
    setups.length = 0;
    const freshAfterSleep = await asleep.visit();

    expect({ afterClose, freshAfterOverlay, afterWake, freshAfterSleep, setups }).toEqual({
      afterClose: ["v1"],
      freshAfterOverlay: ["v1"],
      afterWake: ["w1"],
      freshAfterSleep: ["w1"],
      setups: ["w1"],
    });
  });

  it("preload then revisit", async () => {
    const Old = system("old");
    const hold = gate();
    const Level = defineScene("Level", () => {
      useSystem(Old());
      onPreload(() => hold.promise);
    });
    const { engine, nav, visit } = await game(Level);
    const entering = nav.replace("Level");

    await hotReplaceSystem(Old, system("new"));
    hold.open();
    await entering;

    expect({ first: await frame(engine), again: await visit() }).toEqual({
      first: ["new"],
      again: ["new"],
    });
  });

  it("used by a plugin", async () => {
    const Old = system("old");
    const kit = definePlugin(() => ({
      name: "SavedVisitKit",
      async setup() {
        await useEngine().use(Old());
      },
    }));
    const first = await boot();
    await first.use(kit());

    await hotReplaceSystem(Old, system("new"));
    const second = await boot();
    await second.use(kit());

    expect({ first: await frame(first), second: await frame(second) }).toEqual({
      first: ["new"],
      second: ["new"],
    });
  });

  it("bad save, then good", async () => {
    const Old = system("old");
    const Broken = defineSystem("Counter", () => {
      throw new Error("setup boom");
    });
    const { nav, visit } = await game(levelOf(() => Old()));
    await visit();

    const thrown = await hotReplaceSystem(Old, Broken);
    await nav.replace("Menu");
    await hotReplaceSystem(Broken, system("good"));

    expect({
      failed: thrown.status === "applied" ? thrown.failed : -1,
      again: await visit(),
    }).toEqual({ failed: 1, again: ["good"] });
  });

  it("left, same argument", async () => {
    const versionOf = (tag: string) =>
      defineSystem("Counter", (who: string) => {
        onUpdate(() => void ticks.push(`${tag}:${who}`));
      });
    const Old = versionOf("old");
    const { nav, visit } = await game(levelOf(() => Old("hero")));
    await visit();
    await nav.replace("Menu");

    await hotReplaceSystem(Old, versionOf("new"));

    expect(await visit()).toEqual(["new:hero"]);
  });

  it("unvisited, two saves", async () => {
    const Old = system("v0");
    const V1 = system("v1");
    const { visit } = await game(levelOf(() => Old()));

    const first = await hotReplaceSystem(Old, V1);
    const second = await hotReplaceSystem(V1, system("v2"));

    const unused = { status: "applied", kind: "system", name: "Counter", count: 0 };
    expect({ first, second, entered: await visit() }).toEqual({
      first: unused,
      second: unused,
      entered: ["v2"],
    });
  });

  it("plugin made early", async () => {
    const Old = system("old");
    const early = Old();
    const unused = await game(levelOf(() => early));
    const Live = system("first");
    const reused = Live();
    const live = await game(levelOf(() => reused));
    await live.visit();

    await hotReplaceSystem(Old, system("new"));
    await hotReplaceSystem(Live, system("second"));

    const entered = await unused.visit();
    const again = await live.visit();
    await live.nav.replace("Menu");
    expect({ entered, again, afterLeave: await frame(live.engine) }).toEqual({
      entered: ["new"],
      again: ["second"],
      afterLeave: [],
    });
  });

  it("comes back", async () => {
    const A = system("a");
    const B = system("b");
    const { visit } = await game(levelOf(() => A()));
    await visit();

    await hotReplaceSystem(A, B);
    const saved = await visit();
    await hotReplaceSystem(B, A);
    const undone = await visit();

    expect({ saved, undone }).toEqual({ saved: ["b"], undone: ["a"] });
  });

  it("unused, then used", async () => {
    const Old = system("old");
    const engine = await boot();

    const report = await hotReplaceSystem(Old, system("new"));
    await engine.use(Old());

    expect({ report, ticked: await frame(engine) }).toEqual({
      report: { status: "applied", kind: "system", name: "Counter", count: 0 },
      ticked: ["new"],
    });
  });
});

/** A layout whose load logs `tag`. */
const layout = (tag: string) =>
  defineLayout(() => {
    setups.push(tag);
    return {};
  });

/** A new engine with one loaded handle of `definition`. */
async function loaded(definition: ReturnType<typeof layout>): Promise<GwenEngine> {
  const engine = await boot();
  await engine.run(() => useLayout(definition, { lazy: true })).load();
  return engine;
}

/** The report of a layout save that reloaded `count` handles. */
const reloaded = (count: number) => ({
  status: "applied",
  kind: "layout",
  name: "anonymous",
  count,
});

describe.runIf(__GWEN_DEV__)("a saved layout runs its new code", () => {
  it("a layout used before its swap", async () => {
    const Old = layout("v0");
    const V1 = layout("v1");
    const engine = await loaded(Old);
    await engine.run(() => useLayout(V1, { lazy: true })).load();
    setups.length = 0;

    const saved = await hotReplaceLayout(Old, V1);
    const atSave = setups.splice(0);
    const again = await hotReplaceLayout(V1, layout("v2"));

    expect({ saved, atSave, again, atNext: setups }).toEqual({
      saved: reloaded(1),
      atSave: ["v1"],
      again: reloaded(2),
      atNext: ["v2", "v2"],
    });
  });

  it("only the saved layout was loaded", async () => {
    const Old = layout("v0");
    const V1 = layout("v1");
    const V2 = layout("v2");
    const early = await loaded(V1);
    setups.length = 0;

    const saved = await hotReplaceLayout(Old, V1);
    const again = await hotReplaceLayout(V1, V2);
    const atNext = setups.splice(0);
    await loaded(Old);
    const later = setups.splice(0);
    await early.stop();
    const stopped = await hotReplaceLayout(V2, layout("v3"));

    expect({ saved, again, atNext, later, stopped, atStop: setups }).toEqual({
      saved: reloaded(0),
      again: reloaded(1),
      atNext: ["v2"],
      later: ["v2"],
      stopped: reloaded(1),
      atStop: ["v3"],
    });
  });

  it("layout, 1 and 2 saves", async () => {
    const Once = layout("once:v0");
    const Twice = layout("twice:v0");
    const TwiceV1 = layout("twice:v1");
    const Level = defineScene("Level", () => {
      const once = useLayout(Once, { lazy: true });
      const twice = useLayout(Twice, { lazy: true });
      onEnter(() => {
        void once.load();
        void twice.load();
      });
    });
    const { nav } = await game(Level);

    await hotReplaceLayout(Once, layout("once:v1"));
    await hotReplaceLayout(Twice, TwiceV1);
    await hotReplaceLayout(TwiceV1, layout("twice:v2"));
    await nav.replace("Level");

    expect(setups).toEqual(["once:v1", "twice:v2"]);
  });
});
