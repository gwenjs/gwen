/** `set.row(C)` of a prefab `init`: the reusable row of a slot, written in place. Real WASM. */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import type { ComponentDef } from "../../src/system/runtime/define-system";
import type { ActorDefinition, PrefabSetter } from "../../src/actor/index";
import { defineActor, defineActorPool, definePrefab } from "../../src/actor/index";
import { useActor, useActorPool } from "../../src/actor/index";
import { useQuery } from "../../src/system/index";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

type Engine = RealEngineHandle["engine"];
const STEP = 1 / 60;
/** A factory with nothing to do. */
const noop = (): void => {};

const Tag = defineComponent({ name: "P3RowTag", schema: { v: Types.f32 }, defaults: { v: 0 } });
const Vel = defineComponent({ name: "P3RowVel", schema: { x: Types.f32 }, defaults: { x: 0 } });
const Pos = defineComponent({
  name: "P3RowPos",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});
const Body = defineComponent({
  name: "P3RowBody",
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

/** What `fn` returns, or the `code` (else the text) of what it throws. */
function attempt(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error) return error.code;
    return String(error);
  }
}

/** The code and the message of what `fn` throws. */
function failure(fn: () => unknown): { code: unknown; message: string } {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error && "code" in error) {
      return { code: error.code, message: error.message };
    }
    return { code: undefined, message: String(error) };
  }
  return { code: undefined, message: "" };
}

/** Runs `body` inside one open chunk loop. */
function inLoop(engine: Engine, body: () => unknown): unknown {
  engine.addComponent(engine.createEntity(), Tag, { v: 0 });
  for (const _chunk of engine.run(() => useQuery([Tag]))) return attempt(body);
  return "no chunk";
}

it("row holds defaults each spawn", () =>
  withEngine(async ({ engine }) => {
    const read: number[][] = [];
    const slots = [
      { def: Body, defaults: { hp: 5, at: { x: 1, y: 2 } } },
      { def: Vel, defaults: { x: 4 } },
      Tag,
    ] as const;
    const Every = definePrefab(slots, {
      init: (p: { v: number }, set) => {
        const body = set.row(Body);
        const vel = set.row(Vel);
        const tag = set.row(Tag);
        read.push([body.hp, body.at.x, body.at.y, vel.x, tag.v]);
        body.hp = p.v;
        body.at.x = p.v;
        vel.x = p.v;
        tag.v = p.v;
      },
    });
    const { units } = await install(engine, defineActor("p3-row-defaults", Every, noop));
    const error = attempt(() => void [10, 20, 30].map((v) => units.spawn({ v })));
    expect([error, read]).toEqual([undefined, Array.from({ length: 3 }, () => [5, 1, 2, 4, 0])]);
  }));

it("row and patch share one row", () =>
  withEngine(async ({ engine }) => {
    const read: unknown[] = [];
    const Mixed = definePrefab([Pos], {
      init: (_p: void, set) => {
        set.row(Pos).x = 1;
        set(Pos, { y: 2 });
        read.push({ ...set.row(Pos) });
      },
    });
    const { units } = await install(engine, defineActor("p3-row-mixed", Mixed, noop));
    const row = attempt(() => engine.getComponent(units.spawn(), Pos));
    expect([row, read]).toEqual([{ x: 1, y: 2 }, [{ x: 1, y: 2 }]]);
  }));

it("every slot written by row", () =>
  withEngine(async ({ engine }) => {
    const Every = definePrefab([Body, Vel, Tag], {
      init: (p: { v: number }, set) => {
        const body = set.row(Body);
        body.hp = p.v;
        body.at.x = p.v + 1;
        body.at.y = p.v + 2;
        set.row(Vel).x = p.v + 3;
        set.row(Tag).v = p.v + 4;
      },
    });
    const { units } = await install(engine, defineActor("p3-row-every", Every, noop));
    const rows = attempt(() =>
      [10, 20]
        .map((v) => units.spawn({ v }))
        .map((id) => [Body, Vel, Tag].map((def) => engine.getComponent(id, def))),
    );
    expect(rows).toEqual(
      [10, 20].map((v) => [{ hp: v, at: { x: v + 1, y: v + 2 } }, { x: v + 3 }, { v: v + 4 }]),
    );
  }));

it("row refuses an unknown component", () =>
  withEngine(async ({ engine }) => {
    // A list typed as `ComponentDef[]` lets `row` take any component: the runtime check holds.
    const held: ComponentDef[] = [Tag];
    const Cast = definePrefab(held, { init: (_p: void, set) => void set.row(Vel) });
    // The type of `row` asks a string for a component the prefab does not hold.
    const Text = definePrefab([Tag], {
      init: (_p: void, set) =>
        void set.row<typeof Vel>('set(): component "P3RowVel" is not in the prefab'),
    });
    // A namesake of a slot with one more field: the slot's row does not hold it.
    const Wider = defineComponent({ name: "P3RowTag", schema: { v: Types.f32, w: Types.f32 } });
    const namesakes: ComponentDef[] = [Tag];
    const Namesake = definePrefab(namesakes, { init: (_p: void, set) => void set.row(Wider) });
    const { units: wide } = await install(engine, defineActor("p3-row-namesake", Namesake, noop));
    const { units: cast } = await install(engine, defineActor("p3-row-cast", Cast, noop));
    const { units: text } = await install(engine, defineActor("p3-row-text", Text, noop));
    const before = engine.getStats().entityCount;
    const failures = [cast, text, wide].map((units) => failure(() => units.spawn()));
    const names = ["P3RowVel", "P3RowVel", "P3RowTag"];
    expect([
      failures.map((each, i) => [each.code, each.message.includes(`${names[i]}`)]),
      engine.getStats().entityCount - before,
    ]).toEqual([names.map(() => ["CORE:PREFAB_SET_UNKNOWN_COMPONENT", true]), 0]);
  }));

it("stale row throws", () =>
  withEngine(async ({ engine }) => {
    let kept: PrefabSetter<typeof Tag> | undefined;
    const during: unknown[] = [];
    const Keeps = definePrefab([Tag], {
      init: (p: { v: number }, set) => {
        set(Tag, { v: p.v });
        const stale = kept;
        kept ??= set;
        if (stale === undefined) return;
        for (let call = 0; call < 2; call += 1) {
          during.push(attempt(() => void (stale.row(Tag).v = 100)));
        }
      },
    });
    const { units } = await install(engine, defineActor("p3-row-stale", Keeps, noop));
    units.spawn({ v: 1 });
    const after = [0, 1].map(() => attempt(() => void kept?.row(Tag)));
    const id = units.spawn({ v: 2 });
    expect([after, during, engine.getComponent(id, Tag)?.v]).toEqual([
      ["CORE:PREFAB_INIT_ASYNC", "CORE:PREFAB_INIT_ASYNC"],
      ["CORE:PREFAB_INIT_ASYNC", "CORE:PREFAB_INIT_ASYNC"],
      2,
    ]);
  }));

it("pool reuse writes through row", () =>
  withEngine(async (handle) => {
    const { engine } = handle;
    const read: number[][] = [];
    const Reused = definePrefab([Body], {
      init: (p: { v: number }, set) => {
        const row = set.row(Body);
        read.push([row.hp, row.at.x]);
        row.hp = p.v;
        row.at.x = p.v;
      },
    });
    const actor = defineActor("p3-row-pool", Reused, noop);
    await install(engine, actor);
    const Pool = defineActorPool(actor, { size: 1 });
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const ids: EntityId[] = [];
    const seen: unknown[] = [];
    for (const v of [2, 3, 4]) {
      const life = attempt(() => {
        const id = pool.acquire({ v });
        ids.push(id);
        seen.push(engine.getComponent(id, Body));
        pool.release(id);
      });
      if (life !== undefined) seen.push(life);
      await handle.advance(1, STEP);
    }
    expect([seen, read, new Set(ids).size]).toEqual([
      [2, 3, 4].map((v) => ({ hp: v, at: { x: v, y: 0 } })),
      Array.from({ length: 3 }, () => [1, 0]),
      1,
    ]);
  }));

it("row vec field leaves defaults", () =>
  withEngine(async ({ engine }) => {
    const Vecs = defineComponent({
      name: "P3RowVecs",
      schema: { slot: Types.vec2, own: Types.vec2 },
      defaults: { own: { x: 3, y: 4 } },
    });
    const Spares = definePrefab([{ def: Vecs, defaults: { slot: { x: 1, y: 2 } } }], {
      init: (p: { write: boolean }, set) => {
        const row = set.row(Vecs);
        if (!p.write) return;
        row.slot.x = 100;
        row.own.x = 100;
      },
    });
    const { units } = await install(engine, defineActor("p3-row-spares", Spares, noop));
    const rows = attempt(() =>
      [true, false]
        .map((write) => units.spawn({ write }))
        .map((id) => engine.getComponent(id, Vecs)),
    );
    const kept = { slot: { x: 1, y: 2 }, own: { x: 3, y: 4 } };
    expect([rows, Spares.components[0].defaults, Vecs.defaults]).toEqual([
      [{ slot: { x: 100, y: 2 }, own: { x: 100, y: 4 } }, kept],
      { slot: kept.slot },
      { own: kept.own },
    ]);
  }));

it("three spawns in one chunk loop", () =>
  withEngine(async ({ engine }) => {
    const Written = definePrefab([Body], {
      init: (p: { v: number }, set) => {
        const row = set.row(Body);
        row.hp = p.v;
        row.at.x = p.v;
      },
    });
    const { units } = await install(engine, defineActor("p3-row-loop", Written, noop));
    const ids: EntityId[] = [];
    const error = inLoop(engine, () => {
      for (const v of [10, 20, 30]) ids.push(units.spawn({ v }));
    });
    expect([error, ...ids.map((id) => engine.getComponent(id, Body))]).toEqual([
      undefined,
      ...[10, 20, 30].map((v) => ({ hp: v, at: { x: v, y: 0 } })),
    ]);
  }));

it("nested spawn keeps both rows", () =>
  withEngine(async ({ engine }) => {
    const Pair = definePrefab([Tag, Vel], {
      init: (p: { v: number }, set) => {
        set.row(Tag).v = p.v;
        set.row(Vel).x = p.v;
      },
    });
    const { units } = await install(engine, defineActor("p3-row-nested", Pair, noop));
    const inner: EntityId[] = [];
    // Two levels: the two runs of one depth are not enough for three spawns.
    let level = 0;
    engine.hooks.hook("entity:spawn", () => {
      if (level >= 2) return;
      level += 1;
      inner.push(units.spawn({ v: level === 1 ? 999 : 888 }));
      level -= 1;
    });
    const read = attempt(() =>
      [units.spawn({ v: 7 }), ...inner].map((id) => [
        engine.getComponent(id, Tag)?.v,
        engine.getComponent(id, Vel)?.x,
      ]),
    );
    expect(read).toEqual([
      [7, 7],
      [888, 888],
      [999, 999],
    ]);
  }));

/** The text of `file` (from the repo root) between `from` and the next `until`. */
function section(file: string, from: string, until: string): string {
  const text = readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8");
  const start = text.indexOf(from);
  if (start < 0) return "";
  const end = text.indexOf(until, start + from.length);
  return text.slice(start, end < 0 ? undefined : end);
}

it("unknown component text names set.row", () => {
  const table = section(
    "packages/core/errors.table.json",
    '"name": "PREFAB_SET_UNKNOWN_COMPONENT"',
    '"name":',
  );
  const pages = ["docs/api/errors.md", "docs/fr/api/errors.md"].map((page) =>
    section(page, "### CORE:PREFAB_SET_UNKNOWN_COMPONENT", "\n### "),
  );
  const [, en = "", fr = ""] = table.split("\n");
  expect([en, fr, ...pages].map((text) => text.includes("set.row(Component)"))).toEqual([
    true,
    true,
    true,
    true,
  ]);
});
