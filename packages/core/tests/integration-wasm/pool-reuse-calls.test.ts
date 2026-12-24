/**
 * @file A pool reuse writes each prefab component once. The calls are counted on the real WASM
 * engine, wrapped and called through. Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import type { EntityId } from "../../src/types/entity.js";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useTransform,
  type ActorDefinition,
} from "../../src/actor/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

type Counts = Record<string, number>;

function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/** The calls of each export of the real wasm engine during `body`, and what `body` returned. */
function wasmCalls<T>(handle: RealEngineHandle, body: () => T): { calls: Counts; out: T } {
  const proto: unknown = Object.getPrototypeOf(handle.bridge.engine());
  if (!isRecord(proto)) throw new TypeError("the wasm engine has no prototype");
  const calls: Counts = {};
  const originals = new Map<string, PropertyDescriptor>();
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === "constructor") continue;
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    const original: unknown = descriptor?.value;
    if (descriptor === undefined || typeof original !== "function") continue;
    originals.set(name, descriptor);
    Object.defineProperty(proto, name, {
      ...descriptor,
      value(this: object, ...args: unknown[]): unknown {
        calls[name] = (calls[name] ?? 0) + 1;
        const result: unknown = original.apply(this, args);
        return result;
      },
    });
  }
  try {
    const out = body();
    return { calls, out };
  } finally {
    for (const [name, descriptor] of originals) Object.defineProperty(proto, name, descriptor);
  }
}

/** The calls that look a row up, read it or write it. */
function rowCalls(calls: Counts) {
  return {
    has: calls.has_component ?? 0,
    read: calls.read_component_staged ?? 0,
    write: calls.write_component_staged ?? 0,
  };
}

/** Boots one real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Installs `actor` and a pool of one slot of it on `handle`. */
async function poolOfOne<Props>(handle: RealEngineHandle, actor: ActorDefinition<Props, void>) {
  await handle.engine.use(actor._plugin);
  const Pool = defineActorPool(actor, { size: 1 });
  await handle.engine.use(Pool.plugin);
  return handle.engine.run(() => useActorPool(Pool));
}

const Pos = defineComponent({
  name: "ReuseCallsPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Vel = defineComponent({
  name: "ReuseCallsVel",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Hp = defineComponent({
  name: "ReuseCallsHp",
  schema: { hp: Types.f32, max: Types.f32 },
  defaults: { hp: 1, max: 1 },
});

describe("the calls of a pool reuse", () => {
  it("ticket calls", () =>
    withEngine(async (handle) => {
      const prefab = definePrefab([Pos, Vel, Hp], {
        init: (p: { x: number }, set) => {
          set(Pos, { x: p.x });
          set(Vel, { y: p.x });
          set(Hp, { hp: p.x });
          set.at(p.x, p.x);
        },
      });
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-ticket", prefab, () => {
          useTransform();
        }),
      );
      const id = pool.acquire({ x: 1 });
      pool.release(id);
      await handle.advance(1, STEP);
      // The first reuse follows the growth of the first spawn: it takes the staging view again.
      pool.acquire({ x: 2 });
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire({ x: 4 }));

      expect(calls).toEqual({
        set_entity_dormant: 2,
        has_component: 3,
        write_component_staged: 3,
        has_entity_transform: 2,
        set_entity_local_position: 1,
        set_entity_local_rotation: 1,
        set_entity_local_scale: 1,
        transform_history_snap: 2,
        transform3d_history_snap: 2,
      });
    }));

  it("init writes once", () =>
    withEngine(async (handle) => {
      const prefab = definePrefab([{ def: Hp, defaults: { max: 9 } }], {
        init: (p: { hp: number }, set) => set(Hp, { hp: p.hp }),
      });
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-init", prefab, () => {}),
      );
      const id = pool.acquire({ hp: 3 });
      handle.engine.addComponent(id, Hp, { hp: 50, max: 50 });
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire({ hp: 4 }));

      expect({ ...rowCalls(calls), row: { ...handle.engine.getComponent(id, Hp) } }).toEqual({
        has: 1,
        read: 0,
        write: 1,
        row: { hp: 4, max: 9 },
      });
    }));

  it("plain writes once", () =>
    withEngine(async (handle) => {
      const prefab = definePrefab([{ def: Hp, defaults: { max: 9 } }]);
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-plain", prefab, () => {}),
      );
      const id = pool.acquire();
      handle.engine.addComponent(id, Hp, { hp: 50, max: 50 });
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire());

      expect({ ...rowCalls(calls), row: { ...handle.engine.getComponent(id, Hp) } }).toEqual({
        has: 0,
        read: 1,
        write: 1,
        row: { hp: 1, max: 9 },
      });
    }));
});

const Num = defineComponent({
  name: "ReuseCallsNum",
  schema: { hp: Types.f32, count: Types.i32 },
  defaults: { hp: 100, count: 3 },
});
const Label = defineComponent({
  name: "ReuseCallsLabel",
  schema: { on: Types.bool, text: Types.string },
  defaults: { on: false, text: "base" },
});
const Aim = defineComponent({
  name: "ReuseCallsAim",
  schema: { at: Types.vec2, target: Types.entity },
  defaults: { at: { x: 1, y: 2 }, target: { index: 3, generation: 4 } },
});

const MIXED = [
  { def: Num, defaults: { count: 7 } },
  { def: Label, defaults: { on: true } },
  { def: Aim, defaults: { at: { x: 5, y: 6 } } },
] as const;

function mixedRows(handle: RealEngineHandle, id: EntityId) {
  return {
    num: { ...handle.engine.getComponent(id, Num) },
    label: { ...handle.engine.getComponent(id, Label) },
    aim: { ...handle.engine.getComponent(id, Aim) },
  };
}

/** One life that changes every field, then the rows of a reuse and of a fresh spawn. */
async function reuseAndSpawn(handle: RealEngineHandle, actor: ActorDefinition<void, void>) {
  const pool = await poolOfOne(handle, actor);
  const id = pool.acquire();
  handle.engine.addComponent(id, Num, { hp: 1, count: 99 });
  handle.engine.addComponent(id, Label, { on: false, text: "dirty" });
  handle.engine.addComponent(id, Aim, {
    at: { x: 8, y: 8 },
    target: { index: 9, generation: 9 },
  });
  pool.release(id);
  await handle.advance(1, STEP);
  const { calls, out } = wasmCalls(handle, () => pool.acquire());
  const fresh = handle.engine.run(() => useActor(actor).spawn());
  return {
    calls: rowCalls(calls),
    reused: out === id,
    reuse: mixedRows(handle, id),
    fresh: mixedRows(handle, fresh),
  };
}

describe("the rows of a pool reuse", () => {
  it("reuse as spawn", () =>
    withEngine(async (handle) => {
      const plain = await reuseAndSpawn(
        handle,
        defineActor("reuse-calls-mixed", definePrefab(MIXED), () => {}),
      );
      const written = definePrefab(MIXED, {
        init: (_: undefined, set) => {
          set(Num, { hp: 42 });
          set(Aim, { target: { index: 11, generation: 12 } });
        },
      });
      const init = await reuseAndSpawn(
        handle,
        defineActor("reuse-calls-mixed-init", written, () => {}),
      );

      const label = { on: true, text: "base" };
      const plainRows = {
        num: { hp: 100, count: 7 },
        label,
        aim: { at: { x: 5, y: 6 }, target: { index: 3, generation: 4 } },
      };
      const initRows = {
        num: { hp: 42, count: 7 },
        label,
        aim: { at: { x: 5, y: 6 }, target: { index: 11, generation: 12 } },
      };
      expect({ plain, init }).toEqual({
        plain: {
          calls: { has: 0, read: 3, write: 3 },
          reused: true,
          reuse: plainRows,
          fresh: plainRows,
        },
        init: {
          calls: { has: 2, read: 1, write: 3 },
          reused: true,
          reuse: initRows,
          fresh: initRows,
        },
      });
    }));

  it("no default kept", () =>
    withEngine(async (handle) => {
      const Kept = defineComponent({
        name: "ReuseCallsKept",
        schema: { hp: Types.f32, mark: Types.i32 },
        defaults: { hp: 100 },
      });
      const prefab = definePrefab([Kept, Hp], {
        init: (p: { hp: number }, set) => set(Hp, { hp: p.hp }),
      });
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-kept", prefab, () => {}),
      );
      const id = pool.acquire({ hp: 3 });
      handle.engine.addComponent(id, Kept, { hp: 1, mark: 7 });
      // Another row in the staging buffer: a reuse that skipped the read would write these bytes.
      handle.engine.addComponent(handle.engine.createEntity(), Kept, { hp: -1, mark: -1 });
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire({ hp: 4 }));

      expect({ ...rowCalls(calls), row: { ...handle.engine.getComponent(id, Kept) } }).toEqual({
        has: 1,
        read: 1,
        write: 2,
        row: { hp: 100, mark: 7 },
      });
    }));

  it("lost row stays absent", () =>
    withEngine(async (handle) => {
      const prefab = definePrefab([Hp, Vel], {
        init: (p: { hp: number }, set) => set(Hp, { hp: p.hp }),
      });
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-lost", prefab, () => {}),
      );
      const id = pool.acquire({ hp: 3 });
      handle.engine.removeComponent(id, Vel);
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire({ hp: 4 }));

      expect({
        ...rowCalls(calls),
        hp: handle.engine.getComponent(id, Hp)?.hp,
        vel: handle.engine.hasComponent(id, Vel),
      }).toEqual({ has: 1, read: 1, write: 1, hp: 4, vel: false });
    }));

  it("memory grows", () =>
    withEngine(async (handle) => {
      const prefab = definePrefab([{ def: Hp, defaults: { max: 9 } }, Pos], {
        init: (p: { hp: number }, set) => set(Hp, { hp: p.hp }),
      });
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-grow", prefab, () => {}),
      );
      const id = pool.acquire({ hp: 2 });
      const lives = [];
      for (const hp of [3, 4]) {
        pool.release(id);
        await handle.advance(1, STEP);
        const grown = growMemory(handle) > 0;
        const { calls } = wasmCalls(handle, () => pool.acquire({ hp }));
        lives.push({
          grown,
          ...rowCalls(calls),
          hp: { ...handle.engine.getComponent(id, Hp) },
          pos: { ...handle.engine.getComponent(id, Pos) },
        });
        handle.engine.addComponent(id, Pos, { x: 50, y: 50 });
      }

      const life = { grown: true, has: 1, read: 1, write: 2, pos: { x: 0, y: 0 } };
      expect(lives).toEqual([
        { ...life, hp: { hp: 3, max: 9 } },
        { ...life, hp: { hp: 4, max: 9 } },
      ]);
    }));

  it("two engines", () =>
    withEngine((one) =>
      withEngine(async (two) => {
        const prefab = definePrefab([Hp], {
          init: (p: { hp: number }, set) => set(Hp, { hp: p.hp }),
        });
        const actor = defineActor("reuse-calls-two", prefab, () => {});
        await one.engine.use(actor._plugin);
        await two.engine.use(actor._plugin);
        const Pool = defineActorPool(actor, { size: 1 });
        await one.engine.use(Pool.plugin);
        await two.engine.use(Pool.plugin);
        const poolOne = one.engine.run(() => useActorPool(Pool));
        const poolTwo = two.engine.run(() => useActorPool(Pool));
        const idOne = poolOne.acquire({ hp: 1 });
        const idTwo = poolTwo.acquire({ hp: 1 });
        poolOne.release(idOne);
        poolTwo.release(idTwo);
        await one.advance(1, STEP);
        await two.advance(1, STEP);

        const { calls } = wasmCalls(one, () => {
          poolOne.acquire({ hp: 10 });
          poolTwo.acquire({ hp: 20 });
        });

        expect({
          sameId: idOne === idTwo,
          ...rowCalls(calls),
          one: one.engine.getComponent(idOne, Hp)?.hp,
          two: two.engine.getComponent(idTwo, Hp)?.hp,
        }).toEqual({ sameId: true, has: 2, read: 0, write: 2, one: 10, two: 20 });
      }),
    ));

  it("twice listed rows", () =>
    withEngine(async (handle) => {
      const Triple = defineComponent({
        name: "ReuseCallsTriple",
        schema: { a: Types.i32, b: Types.i32, c: Types.i32 },
        defaults: { a: 1, b: 2, c: 3 },
      });
      // `definePrefab` merges a component listed twice: only a hand-built prefab keeps both.
      const components = [
        { def: Triple, defaults: { a: 10 } },
        { def: Triple, defaults: { b: 20 } },
      ];
      const lives = async (name: string, prefab: ReturnType<typeof definePrefab>) => {
        const actor = defineActor(name, prefab, () => {});
        const pool = await poolOfOne(handle, actor);
        const id = pool.acquire();
        const spawned = { ...handle.engine.getComponent(id, Triple) };
        handle.engine.addComponent(id, Triple, { a: 50, b: 50, c: 50 });
        pool.release(id);
        await handle.advance(1, STEP);
        const { calls } = wasmCalls(handle, () => pool.acquire());
        return {
          spawned,
          reused: { ...handle.engine.getComponent(id, Triple) },
          ...rowCalls(calls),
        };
      };

      const plain = await lives("reuse-calls-twice", { ...definePrefab([Triple]), components });
      const init = await lives("reuse-calls-twice-init", {
        ...definePrefab([Triple], {
          init: (_: undefined, set) => set(Triple, { b: 77, c: 77 }),
        }),
        components,
      });

      expect({ plain, init }).toEqual({
        plain: {
          spawned: { a: 10, b: 20, c: 3 },
          reused: { a: 1, b: 20, c: 3 },
          has: 0,
          read: 1,
          write: 1,
        },
        init: {
          spawned: { a: 10, b: 20, c: 77 },
          reused: { a: 10, b: 77, c: 77 },
          has: 1,
          read: 0,
          write: 1,
        },
      });
    }));
});

/** Grow the wasm memory until its byteLength moves. */
function growMemory(handle: RealEngineHandle): number {
  const memory = handle.bridge.getLinearMemory();
  if (memory === null) throw new Error("wasm memory unavailable");
  const before = memory.buffer.byteLength;
  let after = before;
  for (let bytes = 1 << 20; after <= before && bytes <= 64 * 1024 * 1024; bytes *= 2) {
    handle.bridge.allocSharedBuffer(bytes);
    after = handle.bridge.getLinearMemory()?.buffer.byteLength ?? 0;
  }
  return after - before;
}

describe("a set.row field left undefined", () => {
  it("undefined takes default", () =>
    withEngine(async (handle) => {
      const Partly = defineComponent({
        name: "ReuseCallsPartly",
        schema: { b: Types.i32, pos: Types.vec2 },
        defaults: { b: 2, pos: { x: 3, y: 4 } },
      });
      const prefab = definePrefab([{ def: Partly, defaults: { b: 9, pos: { x: 9, y: 9 } } }], {
        init: (_: undefined, set) => {
          const row = set.row(Partly);
          Object.assign(row, { b: undefined });
          Object.assign(row.pos, { x: undefined });
        },
      });
      const actor = defineActor("reuse-calls-partly", prefab, () => {});
      const pool = await poolOfOne(handle, actor);
      const id = pool.acquire();
      handle.engine.addComponent(id, Partly, { b: 50, pos: { x: 50, y: 50 } });
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire());
      const fresh = handle.engine.run(() => useActor(actor).spawn());

      // A lane has no default of its own: it is 0, on a reuse as on a spawn.
      expect({
        ...rowCalls(calls),
        reused: { ...handle.engine.getComponent(id, Partly) },
        fresh: { ...handle.engine.getComponent(fresh, Partly) },
      }).toEqual({
        has: 1,
        read: 0,
        write: 1,
        reused: { b: 9, pos: { x: 0, y: 9 } },
        fresh: { b: 2, pos: { x: 0, y: 9 } },
      });
    }));

  it("undefined keeps value", () =>
    withEngine(async (handle) => {
      const Marked = defineComponent({
        name: "ReuseCallsMarked",
        schema: { hp: Types.i32, mark: Types.i32 },
        defaults: { hp: 1 },
      });
      const prefab = definePrefab([Marked], {
        init: (_: undefined, set) => {
          Object.assign(set.row(Marked), { mark: undefined });
        },
      });
      const pool = await poolOfOne(
        handle,
        defineActor("reuse-calls-marked", prefab, () => {}),
      );
      const id = pool.acquire();
      handle.engine.addComponent(id, Marked, { hp: 50, mark: 70 });
      // Another row in the staging buffer: a reuse that skipped the read would write these bytes.
      handle.engine.addComponent(handle.engine.createEntity(), Marked, { hp: -1, mark: -1 });
      pool.release(id);
      await handle.advance(1, STEP);

      const { calls } = wasmCalls(handle, () => pool.acquire());

      expect({ ...rowCalls(calls), row: { ...handle.engine.getComponent(id, Marked) } }).toEqual({
        has: 1,
        read: 1,
        write: 1,
        row: { hp: 1, mark: 70 },
      });
    }));
});

describe("a hot swapped prefab", () => {
  it.runIf(__GWEN_DEV__)("hot swapped defaults", () =>
    withEngine(async (handle) => {
      const body = (hp: number) =>
        defineActor(
          "reuse-calls-hot",
          definePrefab([{ def: Hp, defaults: { hp } }], {
            init: (_: undefined, set) => set(Hp, { max: 9 }),
          }),
          () => {},
        );
      const previous = body(5);
      const pool = await poolOfOne(handle, previous);
      const id = pool.acquire();
      pool.release(id);
      await handle.advance(1, STEP);
      await hotReplaceActor(previous, body(8));

      const { calls } = wasmCalls(handle, () => pool.acquire());

      expect({ ...rowCalls(calls), row: { ...handle.engine.getComponent(id, Hp) } }).toEqual({
        has: 1,
        read: 0,
        write: 1,
        row: { hp: 8, max: 9 },
      });
    }),
  );
});
