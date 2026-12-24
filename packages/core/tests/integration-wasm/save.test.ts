/** On real wasm, `useSave`: the stores are written to the `saveStorage` service. */
import { GwenError, type SaveStorage } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";

import { startScenes } from "../../src/bootstrap.js";
import { defineScene } from "../../src/scene-entry.js";
import * as scenes from "../scene/support/scene-nav-harness.js";
import { loadModule } from "../zones/zone-support.js";

type Api = typeof import("../../src/store-entry.js");
type Stores = Parameters<Api["useSave"]>[0]["stores"];
afterEach(scenes.stopEngines);

const isApi = (loaded: object): loaded is Api => "useSave" in loaded;
const counter = () => ({ score: 0 });

/** A `SaveStorage` in memory: the adapter a plugin would give. */
function memoryStorage() {
  const texts = new Map<string, string>();
  return {
    texts,
    read: async (key: string) => texts.get(key),
    write: async (key: string, text: string) => void texts.set(key, text),
    remove: async (key: string) => void texts.delete(key),
  };
}

const saved = (texts: Map<string, string>): unknown => JSON.parse(texts.get("main") ?? "null");

/** The store entry, a `Run` store, and `open`: one engine over `storage` with a save of `stores`. */
async function kit() {
  const loaded = await loadModule("../../src/store-entry.js");
  const api = isApi(loaded) ? loaded : expect.fail("the store entry has no useSave");
  const Run = api.defineStore("run", counter);
  const open = async (storage?: SaveStorage, stores: Stores = [Run], version = 1) => {
    const engine = await scenes.boot();
    if (storage) engine.provide("saveStorage", storage);
    const read = <S extends object>(store: Parameters<typeof api.useStore<S>>[0]): S =>
      engine.run(() => api.useStore(store));
    const save = engine.run(() => api.useSave({ slot: "main", version, stores }));
    return { engine, read, save };
  };
  return { ...api, Run, open };
}

describe("useSave", () => {
  it("written text", async () => {
    const { Run, defineStore, open } = await kit();
    const Grid = defineStore("grid", () => [[0]]);
    const storage = memoryStorage();
    const { save, read } = await open(storage, [Run, Grid], 3);
    read(Run).score = 12;
    read(Grid).push([1, 2]);
    await save.write();
    expect([...storage.texts.keys()]).toEqual(["main"]);
    const stores = { run: { score: 12 }, grid: [[0], [1, 2]] };
    expect(saved(storage.texts)).toStrictEqual({ version: 3, stores });
  });

  it("snapshot", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0, items: ["a"] }));
    const storage = memoryStorage();
    const { save, read } = await open(storage, [Run]);
    const state = read(Run);
    state.score = 1;
    const pending = save.write();
    state.score = 2;
    state.items.push("b");
    await pending;
    expect(saved(storage.texts)).toMatchObject({ stores: { run: { score: 1, items: ["a"] } } });
  });

  it("cut write", async () => {
    const { open } = await kit();
    const cut = new Error("cut");
    const fail = () => Promise.reject(cut);
    const { save } = await open({ read: fail, write: fail, remove: fail });
    for (const call of [save.write(), save.exists(), save.clear()]) {
      expect(await scenes.rejectionOf<unknown>(call)).toBe(cut);
    }
  });

  it("exists, clear", async () => {
    const { open } = await kit();
    const storage = memoryStorage();
    storage.texts.set("other", "kept");
    const { save } = await open(storage);
    expect(await save.exists()).toBe(false);
    await save.write();
    expect(await save.exists()).toBe(true);
    await save.clear();
    expect(await save.exists()).toBe(false);
    expect([...storage.texts.keys()]).toEqual(["other"]);
  });

  it("no storage", async () => {
    const { open } = await kit();
    const { engine, save } = await open();
    for (const call of [save.write(), save.exists(), save.clear()]) {
      const error = await scenes.rejectionOf<unknown>(call);
      if (!(error instanceof GwenError)) return expect.fail("no GwenError");
      const seen = [error.code, error.message.includes("saveStorage")];
      expect(seen).toEqual(["CORE:PLUGIN_NOT_FOUND", true]);
    }
    const storage = memoryStorage();
    engine.provide("saveStorage", storage);
    await save.write();
    expect([...storage.texts.keys()]).toEqual(["main"]);
  });

  it("the default storage is used until the game gives its own", async () => {
    const { Run, open } = await kit();
    const [fallback, own] = [memoryStorage(), memoryStorage()];
    const { engine, read, save } = await open();
    engine.provide("saveStorage:default", fallback);
    const outcome = await save.write().then(
      () => "written",
      (error: unknown) => String(error),
    );
    expect(outcome).toBe("written");
    expect(saved(fallback.texts)).toMatchObject({ stores: { run: { score: 0 } } });
    expect(await save.exists()).toBe(true);

    // The game's storage comes later: every method goes to it from then on.
    engine.provide("saveStorage", own);
    expect(await save.exists()).toBe(false);
    read(Run).score = 5;
    await save.write();
    read(Run).score = 9;
    expect(await save.load()).toStrictEqual({ ok: true });
    expect(read(Run).score).toBe(5);
    await save.clear();
    expect([own.texts.size, fallback.texts.size]).toEqual([0, 1]);

    // With neither, each method names the service a game gives.
    const bare = await open();
    const calls = [bare.save.write(), bare.save.load(), bare.save.exists(), bare.save.clear()];
    for (const call of calls) {
      const error = await scenes.rejectionOf<unknown>(call);
      if (!(error instanceof GwenError)) return expect.fail("no GwenError");
      expect(error.code).toBe("CORE:PLUGIN_NOT_FOUND");
      expect(error.message).toContain('No plugin provides service "saveStorage".');
    }
  });

  it("two engines", async () => {
    const { Run, open } = await kit();
    const [left, right] = [memoryStorage(), memoryStorage()];
    const [one, two] = [await open(left), await open(right)];
    one.read(Run).score = 1;
    two.read(Run).score = 2;
    await one.save.write();
    await two.save.write();
    expect([saved(left.texts), saved(right.texts)]).toMatchObject([
      { stores: { run: { score: 1 } } },
      { stores: { run: { score: 2 } } },
    ]);
    await one.save.clear();
    expect([await one.save.exists(), await two.save.exists()]).toEqual([false, true]);
  });

  it("bad call", async () => {
    const { Run, defineStore, useSave, open } = await kit();
    const Twin = defineStore("run", () => ({ coins: 0 }));
    const thrownBy = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (error) {
        return error instanceof GwenError ? [error.code, error.composable] : error;
      }
      return "nothing thrown";
    };
    const { engine } = await open();
    const make = (version: number, stores: Stores = [Run]) =>
      useSave({ slot: "main", version, stores });
    const attempt = (version: number, stores?: Stores) =>
      thrownBy(() => engine.run(() => make(version, stores)));
    expect(thrownBy(() => make(1))).toEqual(["CORE:OUTSIDE_ENGINE_CONTEXT", "useSave"]);
    const invalid = __GWEN_DEV__ ? ["CORE:INVALID_CONFIG", "useSave"] : "nothing thrown";
    const seen = [attempt(1, [Run, Twin]), attempt(0), attempt(1.5), attempt(1)];
    expect(seen).toEqual([invalid, invalid, invalid, "nothing thrown"]);
  });

  it("scene store", async () => {
    const { Run, defineStore, useStore, useSave, open } = await kit();
    const Level = defineStore("level", counter, { scope: "scene" });
    const taken: { save: ReturnType<Api["useSave"]>; level: { score: number } }[] = [];
    const Town = defineScene("SaveTown", () => {
      const save = useSave({ slot: "main", version: 1, stores: [Level, Run] });
      taken.push({ save, level: useStore(Level) });
    });
    const storage = memoryStorage();
    const { engine, read } = await open(storage, []);
    await startScenes(engine, scenes.manifestOf(Town), "SaveTown");
    const [town] = taken;
    if (town === undefined) return expect.fail("the scene did not run");
    town.level.score = 3;
    read(Run).score = 4;
    await town.save.write();
    const stores = { level: { score: 3 }, run: { score: 4 } };
    expect(saved(storage.texts)).toMatchObject({ stores });
  });
});
