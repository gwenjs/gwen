/**
 * A tilemap chunk is known by its key alone: a loaded key asked again at another place is reported
 * once per world in a dev build, and the call does what it did. Real plugin, real WASM. A box of
 * half-size 4 rests at y = -4 on a `HIGH` floor at the origin, and at y = 12 on a `LOW` one.
 */
import { afterEach, describe, expect, it } from "vitest";

import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import type { EntityId, GwenLogEntry } from "@gwenjs/schema";
import "../../src/augment";
import { createTilemapChunkOrchestrator } from "../../src/helpers/orchestration";
import { buildTilemapPhysicsChunks } from "../../src/helpers/tilemap";
import { Physics2DPlugin } from "../../src/plugin/index";
import type {
  BuildTilemapPhysicsChunksInput,
  Physics2DConfig,
  TilemapPhysicsChunk,
} from "../../src/types/index";
import { codeOf } from "../support/joint";

const CODE = "PHYSICS2D:TILEMAP_KEY_SHARED";
const HIGH = [1, 1, 0, 0];
const LOW = [0, 0, 1, 1];

const opened: RealEngineHandle[] = [];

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

/** A real physics2d world whose logger entries are captured. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}) {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 32,
    physicsHz: 60,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  const plugin = Physics2DPlugin({ maxEntities: 32, gravity: { x: 0, y: 500 }, ...config });
  let started = false;
  try {
    await handle.engine.use(plugin);
    opened.push(handle);
    started = true;
  } finally {
    if (!started) await handle.dispose();
  }
  const physics = handle.engine.inject("physics2d");
  const boxes: EntityId[] = [];
  return {
    handle,
    plugin,
    physics,
    /** The warn lines of the shared key, in order. */
    lines: (): string[] =>
      entries
        .filter((entry) => entry.level === "warn" && entry.message.startsWith(`[${CODE}]`))
        .map((entry) => entry.message),
    drop(x: number): void {
      const box = handle.engine.createEntity();
      physics.addRigidBody(box, "dynamic", x, -20);
      physics.addBoxCollider(box, 4, 4);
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

type World = Awaited<ReturnType<typeof openWorld>>;

/** One chunk key asked at two places. */
function share({ physics }: Pick<World, "physics">, name?: string): void {
  physics.loadTilemapPhysicsChunk(floor(HIGH, name), 0, 0);
  physics.loadTilemapPhysicsChunk(floor(HIGH, name), 200, 0);
}

describe("physics2d shared tilemap key through the real WASM", () => {
  it.runIf(__GWEN_DEV__)("equal tiles elsewhere warn and the first stays", async () => {
    const world = await openWorld();
    share(world);
    world.drop(16);
    world.drop(216);

    const lines = world.lines();
    expect(lines).toHaveLength(1);
    for (const part of [
      '"0:0"',
      "(0, 0)",
      "(200, 0)",
      "the first chunk stays and the new one is not loaded",
      "`name` in buildTilemapPhysicsChunks",
      "suspectWarnings: false",
    ]) {
      expect(lines[0]).toContain(part);
    }
    expect(await world.heights()).toEqual([-4, "fell"]);
  });

  it.runIf(__GWEN_DEV__)("other tiles elsewhere warn and the new one wins", async () => {
    const world = await openWorld();
    world.physics.loadTilemapPhysicsChunk(floor(HIGH), 0, 0);
    world.physics.loadTilemapPhysicsChunk(floor(LOW), 0, 40);
    world.drop(16);

    const lines = world.lines();
    expect(lines).toHaveLength(1);
    for (const part of [
      '"0:0"',
      "(0, 0)",
      "(0, 40)",
      "the new one replaced the first",
      "`name` in buildTilemapPhysicsChunks",
    ]) {
      expect(lines[0]).toContain(part);
    }
    expect(await world.heights()).toEqual([52]);
  });

  it.runIf(__GWEN_DEV__)("one warning for each world", async () => {
    const first = await openWorld();
    share(first);
    share(first, "b"); // Another shared key, same world.
    expect(first.lines()).toHaveLength(1);

    const second = await openWorld();
    share(second);
    expect([first.lines().length, second.lines().length]).toEqual([1, 1]);

    await first.handle.engine.unuse(first.plugin.name);
    await first.handle.engine.use(first.plugin);
    share({ physics: first.handle.engine.inject("physics2d") });
    expect(first.lines()).toHaveLength(2);
  });

  it.runIf(__GWEN_DEV__)("a replacement that throws says nothing", async () => {
    const world = await openWorld();
    const low = floor(LOW);
    // A box with no `hh`: refused once the body and the floor are in.
    const broken: TilemapPhysicsChunk = {
      ...low,
      colliders: [...low.colliders, { shape: "box", hw: 1 }],
    };
    world.physics.loadTilemapPhysicsChunk(floor(HIGH), 0, 0);
    const code = codeOf(() => world.physics.loadTilemapPhysicsChunk(broken, 200, 0));
    expect([code, world.lines()]).toEqual(["PHYSICS2D:INVALID_COLLIDER", []]);

    share(world);
    expect(world.lines()).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("the same place is silent", async () => {
    const world = await openWorld();
    for (const tiles of [HIGH, HIGH, LOW]) {
      world.physics.loadTilemapPhysicsChunk(floor(tiles), 0, 0);
    }
    expect(world.lines()).toEqual([]);

    world.physics.loadTilemapPhysicsChunk(floor(LOW), 200, 0);
    expect(world.lines()).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("a patch elsewhere is silent", async () => {
    const world = await openWorld();
    world.physics.loadTilemapPhysicsChunk(floor(HIGH), 0, 0);
    world.physics.patchTilemapPhysicsChunk(floor(LOW), 200, 0);
    expect(world.lines()).toEqual([]);

    world.physics.loadTilemapPhysicsChunk(floor(LOW), 0, 0);
    expect(world.lines()).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("unload then load elsewhere is silent", async () => {
    const world = await openWorld();
    world.physics.loadTilemapPhysicsChunk(floor(HIGH), 0, 0);
    world.physics.unloadTilemapPhysicsChunk("0:0");
    world.physics.loadTilemapPhysicsChunk(floor(HIGH), 200, 0);
    expect(world.lines()).toEqual([]);

    world.physics.loadTilemapPhysicsChunk(floor(HIGH), 0, 0);
    expect(world.lines()).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("two named maps are silent", async () => {
    const world = await openWorld();
    world.physics.loadTilemapPhysicsChunk(floor(HIGH, "a"), 0, 0);
    world.physics.loadTilemapPhysicsChunk(floor(HIGH, "b"), 200, 0);
    expect(world.lines()).toEqual([]);

    world.physics.loadTilemapPhysicsChunk(floor(HIGH, "a"), 200, 0);
    expect(world.lines()).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("two orchestrators are silent", async () => {
    const world = await openWorld();
    for (const x of [0, 100]) {
      const origin = { x, y: 0 };
      createTilemapChunkOrchestrator(world.physics, {
        source: map(HIGH),
        origin,
      }).syncVisibleChunks([{ chunkX: 0, chunkY: 0 }]);
    }
    expect(world.lines()).toEqual([]);

    share(world);
    expect(world.lines()).toHaveLength(1);
  });

  it.runIf(__GWEN_DEV__)("suspectWarnings false is silent", async () => {
    const quiet = await openWorld({ suspectWarnings: false });
    const loud = await openWorld();
    share(quiet);
    share(loud);

    expect([quiet.lines().length, loud.lines().length]).toEqual([0, 1]);
  });
});
