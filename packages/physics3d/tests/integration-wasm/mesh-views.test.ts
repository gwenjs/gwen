/**
 * A mesh of 500 triangles or more, given as views on one larger buffer: the BVH worker builds it
 * from the views, not from their whole buffer. Real WASM, through the service. Only the worker
 * thread is replaced.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { _bvhWorkerCallbacks } from "../../src/plugin/bvh";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import { disposeActorWorlds, loadEncoder, openActorWorld } from "../support/actor-world";

beforeAll(async () => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
  await loadEncoder();
});

type Job = { id: number; vertices: Float32Array; indices: Uint32Array };

/** The BVH worker without its thread: what is in `transfer` leaves the sender. */
class ThreadlessWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;

  postMessage(message: Job, transfer: ArrayBuffer[]): void {
    const { id, vertices, indices } = structuredClone(message, { transfer });
    queueMicrotask(() => {
      try {
        const bvhBytes = build_bvh_buffer(vertices, indices);
        this.onmessage?.({ data: { id, bvhBytes, error: null } });
      } catch (err: unknown) {
        this.onmessage?.({ data: { id, bvhBytes: null, error: String(err) } });
      }
    });
  }
}

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
  for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
  _bvhWorkerCallbacks.clear();
});

const CELLS = 50;
const SIDE = CELLS + 1;
const VERTEX_FLOATS = SIDE * SIDE * 3;
const INDEX_COUNT = CELLS * CELLS * 6;

/** A floor 5 m wide at y = 0.5, cut in 5,000 triangles, in arrays of its own. */
function floor() {
  const vertices = new Float32Array(VERTEX_FLOATS);
  for (let row = 0; row < SIDE; row += 1) {
    for (let col = 0; col < SIDE; col += 1) {
      vertices.set([(col / CELLS) * 5 - 2.5, 0.5, (row / CELLS) * 5 - 2.5], (row * SIDE + col) * 3);
    }
  }
  const indices = new Uint32Array(INDEX_COUNT);
  for (let row = 0; row < CELLS; row += 1) {
    for (let col = 0; col < CELLS; col += 1) {
      const a = row * SIDE + col;
      const cell = [a, a + SIDE, a + 1, a + 1, a + SIDE, a + SIDE + 1];
      indices.set(cell, (row * CELLS + col) * 6);
    }
  }
  return { vertices, indices };
}

/**
 * The same floor as views on one buffer, as a loaded model holds it: normals, vertices,
 * indices, then `tail` bytes. Neither view starts at byte 0.
 */
function floorAsViews(tail = 0) {
  const own = floor();
  const floats = VERTEX_FLOATS * 2;
  const buffer = new ArrayBuffer((floats + INDEX_COUNT) * 4 + tail);
  const normals = new Float32Array(buffer, 0, VERTEX_FLOATS);
  for (let at = 1; at < VERTEX_FLOATS; at += 3) normals[at] = 1;
  const vertices = new Float32Array(buffer, 0, floats).subarray(VERTEX_FLOATS);
  vertices.set(own.vertices);
  const indices = new Uint32Array(buffer, 0, floats + INDEX_COUNT).subarray(floats);
  indices.set(own.indices);
  return { buffer, vertices, indices };
}

/** Where a ball dropped on a floor made of these arrays is after 2 s, to 0.1 m. */
async function restingHeight({ vertices, indices }: ReturnType<typeof floor>): Promise<number> {
  vi.stubGlobal("Worker", ThreadlessWorker);
  const world = await openActorWorld();
  const id = world.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed" });
  world.physics.addCollider(id, { shape: { type: "mesh", vertices, indices }, colliderId: 1 });
  // A load that fails leaves no floor: the height of the ball says so.
  await world.physics._getBvhLoadState(1)?.ready.catch(() => undefined);
  const ball = world.ball(0);
  await world.advance(120);
  return world.y(ball);
}

describe("mesh collider BVH job — a mesh given as views", () => {
  it("a big mesh given as views holds a ball where its own arrays do", async () => {
    const own = await restingHeight(floor());
    const views = await restingHeight(floorAsViews());
    expect({ own, views }).toEqual({ own: 0.7, views: 0.7 });
  });

  it("a big mesh given as views on a buffer whose length is not a multiple of 4 holds a ball", async () => {
    const shape = floorAsViews(2);
    expect(shape.buffer.byteLength % 4).toBe(2);
    expect(await restingHeight(shape)).toBe(0.7);
  });

  it("a big mesh given as views leaves the buffer of the caller as it was", async () => {
    const shape = floorAsViews();
    const before = shape.buffer.slice(0);
    expect(await restingHeight(shape)).toBe(0.7);
    // A detached buffer has no length.
    expect(shape.buffer.byteLength).toBe(before.byteLength);
    expect(new Uint8Array(shape.buffer)).toEqual(new Uint8Array(before));
  });
});
