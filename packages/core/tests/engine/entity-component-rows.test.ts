/**
 * The stored layouts and row reads of an engine, tested on their own over a real light bridge.
 */

import { afterEach, describe, expect, it } from "vitest";
import { Types, defineComponent } from "../../src/schema";
import { createEngine } from "../../src/node";
import type { GwenEngine } from "../../src/engine/types/engine";
import { componentRegistryFor } from "../../src/engine/engine-component-registry";
import { componentStaging } from "../../src/engine/chunk-lanes";
import { EntityComponentRows } from "../../src/engine/entity-component-rows";
import { stringPoolFor } from "../../src/engine/string-pool-for";
import { entityGeneration, entityIndex, type EntityId } from "../../src/types/entity";

const Position = defineComponent({
  name: "Position",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Velocity = defineComponent({
  name: "Velocity",
  schema: { dx: Types.f32, dy: Types.f32 },
  defaults: { dx: 0, dy: 0 },
});

/** `pos` is a vec2 field: its row value holds a nested object. */
const Mover = defineComponent({
  name: "Mover",
  schema: { pos: Types.vec2, speed: Types.f32 },
  defaults: { pos: { x: 0, y: 0 }, speed: 0 },
});

const engines: GwenEngine[] = [];

afterEach(async () => {
  const pending = engines.splice(0);
  for (const engine of pending) await engine.stop();
});

async function open() {
  const engine = await createEngine({ maxEntities: 8 });
  engines.push(engine);
  const bridge = engine.inject("wasm:bridge");
  const rows = new EntityComponentRows({
    bridge,
    staging: () => componentStaging(engine, () => bridge.componentStagingPtr()),
    strings: () => stringPoolFor(engine),
  });
  const typeId = (name: string): number => {
    const found = componentRegistryFor(engine).get(name);
    if (found === undefined) throw new Error(`component ${name} is not registered`);
    return found;
  };
  return { engine, rows, typeId };
}

const slot = (id: EntityId): [number, number] => [entityIndex(id), entityGeneration(id)];

describe("EntityComponentRows", () => {
  it("patchPresent changes only the keys of data", async () => {
    const { engine, rows, typeId } = await open();
    const id = engine.createEntity();
    engine.addComponent(id, Position, { x: 1, y: 2 });
    const [index, generation] = slot(id);

    rows.patchPresent(Position, { x: 9 }, index, generation, typeId("Position"));
    expect(engine.getComponent(id, Position)).toEqual({ x: 9, y: 2 });

    rows.patchPresent(Position, {}, index, generation, typeId("Position"));
    expect(engine.getComponent(id, Position)).toEqual({ x: 9, y: 2 });

    rows.patchPresent(Position, { y: 5 }, index, generation, typeId("Position"));
    expect(engine.getComponent(id, Position)).toEqual({ x: 9, y: 5 });
  });

  it("snapshot returns the row, undefined when absent, frozen only in dev", async () => {
    const { engine, rows, typeId } = await open();
    const id = engine.createEntity();
    const bare = engine.createEntity();
    engine.addComponent(id, Mover, { pos: { x: 1, y: 2 }, speed: 3 });
    engine.addComponent(bare, Position, { x: 0, y: 0 });
    const gone = engine.createEntity();
    engine.addComponent(gone, Mover, { pos: { x: 5, y: 5 }, speed: 5 });
    engine.destroyEntity(gone);

    const row = rows.snapshot(id, typeId("Mover"), Mover);

    expect(row).toEqual({ pos: { x: 1, y: 2 }, speed: 3 });
    if (row === undefined) throw new Error("row is absent");
    expect(Object.isFrozen(row)).toBe(__GWEN_DEV__);
    expect(Object.isFrozen(row.pos)).toBe(__GWEN_DEV__);
    // The entity exists but holds no Mover. The other one is dead.
    expect(rows.snapshot(bare, typeId("Mover"), Mover)).toBeUndefined();
    expect(rows.snapshot(gone, typeId("Mover"), Mover)).toBeUndefined();
  });

  it("stored keeps one layout per name and per instance", async () => {
    const one = await open();
    const two = await open();

    const position = one.rows.stored(Position);

    expect(one.rows.stored(Position)).toBe(position);
    expect(position.layout.byteLength).toBe(8);
    expect(position.scratch).toEqual({});
    // The layout is keyed by name, so another definition with the same name shares it.
    const renamed = defineComponent({
      name: "Position",
      schema: { x: Types.f32, y: Types.f32 },
      defaults: { x: 1, y: 1 },
    });
    expect(one.rows.stored(renamed)).toBe(position);
    expect(one.rows.stored(Velocity)).not.toBe(position);
    expect(one.rows.stored(Velocity).layout).not.toBe(position.layout);
    // A second instance holds its own layout and scratch.
    const other = two.rows.stored(Position);
    expect(other).not.toBe(position);
    expect(other.scratch).not.toBe(position.scratch);
  });
});
