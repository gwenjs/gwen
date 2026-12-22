/** The run a spawn leases for its prefab `init`, and the reusable rows `set` writes. Real WASM. */
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { entityIndex, type EntityId } from "../../src/types/entity.js";
import { releaseRun, runInit } from "../../src/actor/runtime/prefab-init";
import type { ActorDefinition, PrefabSetter } from "../../src/actor/index";
import { defineActor, defineActorPool, definePrefab } from "../../src/actor/index";
import { useActor, useActorPool } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

type Engine = RealEngineHandle["engine"];
const STEP = 1 / 60;

const Tag = defineComponent({ name: "P3LeaseTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Vel = defineComponent({ name: "P3LeaseVel", schema: { x: Types.f32 }, defaults: { x: 0 } });
const Body = defineComponent({
  name: "P3LeaseBody",
  schema: { hp: Types.f32, at: Types.vec2 },
  defaults: { hp: 1, at: { x: 0, y: 0 } },
});

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    await handle.advance(0, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Wrapped: an `await` reads `then` on a bare handle, which the handle refuses. */
async function install<P, API>(engine: Engine, actor: ActorDefinition<P, API>) {
  await engine.use(actor._plugin);
  return { units: engine.run(() => useActor(actor)) };
}

async function installPool<P, API>(engine: Engine, actor: ActorDefinition<P, API>) {
  const { units } = await install(engine, actor);
  const Pool = defineActorPool(actor, { size: 1 });
  await engine.use(Pool.plugin);
  return { units, pool: engine.run(() => useActorPool(Pool)) };
}

/** What `fn` returns, or the `code` (else the text) of what it throws. */
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) return error.code;
    return String(error);
  }
}

/** `[Tag.v, Vel.x]` of `id`. */
function pair(engine: Engine, id: EntityId): unknown[] {
  return [engine.getComponent(id, Tag)?.v, engine.getComponent(id, Vel)?.x];
}

/** Runs `body` inside one open chunk loop. */
function inLoop(engine: Engine, body: () => unknown): unknown {
  engine.addComponent(engine.createEntity(), Tag, { v: 0 });
  for (const _chunk of engine.run(() => useQuery([Tag]))) return attempt(body);
  return "no chunk";
}

it("nested listeners", () =>
  withEngine(async ({ engine }) => {
    const Pair = definePrefab([Tag, Vel], {
      init: (p: { v: number }, set) => {
        const patch = { v: p.v };
        set(Tag, patch);
        set(Vel, { x: p.v });
        patch.v = -1;
      },
    });
    const { units } = await install(
      engine,
      defineActor("p3-lease-listeners", Pair, () => {}),
    );
    const inner: EntityId[] = [];
    let level = 0;
    engine.hooks.hook("entity:spawn", () => {
      if (level >= 2) return;
      level += 1;
      inner.push(units.spawn({ v: level === 1 ? 999 : 888 }));
      level -= 1;
    });
    const read = attempt(() => [units.spawn({ v: 7 }), ...inner].map((id) => pair(engine, id)));
    expect(read).toEqual([
      [7, 7],
      [888, 888],
      [999, 999],
    ]);
  }));

it("nested reused init", () =>
  withEngine(async (handle) => {
    const { engine } = handle;
    const inner: EntityId[] = [];
    const spawner: { respawn?: (v: number, nest: number) => EntityId } = {};
    const Nesting = definePrefab([Tag, Vel], {
      init: (p: { v: number; nest: number }, set) => {
        const patch = { v: p.v };
        set(Tag, patch);
        set(Vel, { x: p.v });
        if (p.nest > 0 && spawner.respawn) inner.push(spawner.respawn(p.v + 1, p.nest - 1));
        patch.v = -1;
      },
    });
    const { units, pool } = await installPool(
      engine,
      defineActor("p3-lease-reuse", Nesting, () => {}),
    );
    spawner.respawn = (v, nest) => units.spawn({ v, nest });
    const first = attempt(() => {
      const id = pool.acquire({ v: 1, nest: 0 });
      pool.release(id);
      return id;
    });
    await handle.advance(1, STEP);
    const second = attempt(() => {
      const id = pool.acquire({ v: 7, nest: 2 });
      return [id === first, ...[id, ...inner].map((each) => pair(engine, each))];
    });
    expect(second).toEqual([true, [7, 7], [9, 9], [8, 8]]);
  }));

it("stale writers throw", () =>
  withEngine(async (handle) => {
    let kept: PrefabSetter<typeof Tag> | undefined;
    const codes: unknown[] = [];
    const Keeps = definePrefab([Tag], {
      init: (p: { v: number }, set) => {
        set(Tag, { v: p.v });
        const stale = kept;
        kept ??= set;
        if (stale === undefined) return;
        for (let call = 0; call < 2; call += 1) {
          codes.push(attempt(() => stale(Tag, { v: 100 })));
          codes.push(attempt(() => stale.at(1, 2)));
        }
      },
    });
    const { units } = await install(
      handle.engine,
      defineActor("p3-lease-stale", Keeps, () => {}),
    );
    units.spawn({ v: 1 });
    const id = units.spawn({ v: 2 });
    const node = handle.bridge.engine().has_entity_transform?.(entityIndex(id));
    expect([codes, handle.engine.getComponent(id, Tag)?.v, node]).toEqual([
      Array.from({ length: 4 }, () => "CORE:PREFAB_INIT_ASYNC"),
      2,
      false,
    ]);
  }));

it("double release", () => {
  const Held = definePrefab([Tag], { init: (_p: void, set) => set(Tag, { v: 1 }) });
  const open: ReturnType<typeof runInit>[] = [];
  const take = () => {
    const run = runInit(Held, undefined, "p3-lease-release");
    open.push(run);
    return run;
  };
  try {
    const outer = take();
    const inner = take();
    releaseRun(inner);
    releaseRun(inner);
    const same = [1, 2].map(() => {
      const run = take();
      releaseRun(run);
      return run === outer;
    });
    expect(same).toEqual([false, false]);
  } finally {
    // A second release of a lease does nothing.
    for (let i = open.length - 1; i >= 0; i -= 1) releaseRun(open[i]);
  }
});

it("patch copied at call", () =>
  withEngine(async ({ engine }) => {
    const Copies = definePrefab([{ def: Body, defaults: { hp: 5 } }], {
      init: (p: { write: boolean }, set) => {
        const patch = p.write ? { hp: 2, at: { x: 3, y: 4 } } : {};
        set(Body, patch);
        if (patch.at === undefined) return;
        patch.hp = 9;
        patch.at.x = 9;
      },
    });
    const { units } = await install(
      engine,
      defineActor("p3-lease-copy", Copies, () => {}),
    );
    const ids = [true, false].map((write) => units.spawn({ write }));
    expect(ids.map((id) => engine.getComponent(id, Body))).toEqual([
      { hp: 2, at: { x: 3, y: 4 } },
      { hp: 5, at: { x: 0, y: 0 } },
    ]);
  }));

it("queued add copy", () =>
  withEngine(async ({ engine }) => {
    const patch = { at: { x: 1, y: 2 } };
    const Queued = definePrefab([Body], { init: (_p: void, set) => set(Body, patch) });
    const { units } = await install(
      engine,
      defineActor("p3-lease-queued", Queued, () => {}),
    );
    let id: EntityId | undefined;
    inLoop(engine, () => {
      id = units.spawn();
      patch.at.x = 99;
    });
    expect(id === undefined ? id : engine.getComponent(id, Body)?.at).toEqual({ x: 1, y: 2 });
  }));

it("loop of three", () =>
  withEngine(async ({ engine }) => {
    const at = { x: 0, y: 0 };
    const Scratch = definePrefab([Body], {
      init: (p: { v: number }, set) => {
        at.x = p.v;
        set(Body, { hp: p.v, at });
      },
    });
    const { units } = await install(
      engine,
      defineActor("p3-lease-loop", Scratch, () => {}),
    );
    const ids: EntityId[] = [];
    inLoop(engine, () => {
      for (const v of [10, 20, 30]) ids.push(units.spawn({ v }));
    });
    expect(ids.map((id) => engine.getComponent(id, Body))).toEqual(
      [10, 20, 30].map((v) => ({ hp: v, at: { x: v, y: 0 } })),
    );
  }));

it("row forgets", () =>
  withEngine(async (handle) => {
    const { engine } = handle;
    const { f32, i32, i64, u64, vec2, quat, bool, string, entity } = Types;
    const Bare = defineComponent({
      name: "P3LeaseBare",
      schema: {
        f: f32,
        n: i32,
        v: vec2,
        q: quat,
        b: bool,
        s: string,
        e: entity,
        h: f32,
        d: vec2,
        w: vec2,
      },
      defaults: { d: { x: 3, y: 4 } },
    });
    const Forgets = definePrefab([{ def: Bare, defaults: { h: 5, w: { x: 7, y: 8 } } }], {
      init: (p: { write?: boolean; holes?: boolean; fail?: boolean }, set) => {
        const v = { x: 1, y: 2 };
        const e = { index: 5, generation: 6 };
        const full = { f: 1, n: 2, v, q: { x: 1, y: 1, z: 1, w: 1 }, b: true, s: "a", e, h: 9 };
        const holes = {};
        // An untyped caller can give a field as `undefined`: the types of this repo refuse it.
        for (const key in p.holes ? Bare.schema : {}) Object.assign(holes, { [key]: undefined });
        set(Bare, p.write ? { ...full, d: v, w: v } : holes);
        if (p.fail) throw new RangeError("bad props");
      },
    });
    const actor = defineActor("p3-lease-forgets", Forgets, () => {});
    const { units, pool } = await installPool(engine, actor);
    const read = (id: EntityId) => engine.getComponent(id, Bare);

    units.spawn({ write: true });
    const fresh = [units.spawn({}), units.spawn({ holes: true })].map(read);
    const thrown = attempt(() => units.spawn({ write: true, fail: true }));
    const after = [units.spawn({}), units.spawn({})].map(read);
    const reused: unknown[] = [];
    for (const props of [{ write: true }, {}, {}, { write: true }, { holes: true }]) {
      const id = pool.acquire(props);
      reused.push(read(id));
      pool.release(id);
      await handle.advance(1, STEP);
    }

    const blank = {
      ...{ f: Number.NaN, n: 0, b: false, s: "", h: 5 },
      v: { x: 0, y: 0 },
      q: { x: 0, y: 0, z: 0, w: 0 },
      e: { index: 4294967295, generation: 4294967295 },
      d: { x: 3, y: 4 },
      w: { x: 7, y: 8 },
    };
    expect([thrown, ...fresh, ...after, reused[1], reused[2], reused[4]]).toEqual([
      "RangeError: bad props",
      ...Array.from({ length: 7 }, () => blank),
    ]);
    expect([Forgets.components[0].defaults, Bare.defaults]).toEqual([
      { h: 5, w: { x: 7, y: 8 } },
      { d: { x: 3, y: 4 } },
    ]);

    // An `i64` or `u64` with no default has no value: a reuse without it fails as a spawn does.
    const Big = defineComponent({ name: "P3LeaseBig", schema: { i: i64, u: u64 } });
    const Wide = definePrefab([Big], {
      init: (p: { i?: bigint; u?: bigint }, set) => set(Big, p),
    });
    const wide = await installPool(
      engine,
      defineActor("p3-lease-wide", Wide, () => {}),
    );
    const lives: unknown[] = [];
    for (const props of [{ i: 42n, u: 7n }, { u: 8n }, { i: 9n }, { i: 1n, u: 2n }]) {
      const life = attempt(() => {
        const id = wide.pool.acquire(props);
        wide.pool.release(id);
        return engine.getComponent(id, Big);
      });
      lives.push(life);
      await handle.advance(1, STEP);
    }
    const refused = attempt(() => wide.units.spawn({ u: 8n }));
    expect([refused, ...lives]).toEqual([
      expect.stringMatching(/^RangeError: /),
      { i: 42n, u: 7n },
      refused,
      refused,
      { i: 1n, u: 2n },
    ]);
  }));
