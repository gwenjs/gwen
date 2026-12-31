/**
 * On real wasm, `getComponentAfterPendingOps` and `isAliveAfterPendingOps` see what an open chunk
 * loop holds back (#2338).
 */
import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { EntityId } from "../../src/engine/engine-api";
import { defineActor, definePrefab } from "../../src/actor/index";
import { getComponentAfterPendingOps, isAliveAfterPendingOps } from "../../src/index";
import { createRealEngine } from "./harness.js";

const Marker = defineComponent({
  name: "PendingReadMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

/** `n` has no default: a cold write of a row that does not give it stores `NaN`. */
const Full = defineComponent({
  name: "PendingReadFull",
  schema: {
    x: Types.f32,
    n: Types.f32,
    count: Types.i32,
    on: Types.bool,
    label: Types.string,
    target: Types.entity,
    pos: Types.vec2,
  },
  defaults: { x: 7, count: 3, on: true, label: "idle", pos: { x: 1, y: 2 } },
});

const Unused = defineComponent({ name: "PendingReadUnused", schema: { x: Types.f32 } });

/** The name of `Full` with another default: a row is written with the defaults it was added with. */
const Twin = defineComponent({
  name: "PendingReadFull",
  schema: Full.schema,
  defaults: { x: 100 },
});

const NONE = { index: 4294967295, generation: 4294967295 };
const COLD = {
  x: 7,
  n: Number.NaN,
  count: 3,
  on: true,
  label: "idle",
  target: NONE,
  pos: { x: 1, y: 2 },
};

/** Build a real engine that holds one `Marker` row, run `body` on it, then dispose it. */
async function withEngine(body: (engine: GwenEngine) => Promise<void> | void): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    handle.engine.addComponent(handle.engine.createEntity(), Marker, { x: 0 });
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

/** Run `body` once in an open chunk loop and return its result, the loop closed. */
function inLoop<T>(engine: GwenEngine, body: () => T): T {
  let box: { value: T } | undefined;
  for (const _chunk of engine.createQuery([Marker])) {
    box = { value: body() };
    break;
  }
  if (box === undefined) throw new Error("the loop did not run");
  return box.value;
}

const read = (engine: GwenEngine, id: EntityId) => getComponentAfterPendingOps(engine, id, Full);

/** A new entity with a `Full` row. */
function addFull(engine: GwenEngine, data: { x?: number; count?: number } = {}): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Full, data);
  return id;
}

/** The code of the `GwenError` that `run` throws, or `"accepted"`. */
function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof GwenError) return error.code;
    throw error;
  }
  return "accepted";
}

/** Write through a read result. Dev freezes it, as `getComponent` does: the write is refused. */
function tryWrite(target: object | undefined, patch: object): void {
  if (target !== undefined && !Object.isFrozen(target)) Object.assign(target, patch);
}

describe("getComponentAfterPendingOps", () => {
  it("waiting add", () =>
    withEngine((engine) => {
      const seen = inLoop(engine, () => {
        const plain = addFull(engine);
        const given = engine.createEntity();
        // `count` is given as `undefined`, which its type refuses: the store takes the default.
        const fields: { x: number } = Object.assign(
          { x: 0.1, on: false, label: "run", target: { index: 4, generation: 2 } },
          { count: undefined },
        );
        engine.addComponent(given, Full, fields);
        return {
          ids: [plain, given],
          pending: [read(engine, plain), read(engine, given)],
          twin: getComponentAfterPendingOps(engine, plain, Twin),
          stored: engine.getComponent(plain, Full),
        };
      });
      expect(seen.stored).toBeUndefined();
      expect(seen.pending).toEqual([
        COLD,
        {
          ...COLD,
          x: Math.fround(0.1),
          on: false,
          label: "run",
          target: { index: 4, generation: 2 },
        },
      ]);
      expect(seen.pending).toEqual(seen.ids.map((id) => engine.getComponent(id, Full)));
      const [first] = seen.ids;
      if (first === undefined) throw new Error("no entity");
      expect([seen.twin?.x, engine.getComponent(first, Twin)?.x]).toEqual([7, 7]);
    }));

  it("result is a copy", () =>
    withEngine((engine) => {
      const pos = { x: 5, y: 6 };
      const seen = inLoop(engine, () => {
        const given = engine.createEntity();
        engine.addComponent(given, Full, { pos });
        const plain = addFull(engine);
        const first = [read(engine, given), read(engine, plain)];
        for (const row of first) {
          tryWrite(row?.pos, { x: 99 });
          tryWrite(row, { count: 99 });
        }
        return { ids: [given, plain], again: [read(engine, given), read(engine, plain)], first };
      });
      const expected = [
        { ...COLD, pos: { x: 5, y: 6 } },
        { ...COLD, pos: { x: 1, y: 2 } },
      ];
      expect(seen.again).toEqual(expected);
      expect(seen.ids.map((id) => engine.getComponent(id, Full))).toEqual(expected);
      expect(seen.first[0]?.pos).not.toBe(pos);
      expect(seen.first[1]?.pos).not.toBe(Full.defaults?.pos);
      expect([pos, Full.defaults?.pos]).toEqual([
        { x: 5, y: 6 },
        { x: 1, y: 2 },
      ]);
    }));

  it("op sequences", () =>
    withEngine((engine) => {
      const readded = addFull(engine, { x: 9, count: 9 });
      const removed = addFull(engine);
      const destroyed = addFull(engine);
      const stale = addFull(engine, { x: 8 });
      const seen = inLoop(engine, () => {
        const merged = addFull(engine, { x: 1 });
        engine.addComponent(merged, Full, { count: 5 });
        engine.removeComponent(readded, Full);
        engine.addComponent(readded, Full, { x: 2 });
        const addedThenRemoved = addFull(engine);
        engine.removeComponent(addedThenRemoved, Full);
        engine.removeComponent(removed, Full);
        engine.destroyEntity(destroyed);
        engine.addComponent(destroyed, Full, { x: 3 });
        engine.destroyEntity(stale);
        const reused = addFull(engine, { x: 4 });
        const ids = [merged, readded, addedThenRemoved, removed, destroyed, stale, reused];
        return { ids, pending: ids.map((id) => read(engine, id)) };
      });
      expect(seen.pending).toEqual([
        { ...COLD, x: 1, count: 5 },
        { ...COLD, x: 2 },
        undefined,
        undefined,
        undefined,
        undefined,
        { ...COLD, x: 4 },
      ]);
      expect(seen.pending).toEqual(seen.ids.map((id) => engine.getComponent(id, Full)));
      // The last new entity took the slot of `stale`.
      expect(Number(seen.ids[6]) % 2 ** 32).toBe(Number(stale) % 2 ** 32);
    }));

  it("no loop, engines, nesting", () =>
    withEngine(async (engine) => {
      const held = addFull(engine, { x: 2 });
      const bare = engine.createEntity();
      const gone = addFull(engine);
      engine.destroyEntity(gone);
      const out = [held, bare, gone];
      expect(out.map((id) => read(engine, id))).toEqual([{ ...COLD, x: 2 }, undefined, undefined]);
      expect(getComponentAfterPendingOps(engine, held, Unused)).toBeUndefined();

      await withEngine((other) => {
        const twin = other.createEntity();
        const here = engine.createEntity();
        const seen = inLoop(engine, () => {
          engine.addComponent(here, Full, { x: 5 });
          const alone = read(other, twin);
          return inLoop(other, () => {
            other.addComponent(twin, Full, { x: 6 });
            return { alone, both: [read(engine, here)?.x, read(other, twin)?.x] };
          });
        });
        expect(seen).toEqual({ alone: undefined, both: [5, 6] });
      });

      const nested = inLoop(engine, () => {
        const inner = inLoop(engine, () => {
          const id = addFull(engine, { x: 3 });
          return { id, x: read(engine, id)?.x };
        });
        return { inner: inner.x, outer: read(engine, inner.id)?.x, id: inner.id };
      });
      expect([nested.inner, nested.outer]).toEqual([3, 3]);
      expect(engine.getComponent(nested.id, Full)?.x).toBe(3);
    }));

  it("read in a factory", () =>
    withEngine(async (engine) => {
      let id: EntityId | undefined;
      let made: EntityId | undefined;
      const seen: unknown[] = [];
      const Reader = defineActor("PendingReader", definePrefab([]), () => {
        if (id === undefined) return {};
        seen.push(read(engine, id)?.x);
        engine.addComponent(id, Full, { x: 2 });
        seen.push(read(engine, id)?.x);
        made = addFull(engine, { x: 3 });
        seen.push(read(engine, made)?.x, engine.getComponent(made, Full));
        engine.removeComponent(id, Full);
        seen.push(read(engine, id), engine.getComponent(id, Full)?.x);
        return {};
      });
      await engine.use(Reader._plugin);
      inLoop(engine, () => {
        id = addFull(engine, { x: 1 });
        Reader._plugin.spawn();
      });
      expect(seen).toEqual([1, 2, 3, undefined, undefined, 2]);
      expect(made === undefined ? undefined : engine.getComponent(made, Full)?.x).toBe(3);
    }));
});

describe("isAliveAfterPendingOps", () => {
  const slot = (id: EntityId) => Number(id) % 2 ** 32;

  it("an entity made in the loop is alive", () =>
    withEngine((engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const seen = inLoop(engine, () => {
        const made = engine.createEntity();
        return [isAliveAfterPendingOps(engine, made), engine.isAlive(made)];
      });
      expect(seen).toEqual([true, false]);
    }));

  it("an entity destroyed in the loop is dead there and after", () =>
    withEngine((engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const kept = engine.createEntity();
      const doomed = engine.createEntity();
      const answers = () => [kept, doomed].map((id) => isAliveAfterPendingOps(engine, id));
      const there = inLoop(engine, () => {
        engine.destroyEntity(doomed);
        return { pending: answers(), stored: engine.isAlive(doomed) };
      });
      expect(there).toEqual({ pending: [true, false], stored: true });
      expect(answers()).toEqual([true, false]);
    }));

  it("tells a removed component from a destroyed entity", () =>
    withEngine((engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const removed = addFull(engine);
      const destroyed = addFull(engine);
      const seen = inLoop(engine, () => {
        engine.removeComponent(removed, Full);
        engine.destroyEntity(destroyed);
        const ids = [removed, destroyed];
        return {
          alive: ids.map((id) => isAliveAfterPendingOps(engine, id)),
          rows: ids.map((id) => read(engine, id)),
        };
      });
      expect(seen).toEqual({ alive: [true, false], rows: [undefined, undefined] });
    }));

  it("the id of a reused slot is dead", () =>
    withEngine((engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const old = engine.createEntity();
      const answers = (ids: EntityId[]) => ids.map((id) => isAliveAfterPendingOps(engine, id));
      const seen = inLoop(engine, () => {
        engine.destroyEntity(old);
        const reused = engine.createEntity();
        return { reused, pending: answers([old, reused]) };
      });
      expect(slot(seen.reused)).toBe(slot(old));
      expect(seen.pending).toEqual([false, true]);
      expect(answers([old, seen.reused])).toEqual([false, true]);
    }));

  it("each engine answers for its own entity", () =>
    withEngine(async (engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const here = engine.createEntity();
      await withEngine((other) => {
        const twin = other.createEntity();
        expect(twin).toBe(here);
        const seen = inLoop(engine, () => {
          engine.destroyEntity(here);
          return [isAliveAfterPendingOps(engine, here), isAliveAfterPendingOps(other, twin)];
        });
        expect(seen).toEqual([false, true]);
      });
    }));

  it("refuses an id that is not a bigint", () =>
    withEngine((engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const bad: EntityId = JSON.parse("1");
      const code = () => codeOf(() => isAliveAfterPendingOps(engine, bad));
      expect([code(), inLoop(engine, code)]).toEqual([
        "CORE:INVALID_ENTITY_ID",
        "CORE:INVALID_ENTITY_ID",
      ]);
    }));

  it("refuses a stopped engine", () =>
    withEngine(async (engine) => {
      expect(isAliveAfterPendingOps).toBeTypeOf("function");
      const id = engine.createEntity();
      const bad: EntityId = JSON.parse("1");
      await engine.startExternal();
      await engine.stop();
      const codes = [id, bad].map((target) => codeOf(() => isAliveAfterPendingOps(engine, target)));
      expect(codes).toEqual(["CORE:ENGINE_DISPOSED", "CORE:ENGINE_DISPOSED"]);
    }));
});
