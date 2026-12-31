/**
 * gwen#2069: what `QueryChunk` promises for all of 1.x, on real wasm. A published kit reads a
 * column once per chunk, so `get`, `entityId` and `count` must move no memory and release no
 * query. Every raw export of the instance is counted, free functions too.
 */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { defineComponent, Types } from "../../src/schema";
import { useQuery } from "../../src/system";
import type { EntityId } from "../../src/types/entity";
import { createRealEngine } from "./harness.js";

const PROMISE =
  "For all of 1.x, it moves no memory and releases no query, and `get(D)` stays true until another call.";

const Position = defineComponent({ name: "PromisePosition", schema: { x: Types.f32 } });
const Velocity = defineComponent({ name: "PromiseVelocity", schema: { vx: Types.f32 } });
/** An entity that holds it is in another chunk. */
const Extra = defineComponent({ name: "PromiseExtra", schema: { v: Types.f32 } });

const OriginalInstance = WebAssembly.Instance;
const exportCalls: string[] = [];

class CountedInstance implements WebAssembly.Instance {
  readonly exports: WebAssembly.Exports;

  constructor(module: WebAssembly.Module, imports?: WebAssembly.Imports) {
    const counted: WebAssembly.Exports = {};
    for (const [name, value] of Object.entries(new OriginalInstance(module, imports).exports)) {
      counted[name] =
        typeof value === "function"
          ? (...args: unknown[]): unknown => {
              exportCalls.push(name);
              return value(...args);
            }
          : value;
    }
    this.exports = counted;
  }
}

/** The JSDoc of each member of `QueryChunk`, its lines joined. */
function chunkDocs(): Map<string, string> {
  const file = new URL("../../../schema/src/query-types.ts", import.meta.url);
  const after = readFileSync(file, "utf8").split("export interface QueryChunk")[1] ?? "";
  const body = after.split("\n}")[0] ?? "";
  const members = body.matchAll(/\/\*\*((?:[^*]|\*(?!\/))*)\*\/\s*(?:readonly )?(\w+)/g);
  return new Map(
    Array.from(members, ([, doc = "", name = ""]) => [
      name,
      doc
        .replace(/\n\s*\*/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    ]),
  );
}

it("chunk.get, chunk.entityId and chunk.count keep the promise of their JSDoc", async () => {
  const docs = chunkDocs();
  for (const member of ["get", "entityId", "count"]) {
    expect(docs.get(member) ?? "", member).toContain(PROMISE);
  }

  WebAssembly.Instance = CountedInstance;
  try {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine } = handle;
      const ids = Array.from({ length: 7 }, (_, row) => {
        const id = engine.createEntity();
        engine.addComponent(id, Position, { x: row });
        engine.addComponent(id, Velocity, { vx: row });
        if (row > 2) engine.addComponent(id, Extra, { v: 0 });
        return id;
      });
      const query = engine.run(() => useQuery([Position, Velocity]));
      const memory = engine.memory.linearMemory();
      if (memory === null) throw new Error("no linear memory");

      /** Every column taken so far. A grown memory would leave it with no row. */
      const taken: Float32Array[] = [];
      function kept<T>(call: () => T): T {
        const buffer = memory?.buffer;
        const lengths = taken.map((column) => column.length);
        const made = exportCalls.length;
        const value = call();
        expect(exportCalls.slice(made)).toEqual([]);
        expect(memory?.buffer === buffer).toBe(true);
        expect(taken.map((column) => column.length)).toEqual(lengths);
        return value;
      }

      const read: EntityId[] = [];
      for (let pass = 0; pass < 2; pass += 1) {
        for (const chunk of query) {
          const position = kept(() => chunk.get(Position));
          taken.push(position.x);
          expect(kept(() => chunk.get(Position))).toBe(position);
          const velocity = kept(() => chunk.get(Velocity));
          taken.push(velocity.vx);
          for (let call = 0; call < 2; call += 1) {
            const rows = kept(() => chunk.count);
            expect(rows).toBe(position.x.length);
            read.push(kept(() => chunk.entityId(0)));
            read.push(kept(() => chunk.entityId(rows - 1)));
            expect(kept(() => chunk.get(Position))).toBe(position);
            expect(kept(() => chunk.get(Velocity))).toBe(velocity);
          }
        }
      }

      // Two chunks, two passes, two calls, first and last row.
      expect(read).toHaveLength(16);
      expect(new Set(read).size).toBe(4);
      expect(ids).toEqual(expect.arrayContaining(read));
      // The counter sees the exports of the instance.
      expect(exportCalls).toContain("engine_query_chunks");
    } finally {
      await handle.dispose();
    }
  } finally {
    WebAssembly.Instance = OriginalInstance;
  }
});
