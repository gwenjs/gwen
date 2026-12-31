/** On real wasm, a write made while a chunk loop applies what it held back lands (#2352). */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/types/engine";
import type { EntityId } from "../../src/engine/engine-api";
import { defineActor, definePrefab } from "../../src/actor/index";
import { createRealEngine } from "./harness.js";

const Marker = defineComponent({
  name: "FlushWriteMarker",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const Row = defineComponent({
  name: "FlushWriteRow",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 7, y: 8 },
});

/** Build a real engine that holds one `Marker` row, run `body` on it, then dispose it. */
async function withEngine(body: (engine: GwenEngine) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
  try {
    handle.engine.addComponent(handle.engine.createEntity(), Marker, { x: 0 });
    await body(handle.engine);
  } finally {
    await handle.dispose();
  }
}

/** Run `body` once in an open chunk loop. The loop closes before this returns. */
function inLoop(engine: GwenEngine, body: () => void): void {
  for (const _chunk of engine.createQuery([Marker])) {
    body();
    break;
  }
}

/** Install an actor whose factory runs `write`, and return the call that spawns it. */
async function writer(engine: GwenEngine, name: string, write: () => void): Promise<() => void> {
  const Writer = defineActor(name, definePrefab([]), () => {
    write();
    return {};
  });
  await engine.use(Writer._plugin);
  return () => {
    Writer._plugin.spawn(undefined);
  };
}

/** A new entity with a `Row` of `{ x: 1, y: 5 }`. */
function addRow(engine: GwenEngine): EntityId {
  const id = engine.createEntity();
  engine.addComponent(id, Row, { x: 1, y: 5 });
  return id;
}

describe("a write made while a chunk loop closes", () => {
  it("factory write lands", () =>
    withEngine(async (engine) => {
      let id: EntityId | undefined;
      const spawn = await writer(engine, "FlushOne", () => {
        if (id !== undefined) engine.addComponent(id, Row, { x: 2 });
      });
      inLoop(engine, () => {
        id = addRow(engine);
        spawn();
      });
      expect(id === undefined ? undefined : engine.getComponent(id, Row)).toEqual({ x: 2, y: 5 });
    }));

  it("removal and re-add", () =>
    withEngine(async (engine) => {
      let gone: EntityId | undefined;
      let fresh: EntityId | undefined;
      let back: EntityId | undefined;
      const spawnLate = await writer(engine, "FlushLate", () => {
        if (back !== undefined) engine.addComponent(back, Row, { y: 9 });
      });
      const spawn = await writer(engine, "FlushAgain", () => {
        if (gone === undefined || fresh === undefined || back === undefined) return;
        engine.removeComponent(gone, Row);
        engine.removeComponent(fresh, Row);
        engine.addComponent(fresh, Row, { x: 4 });
        engine.removeComponent(back, Row);
        engine.addComponent(back, Row, { x: 3 });
        spawnLate();
      });
      inLoop(engine, () => {
        gone = addRow(engine);
        fresh = addRow(engine);
        back = addRow(engine);
        spawn();
      });
      const read = (id: EntityId | undefined) =>
        id === undefined ? "not made" : engine.getComponent(id, Row);
      expect([read(gone), read(fresh), read(back)]).toEqual([
        undefined,
        { x: 4, y: 8 },
        { x: 3, y: 9 },
      ]);
    }));

  it("two writers", () =>
    withEngine(async (engine) => {
      let id: EntityId | undefined;
      const first = await writer(engine, "FlushFirst", () => {
        if (id !== undefined) engine.addComponent(id, Row, { x: 2, y: 3 });
      });
      const second = await writer(engine, "FlushSecond", () => {
        if (id !== undefined) engine.addComponent(id, Row, { x: 4 });
      });
      inLoop(engine, () => {
        id = addRow(engine);
        first();
        second();
      });
      expect(id === undefined ? undefined : engine.getComponent(id, Row)).toEqual({ x: 4, y: 3 });
    }));

  it("loop inside a factory", () =>
    withEngine(async (engine) => {
      let id: EntityId | undefined;
      const spawn = await writer(engine, "FlushLooper", () => {
        const target = id;
        if (target === undefined) return;
        inLoop(engine, () => engine.addComponent(target, Row, { x: 2 }));
        engine.addComponent(target, Row, { y: 9 });
      });
      inLoop(engine, () => {
        id = addRow(engine);
        spawn();
      });
      expect(id === undefined ? undefined : engine.getComponent(id, Row)).toEqual({ x: 2, y: 9 });
    }));

  it("destroyed first", () =>
    withEngine(async (engine) => {
      let early: EntityId | undefined;
      let late: EntityId | undefined;
      let sibling: EntityId | undefined;
      let reuse: EntityId | undefined;
      let lateInFactory: number | undefined;
      const spawn = await writer(engine, "FlushDead", () => {
        if (early === undefined || late === undefined || sibling === undefined) return;
        reuse = engine.createEntity();
        engine.addComponent(reuse, Row, { x: 5 });
        engine.addComponent(early, Row, { x: 2 });
        engine.destroyEntity(late);
        engine.addComponent(late, Row, { x: 2 });
        lateInFactory = engine.getComponent(late, Row)?.x;
        engine.addComponent(sibling, Row, { x: 2 });
      });
      inLoop(engine, () => {
        early = addRow(engine);
        late = addRow(engine);
        sibling = addRow(engine);
        engine.destroyEntity(early);
        spawn();
      });
      const read = (id: EntityId | undefined) =>
        id === undefined ? "not made" : engine.getComponent(id, Row);
      expect({
        early: read(early),
        late: read(late),
        lateInFactory,
        reuse: read(reuse),
        sibling: read(sibling),
      }).toEqual({
        early: undefined,
        late: undefined,
        lateInFactory: 1,
        reuse: { x: 5, y: 8 },
        sibling: { x: 2, y: 5 },
      });
    }));
});
