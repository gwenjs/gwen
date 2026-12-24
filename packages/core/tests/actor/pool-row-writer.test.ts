import { afterEach, expect, it } from "vitest";
import { definePrefab } from "../../src/actor/index";
import { createRowWriter } from "../../src/actor/runtime/pool/row-writer";
import { createEngine } from "../../src/node";
import { defineComponent, Types } from "../../src/schema";
import type { GwenEngine } from "../../src/engine/types/engine";

const Pair = defineComponent({
  name: "PoolRowWriterPair",
  schema: { a: Types.i32, b: Types.i32, c: Types.i32 },
  defaults: { a: 1, b: 2, c: 3 },
});

const prefab = definePrefab([{ def: Pair, defaults: { a: 7 } }]);

const engines: GwenEngine[] = [];

afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.stop();
});

async function openEngine(): Promise<GwenEngine> {
  const engine = await createEngine({ maxEntities: 16 });
  engines.push(engine);
  return engine;
}

/** An entity holding a Pair whose three fields are all off their defaults. */
function dirtyEntity(engine: GwenEngine) {
  const id = engine.createEntity();
  engine.addComponent(id, Pair, { a: 50, b: 60, c: 70 });
  return id;
}

it("pool row writer resets component defaults then prefab defaults", async () => {
  const engine = await openEngine();
  const id = dirtyEntity(engine);
  createRowWriter(() => prefab.components).reset(engine, id);
  expect(engine.getComponent(id, Pair)).toEqual({ a: 7, b: 2, c: 3 });
});

it("pool row writer stays unbound after a call on an engine with no wasm bridge", async () => {
  const engine = await openEngine();
  const id = dirtyEntity(engine);
  const write = createRowWriter(() => prefab.components);
  // Same engine with its bridge service withheld.
  const bare: GwenEngine = Object.create(engine, { tryInject: { value: () => undefined } });
  write.reset(bare, id);
  expect(engine.getComponent(id, Pair)).toEqual({ a: 50, b: 60, c: 70 });

  write.reset(engine, id);
  expect(engine.getComponent(id, Pair)).toEqual({ a: 7, b: 2, c: 3 });
});

it("pool row writer writes the engine it is bound to", async () => {
  const first = await openEngine();
  const second = await openEngine();
  const firstId = dirtyEntity(first);
  const secondId = dirtyEntity(second);
  const writeFirst = createRowWriter(() => prefab.components);
  const writeSecond = createRowWriter(() => prefab.components);

  writeFirst.reset(first, firstId);
  expect(first.getComponent(firstId, Pair)).toEqual({ a: 7, b: 2, c: 3 });
  expect(second.getComponent(secondId, Pair)).toEqual({ a: 50, b: 60, c: 70 });

  writeSecond.reset(second, secondId);
  expect(second.getComponent(secondId, Pair)).toEqual({ a: 7, b: 2, c: 3 });
});

/** Runs `run` and returns the thrown error as text, so that a test can assert it. */
function thrown(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return String(error);
  }
}

/** No component default: a write keeps every field its prefab does not give. */
const Loose = defineComponent({
  name: "PoolRowWriterLoose",
  schema: { a: Types.i32, b: Types.i32, c: Types.i32 },
});

it("pool row writer patch writes only the given fields of a held row", async () => {
  const engine = await openEngine();
  const held = engine.createEntity();
  engine.addComponent(held, Loose, { a: 50, b: 60, c: 70 });
  const bare = engine.createEntity();
  const given = createRowWriter(
    () => definePrefab([{ def: Loose, defaults: { b: 9 } }]).components,
  );
  const none = createRowWriter(() => definePrefab([Loose]).components);
  const errors = [
    thrown(() => given.reset(engine, held)),
    thrown(() => none.reset(engine, held)),
    thrown(() => given.reset(engine, bare)),
  ];
  expect([errors, engine.getComponent(held, Loose), engine.hasComponent(bare, Loose)]).toEqual([
    [undefined, undefined, undefined],
    { a: 50, b: 9, c: 70 },
    false,
  ]);
});
