import { describe, expect, it } from "vitest";

import { unpackEntityId, type EntityId } from "../../src/index.js";
import { defineComponent, Types } from "../../src/schema.js";
import { defineSystem, onUpdate, useQuery } from "../../src/system/runtime/define-system.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const CrossA = defineComponent({
  name: "QueryCrossingA",
  schema: { x: Types.f32 },
  defaults: { x: 0 },
});

const CrossB = defineComponent({
  name: "QueryCrossingB",
  schema: { y: Types.f32 },
  defaults: { y: 0 },
});

const MAX_ENTITIES = 16_384;
const COUNTED_FRAMES = 3;

type CallCounts = Record<string, number>;

interface Probe {
  readonly counts: CallCounts;
  readonly reset: () => void;
  readonly restore: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Wraps every function of the live Engine prototype and counts the calls by export name.
 * The wrappers call the original with the same receiver and arguments.
 */
function probeExports(handle: RealEngineHandle): Probe {
  const proto: unknown = Object.getPrototypeOf(handle.bridge.engine());
  if (!isRecord(proto)) throw new TypeError("the wasm engine has no prototype");
  const counts: CallCounts = {};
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
        counts[name] = (counts[name] ?? 0) + 1;
        const result: unknown = original.apply(this, args);
        return result;
      },
    });
  }
  return {
    counts,
    reset(): void {
      for (const name of Object.keys(counts)) delete counts[name];
    },
    restore(): void {
      for (const [name, descriptor] of originals) Object.defineProperty(proto, name, descriptor);
    },
  };
}

/** Spawns `count` entities with A.x = index and B.y = 0, in index order. */
function spawn(handle: RealEngineHandle, count: number): EntityId[] {
  const ids: EntityId[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = handle.engine.createEntity();
    handle.engine.addComponent(id, CrossA, { x: index });
    handle.engine.addComponent(id, CrossB, { y: 0 });
    ids.push(id);
  }
  return ids;
}

/** Counts the wasm calls of each of `COUNTED_FRAMES` whole `engine.advance` calls, after a warm-up. */
async function countFrames(handle: RealEngineHandle): Promise<CallCounts[]> {
  await handle.advance(1, 1 / 60);
  const probe = probeExports(handle);
  try {
    const frames: CallCounts[] = [];
    for (let frame = 0; frame < COUNTED_FRAMES; frame += 1) {
      probe.reset();
      await handle.advance(1, 1 / 60);
      frames.push({ ...probe.counts });
    }
    return frames;
  } finally {
    probe.restore();
  }
}

describe("query crossing per frame on real wasm", () => {
  it("makes the same WASM calls per frame for 1, 1000 and 10000 entities", async () => {
    for (const count of [1, 1000, 10_000]) {
      const handle = await createRealEngine({ variant: "light", maxEntities: MAX_ENTITIES });
      try {
        spawn(handle, count);
        await handle.engine.use(
          defineSystem("query-crossing-sum", () => {
            const query = useQuery([CrossA, CrossB]);
            onUpdate(() => {
              for (const chunk of query) {
                const x = chunk.get(CrossA).x;
                const y = chunk.get(CrossB).y;
                for (let row = 0; row < chunk.count; row += 1) y[row] = y[row]! + x[row]!;
              }
            });
          })(),
        );
        const frames = await countFrames(handle);
        for (const frame of frames) {
          expect(frame, `N=${String(count)}`).toEqual({ query_chunks: 1, update_transforms: 1 });
        }
      } finally {
        await handle.dispose();
      }
    }
  }, 120_000);

  it("calls query_chunks once per query per frame", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: MAX_ENTITIES });
    try {
      spawn(handle, 1000);
      let seen = 0;
      await handle.engine.use(
        defineSystem("query-crossing-two", () => {
          const first = useQuery([CrossA]);
          const second = useQuery([CrossB]);
          onUpdate(() => {
            for (const chunk of first) seen += chunk.count;
            for (const chunk of second) seen += chunk.count;
          });
        })(),
      );
      const frames = await countFrames(handle);
      for (const frame of frames) expect(frame.query_chunks).toBe(2);
      expect(seen).toBe(2 * 1000 * (COUNTED_FRAMES + 1));
    } finally {
      await handle.dispose();
    }
  }, 60_000);

  it("reads in the next frame the values written in the previous one", async () => {
    const count = 10_000;
    const handle = await createRealEngine({ variant: "light", maxEntities: MAX_ENTITIES });
    try {
      const ids = spawn(handle, count);
      await handle.engine.use(
        defineSystem("query-crossing-accumulate", () => {
          const query = useQuery([CrossA, CrossB]);
          onUpdate(() => {
            for (const chunk of query) {
              const x = chunk.get(CrossA).x;
              const y = chunk.get(CrossB).y;
              for (let row = 0; row < chunk.count; row += 1) y[row] = y[row]! + x[row]!;
            }
          });
        })(),
      );
      await countFrames(handle);
      for (const index of [0, 1, count - 1]) {
        const id = ids[index];
        if (id === undefined) throw new Error(`no entity ${String(index)}`);
        expect(handle.engine.getComponent(id, CrossB)?.y).toBe(4 * index);
      }
    } finally {
      await handle.dispose();
    }
  }, 120_000);

  it("counts a per-row bridge call for every row", async () => {
    const count = 1000;
    const handle = await createRealEngine({ variant: "light", maxEntities: MAX_ENTITIES });
    try {
      spawn(handle, count);
      const wasm = handle.bridge.engine();
      let sink = 0;
      await handle.engine.use(
        defineSystem("query-crossing-per-row", () => {
          const query = useQuery([CrossA]);
          onUpdate(() => {
            for (const chunk of query) {
              for (let row = 0; row < chunk.count; row += 1) {
                sink += wasm.get_entity_world_x(unpackEntityId(chunk.entityId(row)).index);
              }
            }
          });
        })(),
      );
      const frames = await countFrames(handle);
      for (const frame of frames) expect(frame.get_entity_world_x).toBe(count);
      expect(Number.isFinite(sink)).toBe(true);
    } finally {
      await handle.dispose();
    }
  }, 60_000);
});
