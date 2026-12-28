/**
 * A 2D box crosses the seams of tilemap chunks, and bare sides still hold (#1987): real engine,
 * real WASM, real plugin, in the dev and prod projects. `y` goes down.
 */
import { describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor, useTransform } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";

const DT = 1 / 60;
const TILE = 32;
/** 16 tiles: the seams of three chunks are at x = 512 and x = 1024. */
const CHUNK = 16 * TILE;
const HALF = 10;
/** The floor is rows 10 and 11: a box of 20 that rests on it has its middle here. */
const REST = 10 * TILE - HALF;

/** Boxes touch the chunks and never each other. */
const Groups = p2.defineCollisions({ box: ["ground"], ground: [] });

type Solid = (column: number, row: number) => boolean;

const floor: Solid = (_, row) => row === 10 || row === 11;

/** A map of `columns` x 16 tiles: one chunk high. */
function source(solid: Solid, columns: number) {
  const tiles = Array.from({ length: columns * 16 }, (_, i) =>
    Number(solid(i % columns, Math.floor(i / columns))),
  );
  return { tiles, mapWidthTiles: columns, mapHeightTiles: 16, tileSizePx: TILE };
}

interface Start {
  readonly x: number;
  readonly y: number;
  readonly friction?: number;
}

const Marker = defineComponent({
  name: "TilemapSeamMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

const Box = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), (start: Start) => {
  useTransform().setPosition(start.x, start.y);
  p2.useDynamicBody({ fixedRotation: true });
  p2.useBoxCollider({
    w: 2 * HALF,
    h: 2 * HALF,
    friction: start.friction ?? 0.5,
    group: Groups.box,
  });
});

/** A world at its default gravity and scale, with every chunk of the map loaded. */
async function mount(handle: RealEngineHandle, solid: Solid, columns: number) {
  const { engine } = handle;
  await engine.use(p2.Physics2DPlugin({ maxEntities: 128 }));
  await engine.use(Box.plugin);
  const physics = engine.run(() => p2.usePhysics2D());
  const group = { group: Groups.ground };
  const map = p2.buildTilemapPhysicsChunks(source(solid, columns));
  for (const chunk of map.chunks) {
    physics.loadTilemapPhysicsChunk(chunk, chunk.chunkX * CHUNK, 0, group);
  }

  function pose(id: EntityId) {
    const found = physics.getPosition(id);
    if (found === null) throw new Error("expected a physics2d body");
    return found;
  }

  return {
    map,
    pose,
    box: (start: Start) => engine.run(() => useActor(Box).spawn(start)),
    step: (frames: number) => handle.advance(frames, DT),
    /** Before each step, each box gets `speed` along x again and keeps its vertical speed. */
    async push(ids: readonly EntityId[], speed: number, steps: number): Promise<void> {
      for (let step = 0; step < steps; step += 1) {
        for (const id of ids) {
          physics.setLinearVelocity(id, speed, physics.getLinearVelocity(id)?.y ?? 0);
        }
        await handle.advance(1, DT);
      }
    },
    /** Bakes chunk `chunkX` again from `next` and gives it to the service. */
    patch(chunkX: number, next: Solid): void {
      const patched = p2.patchTilemapPhysicsChunk({
        source: source(next, columns),
        chunkX,
        chunkY: 0,
        previous: map,
      });
      const chunk = patched.chunks.find((c) => c.chunkX === chunkX);
      if (chunk === undefined) throw new Error("expected the patched chunk");
      physics.patchTilemapPhysicsChunk(chunk, chunkX * CHUNK, 0, group);
    },
  };
}

type World = Awaited<ReturnType<typeof mount>>;

/** Runs `play` in a world of its own, then releases the engine. */
async function inWorld(solid: Solid, play: (world: World) => Promise<void>, columns = 48) {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 128 });
  try {
    await play(await mount(handle, solid, columns));
  } finally {
    await handle.dispose();
  }
}

describe("integration physics2d tilemap chunk seams", () => {
  it("a sliding box crosses both seams from 60 start places", async () => {
    for (const speed of [150, 300]) {
      for (const friction of [0, 0.5]) {
        await inWorld(floor, async (world) => {
          const ids = Array.from({ length: 60 }, (_, i) =>
            world.box({ x: 300 + i * 1.7, y: REST, friction }),
          );

          // 900 px of push: past the second seam from every start place.
          await world.push(ids, speed, (900 / speed) * 60);

          const past = ids.filter((id) => world.pose(id).x > 2 * CHUNK + HALF);
          expect(past.length, `${speed} px/s, friction ${friction}`).toBe(60);
        });
      }
    }
  });

  it("a wall and a step of one tile stop a box on a seam and away from one", async () => {
    // 512 is the first seam; 704 is in the middle of chunk 1.
    for (const face of [CHUNK, 22 * TILE]) {
      for (const high of [1, 4]) {
        const step: Solid = (column, row) => column >= face / TILE && row >= 10 - high && row < 10;
        await inWorld(
          (column, row) => floor(column, row) || step(column, row),
          async (world) => {
            const id = world.box({ x: face - 150, y: REST });

            await world.push([id], 300, 90);

            const gap = Math.abs(world.pose(id).x - (face - HALF));
            expect(gap, `face ${face}, ${high} tile(s) high`).toBeLessThanOrEqual(1);
          },
        );
      }
    }
  });

  it("a box that falls on a seam rests on it", async () => {
    await inWorld(floor, async (world) => {
      const seams = [CHUNK, 2 * CHUNK];
      const drops = seams.map((x) => ({ x, id: world.box({ x, y: REST - 40 }), off: 0 }));

      await world.step(59);
      for (let step = 60; step <= 120; step += 1) {
        await world.step(1);
        for (const drop of drops) {
          drop.off = Math.max(drop.off, Math.abs(world.pose(drop.id).y - REST));
        }
      }

      for (const { x, off } of drops) expect(off, `seam ${x}`).toBeLessThanOrEqual(0.5);
    });
  });

  it("a patch next to a seam keeps the way open and bares what it digs", async () => {
    // A tile of the lower row, away from the seam at 1024: the surface stays whole.
    await inWorld(floor, async (world) => {
      const id = world.box({ x: 900, y: REST });
      await world.step(5);
      world.patch(1, (column, row) => floor(column, row) && !(column === 20 && row === 11));

      await world.push([id], 150, 60);

      expect(world.pose(id).x).toBeGreaterThan(2 * CHUNK + HALF);
    });
    // The last tile of the top row of chunk 1: the side of chunk 2 is bare down to the row below.
    await inWorld(floor, async (world) => {
      const id = world.box({ x: 900, y: REST });
      await world.step(5);
      world.patch(1, (column, row) => floor(column, row) && !(column === 31 && row === 10));

      await world.push([id], 300, 60);

      expect(Math.abs(world.pose(id).x - (2 * CHUNK - HALF))).toBeLessThanOrEqual(1);
    });
  });

  it("a box falls down a wall of rows of two widths in one chunk", async () => {
    // A flat face at x = 128, and rows of one and two tiles: no two rows merge into one box.
    const face = 4 * TILE;
    const wall: Solid = (column, row) => column >= 4 && column < 5 + (row % 2);
    await inWorld(
      wall,
      async (world) => {
        expect(world.map.chunks[0]?.rects).toHaveLength(16);
        const ids = Array.from({ length: 60 }, (_, i) =>
          world.box({ x: face - HALF - 1, y: 20 + i * 1.7 }),
        );

        await world.push(ids, 10, 600);

        expect(ids.filter((id) => world.pose(id).y > 16 * TILE).length).toBe(60);
      },
      16,
    );
  });
});
