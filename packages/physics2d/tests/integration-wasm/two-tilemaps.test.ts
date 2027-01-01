/**
 * Two tilemaps in one 2D world keep their collisions. Real plugin, real WASM. A box of half-size 4
 * rests at y = -4 on a `HIGH` floor and at y = 12 on a `LOW` one.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it } from "vitest";

import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { createTilemapChunkOrchestrator } from "../../src/helpers/orchestration";
import { buildTilemapPhysicsChunks } from "../../src/helpers/tilemap";
import { defineCollisions } from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";
import type {
  BuildTilemapPhysicsChunksInput,
  ColliderOptions,
  Physics2DAPI,
  TilemapPhysicsChunk,
} from "../../src/types/index";
import { codeOf } from "../support/joint";

const HIGH = [1, 1, 0, 0];
const LOW = [0, 0, 1, 1];
const VIEW = [{ chunkX: 0, chunkY: 0 }];

const opened: RealEngineHandle[] = [];

setFlagsFromString("--expose-gc");
const collect: unknown = runInNewContext("gc");

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

function map(tiles: number[], name?: string): BuildTilemapPhysicsChunksInput {
  const size = { mapWidthTiles: 2, mapHeightTiles: 2, chunkSizeTiles: 2, tileSizePx: 16 };
  return { tiles, ...size, ...(name !== undefined && { name }) };
}

function floor(tiles: number[], name?: string): TilemapPhysicsChunk {
  const [chunk] = buildTilemapPhysicsChunks(map(tiles, name)).chunks;
  if (chunk === undefined) throw new Error("expected one chunk");
  return chunk;
}

async function openWorld() {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
  let started = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 32, gravity: { x: 0, y: 500 } }));
    opened.push(handle);
    started = true;
  } finally {
    if (!started) await handle.dispose();
  }
  const physics = handle.engine.inject("physics2d");
  const boxes: EntityId[] = [];
  return {
    handle,
    physics,
    drop(x: number, opts?: ColliderOptions): void {
      const box = handle.engine.createEntity();
      physics.addRigidBody(box, "dynamic", x, -20);
      physics.addBoxCollider(box, 4, 4, opts);
      boxes.push(box);
    },
    /** Where each box is after two seconds. */
    async heights(): Promise<Array<number | "fell">> {
      await handle.advance(120, 1 / 60);
      return boxes.map((box) => {
        const y = physics.getPosition(box)?.y;
        return y !== undefined && y < 100 ? Math.round(y) : "fell";
      });
    },
  };
}

/** The service, and the keys it was given to load. Each call reaches the real one. */
function record(physics: Physics2DAPI): { service: Physics2DAPI; keys: string[] } {
  const keys: string[] = [];
  const service: Physics2DAPI = {
    ...physics,
    loadTilemapPhysicsChunk(chunk, x, y, opts) {
      keys.push(chunk.key);
      physics.loadTilemapPhysicsChunk(chunk, x, y, opts);
    },
  };
  return { service, keys };
}

it("two named maps hold apart", async () => {
  const { physics, drop, heights } = await openWorld();
  const maps = [floor(HIGH, "a"), floor(HIGH, "b"), floor(HIGH, "c"), floor(LOW, "d")];
  maps.forEach((chunk, i) => {
    physics.loadTilemapPhysicsChunk(chunk, i * 100, 0);
    drop(i * 100 + 16);
  });
  const held = await heights();
  physics.unloadTilemapPhysicsChunk("a/0:0");
  physics.unloadTilemapPhysicsChunk("c/0:0");

  expect([held, await heights()]).toEqual([
    [-4, -4, -4, 12],
    ["fell", -4, "fell", 12],
  ]);
});

it("two orchestrators both hold", async () => {
  const { physics, drop, heights } = await openWorld();
  [HIGH, HIGH, HIGH, LOW].forEach((tiles, i) => {
    const origin = { x: i * 100, y: 0 };
    createTilemapChunkOrchestrator(physics, { source: map(tiles), origin }).syncVisibleChunks(VIEW);
    drop(i * 100 + 16);
  });

  expect(await heights()).toEqual([-4, -4, -4, 12]);
});

it("two layers keep their groups", async () => {
  const Groups = defineCollisions({ upper: ["top"], top: [], lower: ["bottom"], bottom: [] });
  const { physics, drop, heights } = await openWorld();
  const layer = (tiles: number[], group: typeof Groups.top) =>
    createTilemapChunkOrchestrator(physics, { source: map(tiles), group });
  layer(HIGH, Groups.top).syncVisibleChunks(VIEW);
  layer(LOW, Groups.bottom).syncVisibleChunks(VIEW);
  drop(8, { group: Groups.upper });
  drop(24, { group: Groups.lower });

  expect(await heights()).toEqual([-4, 12]);
});

it("dispose of a twin leaves the other", async () => {
  const { physics, drop, heights } = await openWorld();
  const twin = () => createTilemapChunkOrchestrator(physics, { source: map(HIGH, "lvl") });
  const first = twin();
  const second = twin();
  first.syncVisibleChunks(VIEW);
  second.syncVisibleChunks(VIEW);
  drop(16);
  physics.unloadTilemapPhysicsChunk("0:0");
  physics.unloadTilemapPhysicsChunk("lvl/0:0");
  first.dispose();
  const held = await heights();
  second.dispose();

  expect([held, await heights()]).toEqual([[-4], ["fell"]]);
});

it("a patch stays on its own chunk", async () => {
  const { physics, drop, heights } = await openWorld();
  const at = (x: number) =>
    createTilemapChunkOrchestrator(physics, { source: map(HIGH), origin: { x, y: 0 } });
  const first = at(0);
  first.syncVisibleChunks(VIEW);
  at(100).syncVisibleChunks(VIEW);
  drop(16);
  drop(116);
  await heights();
  first.patchChunk(0, 0, map(LOW));
  const patched = await heights();
  first.dispose();

  expect([patched, await heights()]).toEqual([
    [12, -4],
    ["fell", -4],
  ]);
});

it("a named map loads once", async () => {
  const { physics, drop, heights } = await openWorld();
  const { service, keys } = record(physics);
  const orchestrator = createTilemapChunkOrchestrator(service, { source: map(HIGH, "lvl") });
  orchestrator.syncVisibleChunks(VIEW);
  orchestrator.syncVisibleChunks(VIEW);
  drop(16);

  expect([keys, await heights()]).toEqual([["lvl/0:0@1"], [-4]]);
});

it("engines count keys alike", async () => {
  const keysOfTwo = ({ physics }: { physics: Physics2DAPI }): string[] => {
    const { service, keys } = record(physics);
    for (let i = 0; i < 2; i++) {
      createTilemapChunkOrchestrator(service, { source: map(HIGH) }).syncVisibleChunks(VIEW);
    }
    return keys;
  };
  const first = await openWorld();
  const seen = [keysOfTwo(first), keysOfTwo(await openWorld())];
  await first.handle.dispose();
  seen.push(keysOfTwo(await openWorld()));

  const alike = ["0:0@1", "0:0@2"];
  expect(seen).toEqual([alike, alike, alike]);
});

it("clashing hashes both hold", async () => {
  const { physics, drop, heights } = await openWorld();
  ["2/50:25", "1/3:200", "3/121:115", "4/46:130"].forEach((key, i) => {
    const chunk = { ...floor(HIGH), key };
    expect(() => physics.loadTilemapPhysicsChunk(chunk, i * 100, 0)).not.toThrow();
    drop(i * 100 + 16);
  });

  expect(await heights()).toEqual([-4, -4, -4, -4]);
});

it("an unnamed map keeps its calls", async () => {
  const { physics, drop, heights } = await openWorld();
  const load = (chunk: TilemapPhysicsChunk, x: number) =>
    physics.loadTilemapPhysicsChunk(chunk, x, 0);
  load(floor(HIGH, "lvl"), 100);
  load(floor(HIGH), 0);
  load(floor(HIGH), 200); // Same checksum: kept where it is.
  drop(16);
  drop(116);
  drop(216);
  const kept = await heights();
  load(floor(LOW), 0); // Another checksum: replaced.
  const replaced = await heights();
  physics.unloadTilemapPhysicsChunk("0:0");

  expect([kept, replaced, await heights()]).toEqual([
    [-4, -4, "fell"],
    [12, -4, "fell"],
    ["fell", -4, "fell"],
  ]);
});

it("a hand map named 1 stays apart", async () => {
  const { physics, drop, heights } = await openWorld();
  physics.loadTilemapPhysicsChunk(floor(HIGH, "1"), 0, 0);
  const origin = { x: 100, y: 0 };
  createTilemapChunkOrchestrator(physics, { source: map(HIGH), origin }).syncVisibleChunks(VIEW);
  drop(16);
  drop(116);

  expect(await heights()).toEqual([-4, -4]);
});

/** The bytes the JS heap keeps after 400 more rounds. */
function heapGrowth(round: (n: number) => void): number {
  const used = (from: number, to: number): number => {
    for (let n = from; n < to; n++) round(n);
    if (typeof collect !== "function") throw new Error("gc is not available");
    collect();
    collect();
    return process.memoryUsage().heapUsed;
  };
  const before = used(0, 50);
  return used(50, 450) - before;
}

it("a chunk that leaves keeps no debug shape", async () => {
  const { physics } = await openWorld();
  const colliders = Array.from({ length: 128 }, () => ({ shape: "box" as const, hw: 1, hh: 1 }));
  const chunk = { ...floor(HIGH), colliders };
  const load = (checksum: string) => physics.loadTilemapPhysicsChunk({ ...chunk, checksum }, 0, 0);
  const replaced = heapGrowth((n) => load(String(n % 2)));
  const unloaded = heapGrowth(() => {
    load("a");
    physics.unloadTilemapPhysicsChunk(chunk.key);
  });

  const refused = { ...chunk, colliders: [...colliders, { shape: "box" as const, hw: 1 }] };
  const failed = heapGrowth(() => codeOf(() => physics.loadTilemapPhysicsChunk(refused, 0, 0)));

  // 400 kept chunks of 128 shapes are over 3 MB.
  expect(replaced).toBeLessThan(1_500_000);
  expect(unloaded).toBeLessThan(1_500_000);
  expect(failed).toBeLessThan(1_500_000);
});

const INVALID = "PHYSICS2D:INVALID_COLLIDER";

/** The floor of `tiles`, then a box with no `hh`: refused once the body and the floor are in. */
function broken(tiles: number[]): TilemapPhysicsChunk {
  const chunk = floor(tiles);
  return { ...chunk, colliders: [...chunk.colliders, { shape: "box", hw: 1 }] };
}

function isPhysics2d(engine: object): engine is Physics2DWasmBridge {
  return "physics_step" in engine;
}

/** Which of the first four chunks of a world have a body in the core. */
function chunkBodies(handle: RealEngineHandle): number[] {
  const wasm = handle.bridge.engine();
  if (!isPhysics2d(wasm)) throw new Error("no 2D");
  return [1, 2, 3, 4].filter((n) => wasm.physics_read_position(0x80000000 + n));
}

/** A slot with no entry refuses a collider as a stale entity. */
function colliderOnChunk(physics: Physics2DAPI, n: number): unknown {
  return codeOf(() => physics.addBoxCollider(createEntityId(0x80000000 + n, 0), 1, 1));
}

it("a chunk that fails leaves no body", async () => {
  const { handle, physics, drop, heights } = await openWorld();
  const load = (chunk: TilemapPhysicsChunk) => () => physics.loadTilemapPhysicsChunk(chunk, 0, 0);
  const codes = [1, 2, 3].map(() => codeOf(load(broken(HIGH))));
  drop(16);

  expect(codes).toEqual([INVALID, INVALID, INVALID]);
  expect([chunkBodies(handle), await heights()]).toEqual([[], ["fell"]]);
  expect(colliderOnChunk(physics, 1)).toBe("PHYSICS2D:STALE_ENTITY");
  load(floor(HIGH))(); // Same key and checksum, repaired.
  drop(16);
  expect([chunkBodies(handle), await heights()]).toEqual([[4], ["fell", -4]]);
});

it("a patch that fails leaves nothing", async () => {
  const { handle, physics, drop, heights } = await openWorld();
  physics.loadTilemapPhysicsChunk(floor(HIGH), 0, 0);
  drop(16);
  const held = await heights();
  const code = codeOf(() => physics.patchTilemapPhysicsChunk(broken(LOW), 0, 0));

  expect([held, code]).toEqual([[-4], INVALID]);
  expect([chunkBodies(handle), await heights()]).toEqual([[], ["fell"]]);
  expect(colliderOnChunk(physics, 2)).toBe("PHYSICS2D:STALE_ENTITY");
  physics.loadTilemapPhysicsChunk(floor(LOW), 0, 0);
  drop(16);
  expect([chunkBodies(handle), await heights()]).toEqual([[3], ["fell", 12]]);
});
