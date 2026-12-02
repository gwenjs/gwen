import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema.js";
import { entityGeneration, entityIndex } from "../../src/types/entity.js";
import { useQuery } from "../../src/system/runtime/define-system.js";
import { createRealEngine } from "./harness.js";

const Follower = defineComponent({
  name: "EntityFieldFollower",
  schema: { target: Types.entity },
});

const TwoRefs = defineComponent({
  name: "EntityFieldTwoRefs",
  schema: { a: Types.entity, b: Types.entity },
});

const WithDefault = defineComponent({
  name: "EntityFieldWithDefault",
  schema: { target: Types.entity },
  defaults: { target: { index: 7, generation: 8 } },
});

const NULL_LANE = 4_294_967_295;

interface Lanes {
  readonly index: unknown;
  readonly generation: unknown;
}

/** The two lanes of one entity field of a chunk column, or `undefined` lanes when it is not one. */
function lanesOf(columns: unknown, field: string): Lanes {
  const column = typeof columns === "object" && columns !== null ? Reflect.get(columns, field) : {};
  const lane = (name: string): unknown =>
    typeof column === "object" && column !== null ? Reflect.get(column, name) : undefined;
  return { index: lane("index"), generation: lane("generation") };
}

describe("an entity field in the real chunk store", () => {
  it("an entity field round trips through addComponent and getComponent", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const target = engine.createEntity();
      const first = engine.createEntity();
      const second = engine.createEntity();
      const live = { index: entityIndex(target), generation: entityGeneration(target) };
      const large = { index: 16_777_217, generation: 4_000_000_000 };

      engine.addComponent(first, Follower, { target: live });
      engine.addComponent(second, Follower, { target: large });

      expect(engine.getComponent(first, Follower)).toEqual({ target: live });
      expect(engine.getComponent(second, Follower)).toEqual({ target: large });
    } finally {
      await handle.dispose();
    }
  });

  it("chunk.get exposes an entity field as two Uint32Array lanes over the rows", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const pairs = [
        { index: 11, generation: 1 },
        { index: 12, generation: 2 },
        { index: 13, generation: 3 },
      ];
      for (const pair of pairs) {
        engine.addComponent(engine.createEntity(), Follower, { target: pair });
      }

      const query = engine.run(() => useQuery([Follower]));
      let rows = 0;
      for (const chunk of query) {
        const lanes = lanesOf(chunk.get(Follower), "target");
        expect(lanes.index).toBeInstanceOf(Uint32Array);
        expect(lanes.generation).toBeInstanceOf(Uint32Array);
        if (!(lanes.index instanceof Uint32Array) || !(lanes.generation instanceof Uint32Array)) {
          continue;
        }
        const { index, generation } = lanes;
        expect(index.length).toBe(chunk.count);
        expect(generation.length).toBe(chunk.count);
        const seen: Array<{ index: number | undefined; generation: number | undefined }> = [];
        for (let row = 0; row < chunk.count; row += 1) {
          seen.push({ index: index[row], generation: generation[row] });
        }
        expect(seen).toEqual(pairs);
        rows += chunk.count;
      }
      expect(rows).toBe(3);
    } finally {
      await handle.dispose();
    }
  });

  it("a write through the generation lane is read back by getComponent", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const first = engine.createEntity();
      const second = engine.createEntity();
      const third = engine.createEntity();
      for (const id of [first, second, third]) {
        engine.addComponent(id, Follower, { target: { index: 4, generation: 5 } });
      }

      const query = engine.run(() => useQuery([Follower]));
      for (const chunk of query) {
        const lanes = lanesOf(chunk.get(Follower), "target");
        expect(lanes.generation).toBeInstanceOf(Uint32Array);
        if (!(lanes.generation instanceof Uint32Array)) continue;
        for (let row = 0; row < chunk.count; row += 1) {
          if (chunk.entityId(row) === second) lanes.generation[row] = 9;
        }
      }

      expect(engine.getComponent(first, Follower)).toEqual({
        target: { index: 4, generation: 5 },
      });
      expect(engine.getComponent(second, Follower)).toEqual({
        target: { index: 4, generation: 9 },
      });
    } finally {
      await handle.dispose();
    }
  });

  it("two entity fields in one component get four lanes in order", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      engine.addComponent(engine.createEntity(), TwoRefs, {
        a: { index: 1, generation: 2 },
        b: { index: 3, generation: 4 },
      });

      const query = engine.run(() => useQuery([TwoRefs]));
      let checked = 0;
      for (const chunk of query) {
        const columns = chunk.get(TwoRefs);
        const a = lanesOf(columns, "a");
        const b = lanesOf(columns, "b");
        const lanes = [a.index, a.generation, b.index, b.generation];
        for (const lane of lanes) expect(lane).toBeInstanceOf(Uint32Array);
        expect(new Set(lanes).size).toBe(4);
        expect(lanes.map((lane) => (lane instanceof Uint32Array ? lane[0] : undefined))).toEqual([
          1, 2, 3, 4,
        ]);
        checked += 1;
      }
      expect(checked).toBe(1);
    } finally {
      await handle.dispose();
    }
  });

  it("an entity field left out of the first addComponent reads as the NULL reference", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const id = engine.createEntity();
      engine.addComponent(id, Follower, {});

      expect(engine.getComponent(id, Follower)).toEqual({
        target: { index: NULL_LANE, generation: NULL_LANE },
      });

      const query = engine.run(() => useQuery([Follower]));
      let rows = 0;
      for (const chunk of query) {
        const lanes = lanesOf(chunk.get(Follower), "target");
        expect(lanes.index).toBeInstanceOf(Uint32Array);
        expect(lanes.generation).toBeInstanceOf(Uint32Array);
        if (!(lanes.index instanceof Uint32Array) || !(lanes.generation instanceof Uint32Array)) {
          continue;
        }
        for (let row = 0; row < chunk.count; row += 1) {
          expect(lanes.index[row]).toBe(NULL_LANE);
          expect(lanes.generation[row]).toBe(NULL_LANE);
          rows += 1;
        }
      }
      expect(rows).toBe(1);
    } finally {
      await handle.dispose();
    }
  });

  it("a later addComponent keeps the stored entity reference of a key it leaves out", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const id = engine.createEntity();
      engine.addComponent(id, Follower, { target: { index: 4, generation: 5 } });

      engine.addComponent(id, Follower, {});

      expect(engine.getComponent(id, Follower)).toEqual({ target: { index: 4, generation: 5 } });
    } finally {
      await handle.dispose();
    }
  });

  it("a declared default wins over the NULL reference for a left-out entity field", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const id = engine.createEntity();
      engine.addComponent(id, WithDefault, {});

      expect(engine.getComponent(id, WithDefault)).toEqual({ target: { index: 7, generation: 8 } });
    } finally {
      await handle.dispose();
    }
  });
});
