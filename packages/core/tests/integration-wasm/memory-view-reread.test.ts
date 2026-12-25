/**
 * `CORE:MEMORY_VIEW_DETACHED` is for a view somebody may keep an array of. A view whose owner reads
 * `.array` at each use, and gives it to nobody, is silent. Real WASM: the memory grows by a Rust
 * allocation and the frame loop sees it. No hand-set epoch, no `noteGrowth` call.
 * Dev only: production has no such warning, so a silent case there would prove nothing.
 * `p1-memory-growth.test.ts` and the vite dev-strip test hold the production side.
 */
import { describe, expect, it } from "vitest";

import type { GwenErrorPayload, TransformSample2D, TransformSample3D } from "@gwenjs/schema";

import { defineActor, definePrefab, useActor, useTransform3D } from "../../src/actor/index.js";
import type { Transform3DHandle } from "../../src/actor/index.js";
import { transformPairOf } from "../../src/engine/transform-pair.js";
import { CoreErrorCodes, defineComponent, Types } from "../../src/index.js";
import { entityIndex } from "../../src/types/entity.js";
import { TRANSFORM_READER_WASM, wasmDataUrl } from "./fixtures/transform-reader.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;
const MAX_ENTITIES = 64;

const Tag = defineComponent({ name: "RereadTag", schema: { v: Types.f32 }, defaults: { v: 0 } });

interface ReaderExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  step: (dt: number) => void;
  read_x: () => number;
  read_y: () => number;
}

declare module "@gwenjs/schema" {
  interface GwenWasmModules {
    "reread-reader": ReaderExports;
  }
}

/** Boots a real engine, runs `body`, disposes the engine in `finally`. */
async function withEngine(
  body: (handle: RealEngineHandle) => Promise<void>,
  physicsHz?: number,
): Promise<void> {
  const handle = await createRealEngine({
    variant: "light",
    maxEntities: MAX_ENTITIES,
    ...(physicsHz === undefined ? {} : { physicsHz }),
  });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

/** Every detached-view warning of the engine, as it is emitted. */
function detachedWarnings(handle: RealEngineHandle): GwenErrorPayload[] {
  const seen: GwenErrorPayload[] = [];
  handle.engine.errors.on((event) => {
    if (event.code === CoreErrorCodes.MEMORY_VIEW_DETACHED) seen.push(event);
  });
  return seen;
}

function viewsOf(seen: readonly GwenErrorPayload[]): unknown[] {
  return seen.map((event) => event.context?.["view"]);
}

/** Grows the core memory by Rust allocations, then runs one frame so the loop sees it. */
async function growAndAdvance(handle: RealEngineHandle, dt = STEP): Promise<void> {
  const memory = handle.bridge.getLinearMemory();
  if (memory === null) throw new Error("wasm memory unavailable");
  const bytes = memory.buffer.byteLength;
  const epoch = handle.engine.memory.epoch;
  for (let i = 0; i < 64 && memory.buffer.byteLength === bytes; i += 1) {
    handle.bridge.allocSharedBuffer(1024 * 1024);
  }
  await handle.advance(1, dt);
  expect(memory.buffer.byteLength).toBeGreaterThan(bytes);
  expect(handle.engine.memory.epoch).toBeGreaterThan(epoch);
}

describe("views the framework reads again at each use", () => {
  it.runIf(__GWEN_DEV__)("silent 2D histories", async () => {
    await withEngine(async (handle) => {
      const { engine } = handle;
      const seen = detachedWarnings(handle);
      const entity = engine.createEntity();
      handle.bridge.engine().add_entity_transform(entityIndex(entity), 3, 4, 0, 1, 1);
      const reader = engine.inject("transform:2d");
      const ref = reader.track(entity);
      await handle.advance(3, STEP);
      const pair = transformPairOf(engine);
      if (pair === null) throw new Error("expected the 2D history pair");
      const before = [pair.current, pair.previous, pair.currentFlags, pair.previousFlags];

      await growAndAdvance(handle);

      expect(before.map((array) => array.byteLength)).toEqual([0, 0, 0, 0]);
      const sample: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
      expect(reader.read(ref, sample)).toBe(true);
      expect([sample.x, sample.y]).toEqual([3, 4]);
      const base = entityIndex(entity) * 8;
      expect([pair.current[base], pair.previous[base]]).toEqual([3, 3]);
      expect(viewsOf(seen)).toEqual([]);
    }, 60);
  });

  it.runIf(__GWEN_DEV__)("silent 3D histories", async () => {
    await withEngine(async (handle) => {
      const { engine } = handle;
      const seen = detachedWarnings(handle);
      const Node = defineActor("RereadNode3D", definePrefab([Tag]), () => {
        useTransform3D().setPosition(1, 2, 3);
      });
      await engine.use(Node._plugin);
      const entity = engine.run(() => useActor(Node).spawn());
      const reader = engine.inject("transform:3d");
      const ref = reader.track(entity);
      const sample: TransformSample3D = {
        x: 0,
        y: 0,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
      };
      // A render between two steps (alpha < 1) reads both float views and both flag views.
      let rendered = 0;
      engine.hooks.hook("engine:render", () => {
        if (reader.read(ref, sample)) rendered += 1;
      });
      await handle.advance(3, STEP * 1.5);
      expect(rendered).toBeGreaterThan(0);

      await growAndAdvance(handle, STEP * 1.5);

      sample.x = 0;
      sample.y = 0;
      sample.z = 0;
      expect(reader.read(ref, sample)).toBe(true);
      expect([sample.x, sample.y, sample.z]).toEqual([1, 2, 3]);
      expect(viewsOf(seen)).toEqual([]);
    }, 60);
  });

  it.runIf(__GWEN_DEV__)("silent 3D world read", async () => {
    await withEngine(async (handle) => {
      const { engine } = handle;
      const seen = detachedWarnings(handle);
      const handles: Transform3DHandle[] = [];
      const Node = defineActor("RereadWorld3D", definePrefab([Tag]), () => {
        const transform = useTransform3D();
        transform.setPosition(1, 2, 3);
        handles.push(transform);
      });
      await engine.use(Node._plugin);
      engine.run(() => useActor(Node).spawn());
      await handle.advance(1, STEP);
      const node = handles[0];
      if (node === undefined) throw new Error("expected one 3D handle");
      expect([node.world.x, node.world.y, node.world.z]).toEqual([1, 2, 3]);

      await growAndAdvance(handle);
      node.setPosition(5, 6, 7);
      await handle.advance(1, STEP);

      expect([node.world.x, node.world.y, node.world.z]).toEqual([5, 6, 7]);
      expect(viewsOf(seen)).toEqual([]);
    });
  });

  it.runIf(__GWEN_DEV__)("silent staging", async () => {
    await withEngine(async (handle) => {
      const { engine } = handle;
      const seen = detachedWarnings(handle);
      await handle.advance(1, STEP);
      const first = engine.createEntity();
      engine.addComponent(first, Tag, { v: 3 });

      await growAndAdvance(handle);

      const second = engine.createEntity();
      engine.addComponent(second, Tag, { v: 7 });
      expect(engine.getComponent(second, Tag)).toEqual({ v: 7 });
      expect(engine.getComponent(first, Tag)).toEqual({ v: 3 });
      expect(viewsOf(seen)).toEqual([]);
    });
  });

  it.runIf(__GWEN_DEV__)("silent module transforms", async () => {
    await withEngine(async (handle) => {
      const { engine, bridge } = handle;
      const seen = detachedWarnings(handle);
      const entity = bridge.createEntity();
      expect(entity.index).toBe(0);
      bridge.engine().add_entity_transform(entity.index, 3.5, -2, 0, 1, 1);
      const module = await engine.loadWasmModule<ReaderExports>({
        name: "reread-reader",
        url: wasmDataUrl(TRANSFORM_READER_WASM),
        memory: {
          regions: [
            { name: "transforms", byteOffset: 1024, byteLength: MAX_ENTITIES * 32, type: "f32" },
          ],
        },
        transformRegion: "transforms",
        step: (loaded, dt) => loaded.exports.step(dt),
      });
      await handle.advance(1, STEP);
      expect(module.exports.read_x()).toBe(3.5);

      await growAndAdvance(handle);
      bridge.engine().set_entity_local_position(0, 9, 8);
      await handle.advance(1, STEP);

      expect([module.exports.read_x(), module.exports.read_y()]).toEqual([9, 8]);
      expect(viewsOf(seen)).toEqual([]);
    });
  });

  it.runIf(__GWEN_DEV__)("a plain view warns per growth", async () => {
    await withEngine(async (handle) => {
      const { engine, bridge } = handle;
      const seen = detachedWarnings(handle);
      const ptr = bridge.allocSharedBuffer(16);
      const at = { type: "u8" as const, ptr: () => ptr, length: () => 16 };
      const plain = engine.memory.view({ name: "test:plain", ...at });
      const off = engine.memory.view({ name: "test:off", rereadsArray: false, ...at });
      plain.array[0] = 42;
      await handle.advance(1, STEP);

      const epochs: number[] = [];
      for (let growth = 0; growth < 2; growth += 1) {
        expect([plain.array[0], off.array[0]]).toEqual([42, 42]);
        await growAndAdvance(handle);
        epochs.push(engine.memory.epoch);
      }

      expect(seen.map((event) => [event.context?.["view"], event.context?.["epoch"]])).toEqual(
        epochs.flatMap((epoch) => [
          ["test:plain", epoch],
          ["test:off", epoch],
        ]),
      );
      for (const event of seen) {
        expect(event.level).toBe("warning");
        expect(Object.keys(event.context ?? {})).toEqual(["view", "epoch", "frame"]);
        expect(event.context?.["frame"]).toBeTypeOf("number");
        expect(event.message).toContain(String(event.context?.["view"]));
        expect(event.message).toContain("WASM memory grew");
        expect(event.message).toContain("read view.array again");
        expect(event.message).not.toContain("after any WASM call");
      }
    });
  });

  it.runIf(__GWEN_DEV__)("a marked view is silent", async () => {
    await withEngine(async (handle) => {
      const { engine, bridge } = handle;
      const seen = detachedWarnings(handle);
      const ptr = bridge.allocSharedBuffer(16);
      const at = { type: "u8" as const, ptr: () => ptr, length: () => 16 };
      const plain = engine.memory.view({ name: "test:plain", ...at });
      const marked = engine.memory.view({ name: "test:marked", rereadsArray: true, ...at });
      plain.array[0] = 42;
      expect(marked.array[0]).toBe(42);
      await handle.advance(1, STEP);

      await growAndAdvance(handle);

      expect(marked.array[0]).toBe(42);
      expect(viewsOf(seen)).toEqual(["test:plain"]);
    });
  });
});
