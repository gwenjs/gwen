/** On real wasm, `defineStore`: one state per engine and name, or one per scene instance. */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "../../src/actor/index";
import { startScenes } from "../../src/bootstrap.js";
import { GwenContextError } from "../../src/index";
import { defineScene, onEnter, onExit, useSystem } from "../../src/scene-entry.js";
import type { SceneFactory } from "../../src/scene-entry.js";
import { defineSystem, onUpdate } from "../../src/system/index";
import * as scenes from "../scene/support/scene-nav-harness.js";
import { loadModule } from "../zones/zone-support.js";

type Api = typeof import("../../src/store-entry.js");
afterEach(scenes.stopEngines);

function isApi(loaded: object): loaded is Api {
  return "defineStore" in loaded && "useStore" in loaded;
}

/** The store entry, loaded at run time: a missing one fails an assertion, not the collection. */
async function storeApi(): Promise<Api> {
  const loaded = await loadModule("../../src/store-entry.js");
  return isApi(loaded) ? loaded : expect.fail("the store entry has no defineStore and useStore");
}
/** A started engine in the first of `list`, with its navigator. */
async function start(...list: SceneFactory[]) {
  const engine = await scenes.boot();
  await startScenes(engine, scenes.manifestOf(...list), list[0]?.sceneName);
  return { engine, navigator: scenes.navigatorOf(engine) };
}
/** What a caller reads of the context error `fn` throws. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof GwenContextError)) return error;
    const { code, composable, message } = error;
    return { code, composable, namesGameScope: message.includes('scope: "game"') };
  }
  return "nothing thrown";
}
const initial = () => ({ score: 0, coins: 0, lives: 0 });
type State = ReturnType<typeof initial>;
const ALL = { score: 1, coins: 2, lives: 3 };
/** A scene, a system and an actor that each write one field of one store and read all three. */
async function threeReaders({ defineStore, useStore }: Api, scope: "game" | "scene") {
  const Run = defineStore("run", initial, scope === "game" ? undefined : { scope });
  const seen: Record<string, State> = {};
  const read: Record<string, State> = {};
  const take = (who: string) => (seen[who] = useStore(Run));
  const look = (who: string) => (read[who] = { ...useStore(Run) });
  const Sys = defineSystem("store-system", () => {
    take("system").coins = 2;
    onUpdate(() => void look("system"));
  });
  const Actor = defineActor("store-actor", definePrefab([]), () => {
    take("actor").lives = 3;
    look("actor");
  });
  const Level = defineScene("StoreReaders", () => {
    take("scene").score = 1;
    useSystem(Sys());
    const actors = useActor(Actor);
    onEnter(() => {
      actors.spawn(undefined);
      look("scene");
    });
  });
  // A global system has no scene of its own: with one scene awake, its frame reads that one.
  const Global = defineSystem("store-global", () => onUpdate(() => void take("global")));
  const { engine } = await start(Level);
  await engine.use(Global());
  await scenes.frames(engine, 1);
  expect(seen.system).toBe(seen.scene);
  expect(seen.actor).toBe(seen.scene);
  expect(seen.global).toBe(seen.scene);
  expect(read).toEqual({ scene: ALL, system: ALL, actor: ALL });
}
/** Score 5 in `Level`, then `Menu`, then `Level` again: what each factory got. */
async function levelMenuLevel({ defineStore, useStore }: Api, scope: "game" | "scene") {
  const Run = defineStore("run", initial, { scope });
  const seen: State[] = [];
  const read = () => void seen.push(useStore(Run));
  const { navigator } = await start(defineScene("Level", read), defineScene("Menu", read));
  Object.assign(seen[0] ?? {}, { score: 5 });
  await navigator.replace("Menu");
  await navigator.replace("Level");
  return seen;
}
/** A `keepAlive` Town at 5, a pushed House that writes 9 in its own then `resets`, and back. */
async function townHouseTown({ defineStore, useStore }: Api, resets: boolean) {
  const Level = defineStore("level", initial, { scope: "scene" });
  const town: State[] = [];
  const house: number[] = [];
  const enterTown = () => onEnter(() => void town.push(useStore(Level)));
  const Town = defineScene("Town", enterTown, { keepAlive: true });
  const House = defineScene("House", () => {
    const level = useStore(Level);
    level.score = 9;
    if (resets) Level.reset();
    house.push(level.score);
  });
  const { navigator } = await start(Town, House);
  Object.assign(town[0] ?? {}, { score: 5 });
  await navigator.push("House");
  await navigator.back();
  return { town, house };
}

describe("defineStore", () => {
  it("a game store is shared", async () => threeReaders(await storeApi(), "game"));
  it("a scene store is shared", async () => threeReaders(await storeApi(), "scene"));
  it("one name, one state per engine", async () => {
    const { defineStore, useStore } = await storeApi();
    const game2 = () => defineStore("tally", initial);
    const scene2 = () => defineStore("level", initial, { scope: "scene" });
    const stores = [game2(), game2(), scene2(), scene2()];
    const seen: State[][] = [];
    const Tally = defineScene("Tally", () => void seen.push(stores.map((s) => useStore(s))));
    await start(Tally);
    const [game, gameAgain, level, levelAgain] = seen[0] ?? [];
    if (game === undefined || level === undefined) return expect.fail("the scene did not run");
    expect(gameAgain).toBe(game);
    expect(levelAgain).toBe(level);
    game.score = 5;
    level.score = 7;
    await start(Tally);
    expect(seen[1]?.map((state) => state.score)).toEqual([0, 0, 0, 0]);
    expect([game.score, level.score]).toEqual([5, 7]);
  });
  it("a fresh entry restarts a scene store", async () => {
    const seen = await levelMenuLevel(await storeApi(), "scene");
    expect(seen.map((state) => state.score)).toEqual([5, 0, 0]);
  });
  it("a game store is kept between scenes", async () => {
    const seen = await levelMenuLevel(await storeApi(), "game");
    expect(seen.map((state) => state.score)).toEqual([5, 5, 5]);
    expect(new Set(seen).size).toBe(1);
  });
  it("a woken keepAlive scene keeps it", async () => {
    const { town, house } = await townHouseTown(await storeApi(), false);
    expect(town[1]).toBe(town[0]);
    expect([town.length, town[1]?.score, house]).toEqual([2, 5, [9]]);
  });
  it("reset restores values in place", async () => {
    const api = await storeApi();
    const { defineStore, useStore } = api;
    const Run = defineStore("run", () => ({ score: 0, items: ["a"] }));
    const Bag = defineStore("bag", () => ["a"]);
    const engine = await scenes.boot();
    engine.run(() => {
      const run = useStore(Run);
      run.score = 5;
      run.items.push("b");
      Object.assign(run, { extra: true });
      const bag = useStore(Bag);
      bag.push("b");
      Run.reset();
      Bag.reset();
      expect(useStore(Run)).toBe(run);
      expect(run).toStrictEqual({ score: 0, items: ["a"] });
      expect(useStore(Bag)).toBe(bag);
      expect(bag).toStrictEqual(["a"]);
    });
    // A scene reset leaves the sleeping scene alone.
    const { town, house } = await townHouseTown(api, true);
    expect([house, town[1]?.score]).toEqual([[0], 5]);
  });
  it("scene store with no owner throws", async () => {
    const { defineStore, useStore } = await storeApi();
    let inits = 0;
    const Lost = defineStore("lost", () => ({ inits: (inits += 1) }), { scope: "scene" });
    const thrown: unknown[] = [];
    const attempt = () =>
      void [() => useStore(Lost), () => Lost.reset()].map((fn) => thrown.push(thrownBy(fn)));
    const engine = await scenes.boot();
    attempt();
    engine.run(attempt);
    await engine.use({ name: "store-lost-plugin", setup: attempt });
    await engine.use(defineSystem("store-lost-system", attempt)());
    const Level = defineScene("Level", () => void onExit(attempt));
    await startScenes(engine, scenes.manifestOf(Level, ...scenes.plainScenes("Menu")), "Level");
    await scenes.navigatorOf(engine).replace("Menu");
    const code = "CORE:OUTSIDE_SCENE_CONTEXT";
    const expected = { code, composable: "useStore", namesGameScope: __GWEN_DEV__ };
    expect(thrown).toEqual(Array.from({ length: 10 }, () => expected));
    expect(inits).toBe(0);
  });
  it("game store without engine throws", async () => {
    const { defineStore, useStore } = await storeApi();
    let inits = 0;
    const Run = defineStore("run", () => ({ inits: (inits += 1) }));
    const code = "CORE:OUTSIDE_ENGINE_CONTEXT";
    const expected = { code, composable: "useStore", namesGameScope: false };
    const thrown = [() => useStore(Run), () => Run.reset()].map(thrownBy);
    expect(thrown).toEqual([expected, expected]);
    expect(inits).toBe(0);
  });
});
