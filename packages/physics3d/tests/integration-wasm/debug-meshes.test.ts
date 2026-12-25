/**
 * The mesh and the heightfield in `physics3d:debug`: the real WASM, through the public composables
 * and the service. Only the network and the worker thread are gated.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { DebugCollider3D, EntityId } from "@gwenjs/schema";
import "../../src/augment";
import {
  useHeightfieldCollider,
  useMeshCollider,
  useStaticBody,
} from "../../src/composables/index";
import { _bvhWorkerCallbacks } from "../../src/plugin/bvh";
import type { Physics3DColliderShape } from "../../src/types/colliders";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import { disposeActorWorlds, loadEncoder, openActorWorld, thrown } from "../support/actor-world";

beforeAll(async () => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
  await loadEncoder();
});

/** The loads that answer only when the test says so, in the order they started. */
const waiting: (() => void)[] = [];
let brokenWorker = false;

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
  for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
  _bvhWorkerCallbacks.clear();
  waiting.length = 0;
  brokenWorker = false;
});

type Job = { id: number; vertices: Float32Array; indices: Uint32Array };

/**
 * A url with "missing" is a 404. Every other url is a baked square. The worker takes its message
 * as a thread does: what is in `transfer` leaves the sender.
 */
function gateLoads(): void {
  vi.stubGlobal("fetch", (url: string) => {
    return new Promise<Response>((resolve) => {
      waiting.push(() => {
        const { vertices, indices } = square();
        resolve(
          url.includes("missing")
            ? new Response(null, { status: 404 })
            : new Response(new Uint8Array(build_bvh_buffer(vertices, indices))),
        );
      });
    });
  });
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage(message: Job, transfer: ArrayBuffer[]): void {
        const { id, vertices, indices } = structuredClone(message, { transfer });
        waiting.push(() => {
          const data = brokenWorker
            ? { id, bvhBytes: null, error: "broken worker" }
            : { id, bvhBytes: build_bvh_buffer(vertices, indices), error: null };
          this.onmessage?.({ data });
        });
      }
    },
  );
}

/** Ends every load in flight and runs what waits for them. */
async function answer(): Promise<void> {
  for (const end of waiting.splice(0)) end();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** A square 1 m wide, flat on the body, cut in `cells` x `cells`. */
function square(cells = 1) {
  const side = cells + 1;
  const vertices = new Float32Array(side * side * 3);
  for (let row = 0; row < side; row += 1) {
    for (let col = 0; col < side; col += 1) {
      vertices.set([col / cells - 0.5, 0, row / cells - 0.5], (row * side + col) * 3);
    }
  }
  const indices = new Uint32Array(cells * cells * 6);
  for (let row = 0; row < cells; row += 1) {
    for (let col = 0; col < cells; col += 1) {
      const a = row * side + col;
      indices.set([a, a + side, a + 1, a + 1, a + side, a + side + 1], (row * cells + col) * 6);
    }
  }
  return { vertices, indices };
}
/** 512 triangles: built in the worker. */
const BIG = 16;
const URL_OF_SQUARE = "/bvh/square.bin";
const NONE = { vertices: new Float32Array(0), indices: new Uint32Array(0) };
const meshShape = (arrays = square()) => ({ type: "mesh", ...arrays }) as const;
/** 2 x 2 samples at `height`. */
const level = (height: number) => new Float32Array(4).fill(height);
const field = (heights = level(0)): Physics3DColliderShape => ({
  type: "heightfield",
  heights,
  rows: 2,
  cols: 2,
});
const listedMesh = (arrays = square()) => ({ kind: "mesh", ...arrays });
const listedField = (heights = level(0)) => ({
  kind: "heightfield",
  rows: 2,
  cols: 2,
  heights,
  scaleX: 1,
  scaleY: 1,
  scaleZ: 1,
});

/** A real world with no gravity, and what a tool reads of it. */
async function open() {
  const world = await openActorWorld(0);
  const { engine, physics } = world;
  /** The service, as a tool takes it. A build without it fails on this line. */
  const listed = (): readonly DebugCollider3D[] => {
    const service = engine.tryInject("physics3d:debug");
    expect(service, "physics3d:debug").toBeDefined();
    return service?.colliders() ?? [];
  };
  const of = (id: EntityId) => listed().filter((c) => c.entityId === id);
  const shapes = (id: EntityId) => of(id).map((c) => c.shape);
  /** A static body of the service, with no collider yet. */
  const body = () => {
    const id = engine.createEntity();
    physics.createBody(id, { kind: "fixed" });
    return id;
  };
  /** A load of the service that fails is read by no test: its rejection is not unhandled. */
  const unheard = (id: number) => void physics._getBvhLoadState(id)?.ready.catch(() => undefined);
  return { ...world, listed, of, shapes, body, unheard };
}

const round = (values: readonly number[]) => values.map((v) => Math.round(v * 1000) / 1000 + 0);
const at = ({ x, y, z }: DebugCollider3D) => round([x, y, z]);
const turn = ({ rotation: { x, y, z, w } }: DebugCollider3D) => round([x, y, z, w]);

/** A quarter turn about X, then one about Y: it takes X to -Z. */
const TURNED = { x: 0.5, y: 0.5, z: -0.5, w: 0.5 };
const QUAT = [0.5, 0.5, -0.5, 0.5];

describe("physics3d:debug meshes", () => {
  it.runIf(__GWEN_DEV__)("mesh geometry and pose", async () => {
    const world = await open();
    const actor = await world.spawn(() => {
      useStaticBody();
      useMeshCollider({ ...square(), offsetX: 10 });
    });
    const served = world.body();
    world.physics.addCollider(served, { shape: meshShape(square(2)), offsetX: 10, colliderId: 4 });
    for (const id of [actor, served]) {
      world.physics.setBodyState(id, { position: { x: 1, y: 2, z: 3 }, rotation: TURNED });
    }
    const rows = (id: EntityId) => world.of(id).map((c) => [c.shape, at(c), turn(c)]);
    expect(rows(actor)).toEqual([[listedMesh(), [1, 2, -7], QUAT]]);
    expect(rows(served)).toEqual([[listedMesh(square(2)), [1, 2, -7], QUAT]]);
  });

  it.runIf(__GWEN_DEV__)("kept arrays", async () => {
    const world = await open();
    const id = world.body();
    const mine = square();
    const heights = level(0.5);
    world.physics.addCollider(id, { shape: meshShape(mine), colliderId: 1 });
    world.physics.addCollider(id, { shape: field(heights), colliderId: 2 });
    const arrays = () =>
      world
        .shapes(id)
        .flatMap((s) =>
          s.kind === "mesh" ? [s.vertices, s.indices] : s.kind === "heightfield" ? [s.heights] : [],
        );
    const first = arrays();
    expect(first).toHaveLength(3);
    arrays().forEach((array, i) => expect(array).toBe(first[i]));

    const scribble = (target: { vertices: Float32Array; indices: Uint32Array }) => {
      target.vertices.fill(9);
      target.indices.fill(0);
    };
    scribble(mine);
    heights.fill(9);
    expect(world.shapes(id)).toEqual([listedMesh(), listedField(level(0.5))]);

    const next = square(2);
    expect(world.physics.rebuildMeshCollider(id, 1, next.vertices, next.indices)).toBe(true);
    scribble(next);
    expect(world.shapes(id)).toEqual([listedMesh(square(2)), listedField(level(0.5))]);

    // One `shape` object for two colliders: a rebuild writes into it.
    const shared = meshShape();
    const other = world.body();
    world.physics.addCollider(other, { shape: shared, colliderId: 1 });
    world.physics.addCollider(other, { shape: shared, colliderId: 2 });
    const again = square(2);
    world.physics.rebuildMeshCollider(other, 2, again.vertices, again.indices);
    expect(world.shapes(other)).toEqual([listedMesh(), listedMesh(square(2))]);
  });

  it.runIf(__GWEN_DEV__)("heightfield corners", async () => {
    const world = await open();
    const [rows, cols] = [3, 4];
    const heights = new Float32Array(rows * cols);
    const corners = [
      [0, 0, 0.25],
      [0, cols - 1, 1],
      [rows - 1, 0, 0.5],
      [rows - 1, cols - 1, 0.75],
    ] as const;
    for (const [r, c, h] of corners) heights[r * cols + c] = h;
    const shape = { type: "heightfield", heights, rows, cols } as const;
    const id = world.body();
    world.physics.addCollider(id, {
      shape: { ...shape, scaleX: 6, scaleY: 2, scaleZ: 4 },
      offsetX: 10,
      offsetY: 10,
      offsetZ: 10,
      isSensor: true,
      colliderId: 1,
    });
    world.physics.setBodyState(id, { position: { x: 1, y: 2, z: 3 } });
    const actor = await world.spawn(() => {
      useStaticBody();
      useHeightfieldCollider({ heights: level(0.5), rows: 2, cols: 2 });
    });
    expect(world.shapes(actor)).toEqual([listedField(level(0.5))]);

    const [one] = world.of(id);
    expect([one?.shape, one && at(one), one?.sensor]).toEqual([
      { ...shape, type: undefined, kind: "heightfield", scaleX: 6, scaleY: 2, scaleZ: 4 },
      [1, 2, 3],
      false,
    ]);
    if (one?.shape.kind !== "heightfield") return;
    const { scaleX, scaleY, scaleZ } = one.shape;
    await world.advance(1);
    const down = (x: number, z: number) =>
      world.physics.castRay({ x: one.x + x, y: 10, z: one.z + z }, { x: 0, y: -1, z: 0 }, 20);
    for (const [r, c, h] of corners) {
      const x = (c / (cols - 1) - 0.5) * scaleX;
      const z = (r / (rows - 1) - 0.5) * scaleZ;
      // A millimetre into the cell: a ray on the very edge can miss.
      const hit = down(x - Math.sign(x) * 0.001, z - Math.sign(z) * 0.001);
      expect(hit?.point.y).toBeCloseTo(one.y + h * scaleY, 1);
    }
    expect([down(scaleX / 2 + 0.01, 0), down(0, scaleZ / 2 + 0.01)]).toEqual([null, null]);
  });

  it.runIf(__GWEN_DEV__)("baked url mesh", async () => {
    gateLoads();
    const world = await open();
    const actor = await world.spawn(() => {
      useStaticBody();
      useMeshCollider({ __bvhUrl: URL_OF_SQUARE });
    });
    const served = world.body();
    // The service takes arrays with its url: the world never reads them.
    world.physics.addCollider(served, {
      shape: meshShape(),
      __bvhUrl: URL_OF_SQUARE,
      colliderId: 1,
    });
    world.unheard(1);
    const failed = world.body();
    world.physics.addCollider(failed, {
      shape: meshShape(NONE),
      __bvhUrl: "/bvh/missing.bin",
      colliderId: 2,
    });
    world.unheard(2);
    const aborted = world.body();
    world.physics.addCollider(aborted, {
      shape: meshShape(NONE),
      __bvhUrl: URL_OF_SQUARE,
      colliderId: 3,
    });
    world.unheard(3);
    world.physics._getBvhLoadState(3)?.abort();
    expect(world.listed()).toEqual([]);
    await answer();
    expect([actor, served, failed, aborted].map(world.shapes)).toEqual([
      [listedMesh(NONE)],
      [listedMesh(NONE)],
      [],
      [],
    ]);
  });

  it.runIf(__GWEN_DEV__)("rebuilt mesh", async () => {
    gateLoads();
    const world = await open();
    const rows = (id: EntityId) => world.of(id).map((c) => [c.shape, at(c), c.sensor]);
    const rebuild = (id: EntityId, arrays = square(2)) =>
      world.physics.rebuildMeshCollider(id, 1, arrays.vertices, arrays.indices, {
        offsetX: 10,
        isSensor: true,
      });
    const rebuilt = [[listedMesh(square(2)), [10, 0, 0], true]];
    const loaded = world.body();
    world.physics.addCollider(loaded, { shape: meshShape(), offsetY: 5, colliderId: 1 });
    expect(rebuild(loaded)).toBe(true);
    expect(rows(loaded)).toEqual(rebuilt);

    // Refused: an index past the last vertex.
    const bad = { vertices: square().vertices, indices: new Uint32Array([0, 1, 99]) };
    expect(thrown(() => rebuild(loaded, bad))).toBeDefined();
    expect(rows(loaded)).toEqual(rebuilt);

    const loading = world.body();
    const baked = world.body();
    for (const id of [loading, baked]) {
      world.physics.addCollider(id, {
        shape: meshShape(NONE),
        __bvhUrl: URL_OF_SQUARE,
        colliderId: 1,
      });
      world.unheard(1);
    }
    rebuild(loading);
    expect(rows(loading)).toEqual(rebuilt);
    await answer();
    expect(rows(loading)).toEqual(rebuilt);
    expect(rows(baked)).toEqual([[listedMesh(NONE), [0, 0, 0], false]]);
    rebuild(baked);
    expect(rows(baked)).toEqual(rebuilt);

    // The id of a box: the world holds the mesh in its place.
    const boxed = world.body();
    const half = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
    world.physics.addCollider(boxed, { shape: half, colliderId: 1 });
    rebuild(boxed);
    expect(rows(boxed)).toEqual(rebuilt);

    // Off, then rebuilt: the world adds it enabled.
    let mesh: { enabled: boolean; readonly colliderId: number } | undefined;
    const actor = await world.spawn(() => {
      useStaticBody();
      mesh = useMeshCollider(square());
    });
    if (mesh) mesh.enabled = false;
    expect(rows(actor)).toEqual([]);
    const arrays = square(2);
    world.physics.rebuildMeshCollider(
      actor,
      mesh?.colliderId ?? -1,
      arrays.vertices,
      arrays.indices,
    );
    expect(rows(actor)).toEqual([[listedMesh(square(2)), [0, 0, 0], false]]);
  });

  it.runIf(__GWEN_DEV__)("heightfield update", async () => {
    const world = await open();
    let body: { enable(): void; disable(): void } | undefined;
    let terrain: { update(heights: Float32Array): void } | undefined;
    const actor = await world.spawn(() => {
      body = useStaticBody();
      terrain = useHeightfieldCollider({ heights: level(0), rows: 2, cols: 2 });
    });
    expect(world.shapes(actor)).toEqual([listedField(level(0))]);
    const next = level(1);
    terrain?.update(next);
    next.fill(9);
    expect(world.shapes(actor)).toEqual([listedField(level(1))]);
    expect(thrown(() => terrain?.update(level(Number.NaN)))).toBeDefined();
    expect(world.shapes(actor)).toEqual([]);
    body?.disable();
    body?.enable();
    expect(world.shapes(actor)).toEqual([listedField(level(1))]);
  });

  it.runIf(__GWEN_DEV__)("mesh off, on and pooled", async () => {
    gateLoads();
    const world = await open();
    let body: { enable(): void; disable(): void } | undefined;
    const factory = () => {
      body = useStaticBody();
      useMeshCollider(square());
      useHeightfieldCollider({ heights: level(0), rows: 2, cols: 2 });
      useMeshCollider({ __bvhUrl: URL_OF_SQUARE });
    };
    const meshes = (id: EntityId) =>
      world
        .shapes(id)
        .map((s) => (s.kind === "mesh" ? `mesh ${s.vertices.length}` : s.kind))
        .sort();
    const all = ["heightfield", "mesh 0", "mesh 12"];
    const now = ["heightfield", "mesh 12"];

    const actor = await world.spawn(factory);
    await answer();
    expect(meshes(actor)).toEqual(all);
    body?.disable();
    expect(meshes(actor)).toEqual([]);
    body?.enable();
    expect(meshes(actor)).toEqual(now);
    await answer();
    expect(meshes(actor)).toEqual(all);
    world.engine.destroyEntity(actor);

    const pool = await world.pooled(factory);
    const first = pool.acquire();
    await answer();
    pool.release(first);
    await world.advance(1);
    expect(world.listed()).toEqual([]);
    const next = pool.acquire();
    await answer();
    expect(meshes(next)).toEqual(all);
    expect(world.listed()).toHaveLength(3);
  });

  it.runIf(__GWEN_DEV__)("worker mesh", async () => {
    gateLoads();
    const world = await open();
    const mine = square(BIG);
    const actor = await world.spawn(() => {
      useStaticBody();
      useMeshCollider(square(BIG));
    });
    const served = world.body();
    world.physics.addCollider(served, { shape: meshShape(mine), colliderId: 1 });
    world.unheard(1);
    const aborted = world.body();
    world.physics.addCollider(aborted, { shape: meshShape(square(BIG)), colliderId: 2 });
    world.unheard(2);
    world.physics._getBvhLoadState(2)?.abort();
    expect(world.listed()).toEqual([]);
    mine.vertices.fill(9);
    mine.indices.fill(0);
    await answer();
    expect([actor, served, aborted].map(world.shapes)).toEqual([
      [listedMesh(square(BIG))],
      [listedMesh(square(BIG))],
      [],
    ]);

    brokenWorker = true;
    const failed = world.body();
    world.physics.addCollider(failed, { shape: meshShape(square(BIG)), colliderId: 3 });
    world.unheard(3);
    await answer();
    expect(world.shapes(failed)).toEqual([]);
  });
});
