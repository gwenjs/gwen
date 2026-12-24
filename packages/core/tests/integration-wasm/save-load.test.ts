/** On real wasm, `useSave().load()`: a save is read back into the stores, or nothing changes. */
import type { IGwenLogProvider, SaveStorage } from "@gwenjs/schema";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "../../src/actor/index.js";
import { startScenes } from "../../src/bootstrap.js";
import { defineScene, onEnter } from "../../src/scene-entry.js";
import { onUpdate } from "../../src/system/index.js";
import * as scenes from "../scene/support/scene-nav-harness.js";
import { loadModule } from "../zones/zone-support.js";

type Api = typeof import("../../src/store-entry.js");
type Options = Parameters<Api["useSave"]>[0];
afterEach(scenes.stopEngines);

const isApi = (loaded: object): loaded is Api => "useSave" in loaded;

function memoryStorage(text?: string) {
  const texts = new Map<string, string>(text === undefined ? [] : [["main", text]]);
  return {
    texts,
    read: async (key: string) => texts.get(key),
    write: async (key: string, value: string) => void texts.set(key, value),
    remove: async (key: string) => void texts.delete(key),
  };
}

type Opening = { version?: number; migrate?: Options["migrate"]; log?: IGwenLogProvider };
/** The store entry, and `open`: one engine over `storage` with a save of `stores`. */
async function kit() {
  const loaded = await loadModule("../../src/store-entry.js");
  const api = isApi(loaded) ? loaded : expect.fail("the store entry has no useSave");
  const open = async (storage: SaveStorage, stores: Options["stores"], opening: Opening = {}) => {
    const { version = 1, migrate, log } = opening;
    const engine = await scenes.boot(log ? { logger: { providers: [log] } } : {});
    engine.provide("saveStorage", storage);
    const read = <S extends object>(store: Parameters<typeof api.useStore<S>>[0]): S =>
      engine.run(() => api.useStore(store));
    const options = { slot: "main", version, stores, ...(migrate && { migrate }) };
    const save = engine.run(() => api.useSave(options));
    if (!("load" in save)) return expect.fail("useSave has no load");
    return { engine, read, save };
  };
  return { ...api, open };
}

const textOf = (stores: object, version = 1): string => JSON.stringify({ version, stores });
const OK = { ok: true };
const refused = (reason: "empty" | "corrupt" | "newer") => ({ ok: false, reason });

describe("useSave load", () => {
  it("read back", async () => {
    const { defineStore, open } = await kit();
    const init = () => ({ score: 0, ratio: 0, high: 0, low: 0, grid: [[0]], deep: { list: [0] } });
    const Run = defineStore("run", init);
    const storage = memoryStorage();
    const one = await open(storage, [Run]);
    const deep = { list: [NaN, Infinity, -Infinity] };
    const values = { score: 7, ratio: NaN, high: Infinity, low: -Infinity, grid: [[1], [3]], deep };
    Object.assign(one.read(Run), values);
    await one.save.write();
    await one.engine.stop();
    const two = await open(storage, [Run]);
    expect(await two.save.load()).toStrictEqual(OK);
    expect(two.read(Run)).toStrictEqual(values);
  });

  it("look-alike mark", async () => {
    const { defineStore, open } = await kit();
    type Num = { $num: string | number };
    type Odd = { mark: Num; twice: { $$num: number }; list: Num[] };
    const init = (): Odd => ({ mark: { $num: "" }, twice: { $$num: 0 }, list: [] });
    const Odd = defineStore("odd", init);
    const storage = memoryStorage();
    const one = await open(storage, [Odd]);
    const list = [{ $num: "NaN" }, { $num: "-Infinity" }];
    const values: Odd = { mark: { $num: NaN }, twice: { $$num: 1 }, list };
    Object.assign(one.read(Odd), values);
    await one.save.write();
    const two = await open(storage, [Odd]);
    expect(await two.save.load()).toStrictEqual(OK);
    expect(two.read(Odd)).toStrictEqual(values);
    const Run = defineStore("run", () => ({ n: "$num" }));
    const plain = memoryStorage();
    await (await open(plain, [Run])).save.write();
    expect(plain.texts.get("main")).toBe('{"version":1,"stores":{"run":{"n":"$num"}}}');
  });

  it("same object", async () => {
    const { defineStore, useStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0 }));
    const seen: number[] = [];
    const Keeper = defineActor("save-keeper", definePrefab([]), () => {
      const kept = useStore(Run);
      onUpdate(() => void seen.push(kept.score));
    });
    const Level = defineScene("SaveKeeper", () => {
      const keepers = useActor(Keeper);
      onEnter(() => void keepers.spawn(undefined));
    });
    const storage = memoryStorage(textOf({ run: { score: 5 } }));
    const { engine, read, save } = await open(storage, [Run]);
    await startScenes(engine, scenes.manifestOf(Level), "SaveKeeper");
    const before = read(Run);
    await scenes.frames(engine, 1);
    expect(await save.load()).toStrictEqual(OK);
    await scenes.frames(engine, 1);
    expect(seen).toEqual([0, 5]);
    expect(read(Run)).toBe(before);
  });

  it("empty or newer", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0 }));
    const storage = memoryStorage();
    const { save, read } = await open(storage, [Run], { version: 2 });
    read(Run).score = 3;
    expect(await save.load()).toStrictEqual(refused("empty"));
    storage.texts.set("main", textOf({ run: { score: "nine" } }, 3));
    expect(await save.load()).toStrictEqual(refused("newer"));
    expect(read(Run)).toStrictEqual({ score: 3 });
  });

  it("corrupt save", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0, items: ["a"], at: { x: 0 }, none: null }));
    const Bag = defineStore("bag", () => ["a"]);
    const storage = memoryStorage();
    const { save, read } = await open(storage, [Run, Bag]);
    read(Run).score = 3;
    const cut = ["", '{"version":1,"stores":{', "null", "[]", "{}", '{"version":1}'];
    const versions = ['"1"', "0", "1.5"].map((v) => `{"version":${v},"stores":{}}`);
    const fields = [{ score: "1" }, { score: {} }, { items: {} }, { at: [] }, { at: true }];
    const wrong = [{ run: null }, { run: [] }, { run: 5 }, { bag: {} }, { bag: null }];
    const kinds = [...wrong, ...fields.map((run) => ({ run }))].map((all) => textOf(all));
    const shapes = ["null", "[]"].map((all) => `{"version":1,"stores":${all}}`);
    for (const text of [...cut, ...versions, ...shapes, ...kinds]) {
      storage.texts.set("main", text);
      expect([text, await save.load()]).toStrictEqual([text, refused("corrupt")]);
    }
    expect(read(Run)).toStrictEqual({ score: 3, items: ["a"], at: { x: 0 }, none: null });
    // `null` fits a field, on either side.
    storage.texts.set("main", textOf({ run: { score: null, none: 4, toString: 1 } }));
    expect(await save.load()).toStrictEqual(OK);
    expect(read(Run)).toMatchObject({ score: null, none: 4 });
  });

  it("all or nothing", async () => {
    const { defineStore, open } = await kit();
    const First = defineStore("first", () => ({ n: 0 }));
    const Second = defineStore("second", () => ({ n: 0 }));
    const storage = memoryStorage(textOf({ first: { n: 9 }, second: { n: "x" } }));
    const { save, read } = await open(storage, [First, Second]);
    read(First).n = 1;
    expect(await save.load()).toStrictEqual(refused("corrupt"));
    expect([read(First), read(Second)]).toStrictEqual([{ n: 1 }, { n: 0 }]);
  });

  it("migrate once", async () => {
    const { defineStore, open } = await kit();
    type Run = { score: number; best: number; mark: { $num: string } };
    const Run = defineStore("run", (): Run => ({ score: 0, best: 0, mark: { $num: "" } }));
    const calls: unknown[] = [];
    const migrate: Options["migrate"] = (version, data) => {
      calls.push([version, data]);
      return { run: { score: 7, best: 2, mark: { $num: "NaN" } } };
    };
    const old = '{"version":1,"stores":{"run":{"score":"7","best":{"$num":"Infinity"}}}}';
    const storage = memoryStorage(old);
    const { save, read } = await open(storage, [Run], { version: 3, migrate });
    expect(await save.load()).toStrictEqual(OK);
    expect(calls).toStrictEqual([[1, { run: { score: "7", best: Infinity } }]]);
    expect(read(Run)).toStrictEqual({ score: 7, best: 2, mark: { $num: "NaN" } });
    await save.write();
    expect(await save.load()).toStrictEqual(OK);
    expect(calls).toHaveLength(1);
    storage.texts.set("main", textOf({ run: { score: 4 } }));
    const bare = await open(storage, [Run], { version: 2 });
    expect(await bare.save.load()).toStrictEqual(OK);
    expect(bare.read(Run)).toStrictEqual({ score: 4, best: 0, mark: { $num: "" } });
  });

  it("bad migrate", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0 }));
    const boom = new Error("boom");
    const bad: Options["migrate"][] = [
      () => {
        throw boom;
      },
      () => JSON.parse("null"),
      () => JSON.parse("[]"),
      () => Object.create(Promise.prototype),
      () => ({ run: null }),
      () => ({ run: { score: "x" } }),
    ];
    const logged: unknown[] = [];
    const log: IGwenLogProvider = { handle: ({ payload }) => void logged.push(payload?.["error"]) };
    for (const migrate of bad) {
      const storage = memoryStorage(textOf({ run: { score: 9 } }));
      const { save, read } = await open(storage, [Run], { version: 2, migrate, log });
      read(Run).score = 3;
      expect(await save.load()).toStrictEqual(refused("corrupt"));
      expect(read(Run)).toStrictEqual({ score: 3 });
    }
    expect(logged).toStrictEqual(__GWEN_DEV__ ? [boom] : []);
  });

  it("fields since", async () => {
    const { defineStore, open } = await kit();
    type Run = { score: number; added: number; extra?: number };
    const Run = defineStore("run", (): Run => ({ score: 0, added: 5 }));
    const Bag = defineStore("bag", () => ["a"]);
    const Mixed = defineStore("mixed", (): (number | string)[] => ["a"]);
    const Late = defineStore("late", () => ({ n: 2 }));
    const storage = memoryStorage(textOf({ run: { score: 9 }, bag: [], mixed: [1, "b"] }));
    const { save, read } = await open(storage, [Run, Bag, Mixed, Late]);
    Object.assign(read(Run), { added: 8, extra: 1 });
    read(Late).n = 3;
    expect(await save.load()).toStrictEqual(OK);
    expect(read(Run)).toStrictEqual({ score: 9, added: 5 });
    expect([read(Bag), read(Mixed), read(Late)]).toStrictEqual([[], [1, "b"], { n: 2 }]);
  });

  it("last good save", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0 }));
    const storage = memoryStorage();
    const one = await open(storage, [Run]);
    one.read(Run).score = 1;
    await one.save.write();
    one.read(Run).score = 2;
    const cut = new Error("cut");
    storage.write = () => Promise.reject(cut);
    expect(await scenes.rejectionOf<unknown>(one.save.write())).toBe(cut);
    const two = await open(storage, [Run]);
    expect(await two.save.load()).toStrictEqual(OK);
    expect(two.read(Run)).toStrictEqual({ score: 1 });
  });

  it("read rejects", async () => {
    const { defineStore, useSave, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0 }));
    const cut = new Error("cut");
    const storage = { ...memoryStorage(), read: () => Promise.reject(cut) };
    const { save } = await open(storage, [Run]);
    expect(await scenes.rejectionOf<unknown>(save.load())).toBe(cut);
    const bare = await scenes.boot();
    const unprovided = bare.run(() => useSave({ slot: "main", version: 1, stores: [Run] }));
    const error = await scenes.rejectionOf<unknown>(unprovided.load());
    expect(error).toMatchObject({ code: "CORE:PLUGIN_NOT_FOUND" });
  });

  it("load isolation", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0, items: ["a"] }));
    const storage = memoryStorage(textOf({ run: { score: 9, items: ["b"] } }));
    const [one, two] = [await open(storage, [Run]), await open(storage, [Run])];
    two.read(Run).score = 2;
    const loaded = { score: 9, items: ["b"] };
    expect(await one.save.load()).toStrictEqual(OK);
    expect(one.read(Run)).toStrictEqual(loaded);
    one.read(Run).items.push("c");
    expect(await one.save.load()).toStrictEqual(OK);
    expect(one.read(Run)).toStrictEqual(loaded);
    expect(two.read(Run)).toStrictEqual({ score: 2, items: ["a"] });
  });

  it("proto key", async () => {
    const { defineStore, open } = await kit();
    const Run = defineStore("run", () => ({ score: 0, inner: { n: 0 } }));
    const inField = '{"score":1,"inner":{"n":1,"__proto__":{"x":1}}}';
    const storage = memoryStorage();
    const { save, read } = await open(storage, [Run]);
    for (const run of ['{"score":1,"__proto__":{"x":1}}', inField]) {
      storage.texts.set("main", `{"version":1,"stores":{"run":${run}}}`);
      expect(await save.load()).toStrictEqual(OK);
      const state = read(Run);
      for (const value of [state, state.inner]) {
        expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
        expect("x" in value).toBe(false);
        expect(Object.keys(value)).not.toContain("__proto__");
      }
      expect(state.score).toBe(1);
    }
  });
});
