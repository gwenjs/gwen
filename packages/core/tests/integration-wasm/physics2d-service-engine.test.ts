/**
 * A physics2d service call acts on the engine that made the service, whichever engine is current
 * when it runs, and a method taken off the service keeps working. Every case runs on the real
 * `gwen-core` WASM.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useEngine } from "../../src/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { buildTilemapPhysicsChunks } from "../../../physics2d/src/helpers/tilemap";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI } from "../../../physics2d/src/types";

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const handle of handles) {
    try {
      handle.engine.deactivate();
      await handle.dispose();
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

async function openWorld(
  gravity: { x: number; y: number } = { x: 0, y: 0 },
): Promise<{ handle: RealEngineHandle; physics: Physics2DAPI }> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let started = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity }));
    opened.push(handle);
    started = true;
    return { handle, physics: handle.engine.inject("physics2d") };
  } finally {
    if (!started) await handle.dispose();
  }
}

describe("physics2d service and the current engine (real wasm)", () => {
  it("answers from its own engine while another engine is current, then while none is", async () => {
    const a = await openWorld();
    const b = await openWorld();
    // Same slot in both engines: only the engine of the service tells the two bodies apart.
    const idA = a.handle.engine.createEntity();
    const idB = b.handle.engine.createEntity();
    expect(idB).toBe(idA);
    a.physics.addRigidBody(idA, "dynamic", 1, 2);

    b.handle.engine.activate();
    expect(a.physics.hasBody(idA)).toBe(true);
    expect(b.physics.hasBody(idB)).toBe(false);
    expect(a.physics.getBodyKind(idA)).toBe("dynamic");
    a.physics.setLinearVelocity(idA, 3, 4);
    expect(a.physics.getLinearVelocity(idA)).toEqual({ x: 3, y: 4 });
    expect(a.physics.getPosition(idA)).toMatchObject({ x: 1, y: 2 });
    b.handle.engine.deactivate();

    expect(a.physics.hasBody(idA)).toBe(true);
    expect(a.physics.getPosition(idA)).toMatchObject({ x: 1, y: 2 });
  });

  it("leaves the current engine as it was after a call", async () => {
    const a = await openWorld();
    const b = await openWorld();
    const id = a.handle.engine.createEntity();
    a.physics.addRigidBody(id, "dynamic", 0, 0);
    b.handle.engine.run(() => {
      a.physics.setLinearVelocity(id, 1, 1);
      expect(useEngine()).toBe(b.handle.engine);
    });
  });

  it("works when a method is taken off the service", async () => {
    // Default gravity (+9.81 * 50). The same floor then holds a box at y -8.
    const { handle, physics } = await openWorld({ x: 0, y: 9.81 * 50 });
    const {
      addRigidBody,
      addBoxCollider,
      getPosition,
      loadTilemapPhysicsChunk,
      patchTilemapPhysicsChunk,
      hasBody,
    } = physics;
    const id = handle.engine.createEntity();
    addRigidBody(id, "dynamic", 7, 8);
    expect(getPosition(id)).toMatchObject({ x: 7, y: 8 });
    expect(hasBody(id)).toBe(true);
    expect(() =>
      loadTilemapPhysicsChunk(
        {
          key: "0,0",
          checksum: "engine-test",
          chunkX: 0,
          chunkY: 0,
          rects: [],
          colliders: [{ shape: "box", hw: 1, hh: 1 }],
        },
        0,
        0,
      ),
    ).not.toThrow();

    const map = buildTilemapPhysicsChunks({
      tiles: [1, 1, 1, 1, 0, 0, 0, 0],
      mapWidthTiles: 4,
      mapHeightTiles: 2,
      chunkSizeTiles: 4,
      tileSizePx: 16,
    });
    const floor = map.chunks[0];
    if (floor === undefined) throw new Error("expected one chunk");
    loadTilemapPhysicsChunk(floor, 0, 0);
    const probe = handle.engine.createEntity();
    addRigidBody(probe, "dynamic", 32, -200);
    addBoxCollider(probe, 8, 8);
    await handle.advance(180, 1 / 60);
    expect(getPosition(probe)?.y).toBeCloseTo(-8, 0);

    patchTilemapPhysicsChunk(
      {
        key: floor.key,
        checksum: "cleared",
        chunkX: floor.chunkX,
        chunkY: floor.chunkY,
        rects: [],
        colliders: [],
      },
      0,
      0,
    );
    const dropped = handle.engine.createEntity();
    addRigidBody(dropped, "dynamic", 8, -200);
    addBoxCollider(dropped, 8, 8);
    await handle.advance(180, 1 / 60);
    expect(getPosition(dropped)?.y).toBeGreaterThan(0);
  });
});
