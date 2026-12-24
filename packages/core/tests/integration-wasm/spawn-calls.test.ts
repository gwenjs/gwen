/**
 * @file A prefab spawn looks no row up: its entity is new. A row that can already be there keeps
 * the check. The calls are counted on the real WASM engine, wrapped and called through.
 * Real WASM, public API only.
 */
import { describe, expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import type { EntityId } from "../../src/types/entity.js";
import { defineActor, definePrefab, useActor } from "../../src/actor/index";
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

const Pair = defineComponent({
  name: "SpawnCallsPair",
  schema: { a: Types.i32, b: Types.i32 },
  defaults: { a: 1, b: 2 },
});
const Vel = defineComponent({
  name: "SpawnCallsVel",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});
const Hp = defineComponent({
  name: "SpawnCallsHp",
  schema: { hp: Types.f32 },
  defaults: { hp: 1 },
});
const Marker = defineComponent({ name: "SpawnCallsMarker", schema: { v: Types.f32 } });

/** Installs one actor of a one-slot prefab and returns its spawn. */
async function pairSpawner(handle: RealEngineHandle, name: string) {
  const actor = defineActor(name, definePrefab([{ def: Pair, defaults: { a: 10 } }]), () => {});
  await handle.engine.use(actor._plugin);
  return (): EntityId => handle.engine.run(() => useActor(actor).spawn());
}

/** The row calls and the row of one spawn. */
function counted(handle: RealEngineHandle, spawn: () => EntityId) {
  const { calls, out } = wasmCalls(handle, spawn);
  return { ...rowCalls(calls), row: { ...handle.engine.getComponent(out, Pair) } };
}

const PLAIN = { has: 0, read: 0, write: 1, row: { a: 10, b: 2 } };

describe("the calls of a prefab spawn", () => {
  it("no has_component", () =>
    withEngine(async (handle) => {
      const prefab = definePrefab([Pair, Vel, Hp], {
        init: (p: { x: number }, set) => {
          set(Vel, { x: p.x });
          set.at(p.x, p.x);
        },
      });
      const actor = defineActor("spawn-calls-three", prefab, () => {});
      await handle.engine.use(actor._plugin);

      const { calls, out } = wasmCalls(handle, () =>
        handle.engine.run(() => useActor(actor).spawn({ x: 4 })),
      );

      expect({
        ...rowCalls(calls),
        pair: { ...handle.engine.getComponent(out, Pair) },
        vel: { ...handle.engine.getComponent(out, Vel) },
        hp: { ...handle.engine.getComponent(out, Hp) },
      }).toEqual({
        has: 0,
        read: 0,
        write: 3,
        pair: { a: 1, b: 2 },
        vel: { x: 4 },
        hp: { hp: 1 },
      });
    }));

  it("hook row keeps fields", () =>
    withEngine(async (handle) => {
      const spawn = await pairSpawner(handle, "spawn-calls-hook");
      const plain = counted(handle, spawn);
      const stop = handle.engine.hooks.hook("entity:spawn", (id) => {
        handle.engine.addComponent(id, Pair, { a: 50, b: 60 });
      });
      try {
        const hooked = counted(handle, spawn).row;

        expect({ plain, hooked }).toEqual({ plain: PLAIN, hooked: { a: 10, b: 60 } });
      } finally {
        stop();
      }
    }));

  it("chunk loop rows", () =>
    withEngine(async (handle) => {
      const spawn = await pairSpawner(handle, "spawn-calls-loop");
      const plain = counted(handle, spawn);
      handle.engine.addComponent(handle.engine.createEntity(), Marker, { v: 1 });
      const queued: EntityId[] = [];
      for (const chunk of handle.engine.createQuery([Marker])) {
        for (let row = 0; row < chunk.count; row += 1) queued.push(spawn(), spawn());
      }

      expect({ plain, rows: queued.map((id) => handle.engine.getComponent(id, Pair)) }).toEqual({
        plain: PLAIN,
        rows: [
          { a: 10, b: 2 },
          { a: 10, b: 2 },
        ],
      });
    }));
});
