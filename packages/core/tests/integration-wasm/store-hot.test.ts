/** On real wasm, a dev hot swap keeps the store states of what it replaces. */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, defineLayout, definePrefab, useActor, useLayout } from "../../src/actor";
import { startScenes } from "../../src/bootstrap.js";
import {
  hotReplaceActor,
  hotReplaceLayout,
  hotReplaceScene,
  hotReplaceSystem,
} from "../../src/hmr-entry.js";
import { defineScene, onEnter, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { defineStore, useStore } from "../../src/store-entry.js";
import type { StoreDefinition } from "../../src/store-entry.js";
import { defineSystem, onUpdate } from "../../src/system/index";
import * as scenes from "../scene/support/scene-nav-harness.js";

afterEach(scenes.stopEngines);

interface State {
  score: number;
  lives?: number;
}

/** A new `scene` store named `name`, as a module that runs again makes one. */
const sceneStore = (name: string): StoreDefinition<State> =>
  defineStore(name, (): State => ({ score: 0 }), { scope: "scene" });

async function start(...list: SceneFactory[]) {
  const engine = await scenes.boot();
  await startScenes(engine, scenes.manifestOf(...list), list[0]?.sceneName);
  return { engine, navigator: scenes.navigatorOf(engine) };
}

/** The last state read into `seen`, failing when there is none. */
function last(seen: readonly State[]): State {
  return seen.at(-1) ?? expect.fail("no state was read");
}

/** Versions of the scene `Level`: each reads a new `run` store, `broken` throws there. */
function levels(seen: State[]) {
  return (broken?: "factory" | "onEnter"): SceneFactory => {
    const Run = sceneStore("run");
    return defineScene("Level", () => {
      seen.push(useStore(Run));
      if (broken === "factory") throw new Error("broken factory");
      onEnter(() => {
        if (broken === "onEnter") throw new Error("broken onEnter");
      });
    });
  };
}

describe.runIf(__GWEN_DEV__)("a hot swap and the stores", () => {
  it("a scene swap keeps its store", async () => {
    const seen: State[] = [];
    const level = levels(seen);
    const first = level();
    const { navigator } = await start(first, ...scenes.plainScenes("Menu"));
    const state = last(seen);
    state.score = 5;

    const report = await hotReplaceScene(first, level());
    expect(report).toEqual({ status: "applied", kind: "scene", name: "Level", count: 1 });
    expect(last(seen)).toBe(state);
    expect(last(seen).score).toBe(5);

    await navigator.replace("Menu");
    await navigator.replace("Level");
    expect(seen).toHaveLength(3);
    expect(last(seen).score).toBe(0);
  });

  it("an overlay swap keeps each store", async () => {
    const seen: State[] = [];
    const pause = () => {
      const Bag = sceneStore("bag");
      return defineScene("Pause", () => void seen.push(useStore(Bag)), { overlay: "modal" });
    };
    const first = pause();
    const Base = defineScene("Base", () => {});
    for (const score of [5, 7]) {
      const { navigator } = await start(Base, first);
      await navigator.push("Pause");
      last(seen).score = score;
    }
    const [one, two] = seen;

    const report = await hotReplaceScene(first, pause());
    expect(report).toEqual({ status: "applied", kind: "scene", name: "Pause", count: 2 });
    expect(seen).toHaveLength(4);
    expect(seen[2]).toBe(one);
    expect(seen[3]).toBe(two);
    expect([seen[2]?.score, seen[3]?.score]).toEqual([5, 7]);
  });

  it("a new field restarts one store", async () => {
    const run: State[] = [];
    const other: State[] = [];
    const level = (fresh: () => State) => {
      const Run = defineStore("run", fresh, { scope: "scene" });
      const Other = sceneStore("other");
      return defineScene("Level", () => {
        run.push(useStore(Run));
        other.push(useStore(Other));
      });
    };
    const first = level(() => ({ score: 0 }));
    await start(first);
    last(run).score = 5;
    last(other).score = 5;

    const wider = level(() => ({ score: 0, lives: 3 }));
    await hotReplaceScene(first, wider);
    expect(last(run)).toStrictEqual({ score: 0, lives: 3 });
    expect(other).toHaveLength(2);
    expect(other[1]).toBe(other[0]);
    expect(last(other).score).toBe(5);
  });

  it("two broken saves keep the store", async () => {
    const seen: State[] = [];
    const level = levels(seen);
    const [first, thrown, refused, good] = [level(), level("factory"), level("onEnter"), level()];
    const { navigator } = await start(first);
    const state = last(seen);
    state.score = 5;

    await hotReplaceScene(first, thrown);
    await hotReplaceScene(thrown, refused);
    await hotReplaceScene(refused, good);
    expect(seen).toHaveLength(4);
    expect(navigator.current).toBe("Level");
    expect(last(seen)).toBe(state);
    expect(last(seen).score).toBe(5);
  });

  it("leaving a broken entry drops its store", async () => {
    const seen: State[] = [];
    const level = levels(seen);
    const [first, broken, good] = [level(), level("factory"), level()];
    const bags: State[] = [];
    const pause = (fails: boolean) => {
      const Bag = sceneStore("bag");
      const open = () => {
        bags.push(useStore(Bag));
        if (fails) throw new Error("broken factory");
      };
      return defineScene("Pause", open, { overlay: "modal" });
    };
    const [open, closed, reopened] = [pause(false), pause(true), pause(false)];
    const { navigator } = await start(first, ...scenes.plainScenes("Menu"), open);
    last(seen).score = 5;
    await hotReplaceScene(first, broken);
    await hotReplaceScene(broken, good);
    expect(last(seen).score).toBe(5);

    const [again, fixed] = [level("factory"), level()];
    await hotReplaceScene(good, again);
    await navigator.replace("Menu");
    await hotReplaceScene(again, fixed);
    await navigator.replace("Level");
    expect(last(seen).score).toBe(0);
    // The new entry is a state of its own: a later broken save keeps it, not the dropped one.
    last(seen).score = 3;
    const [bad, fine] = [level("factory"), level()];
    await hotReplaceScene(fixed, bad);
    await hotReplaceScene(bad, fine);
    expect(last(seen).score).toBe(3);

    await navigator.push("Pause");
    last(bags).score = 5;
    await hotReplaceScene(open, closed);
    expect(navigator.stack).toEqual(["Level"]);
    await hotReplaceScene(closed, reopened);
    await navigator.push("Pause");
    expect(last(bags).score).toBe(0);
  });

  it("swapped setups read the scene store", async () => {
    const seen: Record<string, State[]> = {};
    const read = (who: string, store: StoreDefinition<State>) =>
      void (seen[who] ??= []).push(useStore(store));
    const firstOf = (who: string) => seen[who]?.[0];
    const Run = sceneStore("run");
    const sys = (tag: string, fails = false) =>
      defineSystem("hot-store-system", () => {
        if (fails) throw new Error("broken setup");
        read(`system ${tag}`, Run);
      });
    const unit = (tag: string) =>
      defineActor("HotStoreUnit", definePrefab([]), () => {
        read(`actor ${tag}`, Run);
        return {};
      });
    const town = (tag: string) =>
      defineLayout(() => {
        read(`layout ${tag}`, Run);
        return {};
      });
    const [system, broken, system2] = [sys("v1"), sys("broken", true), sys("v2")];
    const [actor, actor2] = [unit("v1"), unit("v2")];
    const [layout, layout2] = [town("v1"), town("v2")];
    const Level = defineScene("Level", () => {
      read("scene", Run);
      useSystem(system());
      const units = useActor(actor);
      const loaded = useLayout(layout, { lazy: true });
      onEnter(async () => {
        units.spawn(undefined);
        await loaded.load();
      });
    });
    const { engine } = await start(Level);
    const state = firstOf("scene") ?? expect.fail("the scene did not run");
    state.score = 5;

    await hotReplaceSystem(system, broken);
    const applied = [
      await hotReplaceSystem(broken, system2),
      await hotReplaceActor(actor, actor2),
      await hotReplaceLayout(layout, layout2),
    ];
    expect(applied).toMatchObject([{ count: 1 }, { count: 1 }, { count: 1 }]);
    expect(firstOf("system v2")).toBe(state);
    expect(firstOf("actor v2")).toBe(state);
    expect(firstOf("layout v2")).toBe(state);
    expect(state.score).toBe(5);
    await engine.stop();

    // An inline actor that outlives its scene: the swap hands the instance to the new code.
    const arena = (tag: string, fresh: () => State) => {
      const Bag = defineStore("bag", fresh, { scope: "scene" });
      const hero = (version: string) =>
        defineActor("HotStoreHero", definePrefab([]), () => {
          read(`hero ${version}`, Bag);
          return {};
        });
      const Hero = hero(tag);
      const Arena = defineScene("Arena", () => {
        read(`arena ${tag}`, Bag);
        useActor(Hero);
      });
      return { Hero, Arena, hero };
    };
    const one = arena("v1", () => ({ score: 0 }));
    const two = arena("v2", () => ({ score: 0 }));
    const three = arena("v3", () => ({ score: 0, lives: 3 }));
    const { engine: stage } = await start(one.Arena);
    // Spawned by a global system in a frame of the scene: the scene owns it, its leave keeps it.
    let spawned = false;
    const Spawner = defineSystem("hot-store-spawner", () =>
      onUpdate(() => {
        if (spawned) return;
        spawned = true;
        one.Hero._plugin.spawn();
      }),
    );
    await stage.use(Spawner());
    await scenes.frames(stage, 1);
    const bag = firstOf("arena v1") ?? expect.fail("the arena did not run");
    bag.score = 5;

    await hotReplaceScene(one.Arena, two.Arena);
    expect(firstOf("arena v2")).toBe(bag);
    expect(firstOf("hero v2")).toBe(bag);
    expect(bag.score).toBe(5);
    const later = two.hero("v2 later");
    await hotReplaceActor(two.Hero, later);
    expect(firstOf("hero v2 later")).toBe(bag);

    await hotReplaceScene(two.Arena, three.Arena);
    const wider = firstOf("arena v3") ?? expect.fail("the third arena did not run");
    expect(wider).toStrictEqual({ score: 0, lives: 3 });
    expect(firstOf("hero v3")).toBe(wider);
    await hotReplaceActor(three.Hero, three.hero("v3 later"));
    expect(firstOf("hero v3 later")).toBe(wider);
  });
});
