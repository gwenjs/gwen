/**
 * Holds at `physicsHz: 0`: a first `track` made under a hold reads the entity's own pose at the
 * next picture, and a history that exists is not committed. Real WASM.
 */
import { describe, expect, it } from "vitest";
import type {
  EntityId,
  TransformReader2D,
  TransformReader3D,
  TransformRef2D,
  TransformRef3D,
} from "@gwenjs/schema";

import { defineActor, definePrefab, useTransform, useTransform3D } from "../../src/actor/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";

const STEP = 1 / 60;

const Flat = defineActor("hold-first-pose-2d", definePrefab([]), () => ({ at: useTransform() }));
const Solid = defineActor("hold-first-pose-3d", definePrefab([]), () => ({ at: useTransform3D() }));

/** Boots a variable-step engine with both actors, runs `body`, disposes the engine. */
async function withEngine(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "light", maxEntities: 32, physicsHz: 0 });
  try {
    await handle.engine.use(Flat._plugin);
    await handle.engine.use(Solid._plugin);
    await handle.advance(1, STEP);
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

function spawnFlat(x: number, y: number): EntityId {
  const id = Flat._plugin.spawn();
  Flat._instances.get(id)?.api?.at.setPosition(x, y);
  return id;
}

function spawnSolid(x: number, y: number, z: number): EntityId {
  const id = Solid._plugin.spawn();
  Solid._instances.get(id)?.api?.at.setPosition(x, y, z);
  return id;
}

/** What `read` answers, as text. `none` when it is false. */
function read2D(reader: TransformReader2D, ref: TransformRef2D): string {
  const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  return reader.read(ref, out) ? `${out.x},${out.y}` : "none";
}

function read3D(reader: TransformReader3D, ref: TransformRef3D): string {
  const out = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, scaleX: 1, scaleY: 1, scaleZ: 1 };
  return reader.read(ref, out) ? `${out.x},${out.y},${out.z}` : "none";
}

describe("first pose under a hold", () => {
  it("a first 2D track under a hold reads its own pose", async () => {
    await withEngine(async (handle) => {
      handle.engine.time.holdSimulation("menu");
      await handle.advance(1, STEP);
      const id = spawnFlat(3, 4);
      const reader = handle.engine.inject("transform:2d");
      const ref = reader.track(id);
      const pictures: string[] = [];
      handle.engine.hooks.hook("engine:render", () => {
        pictures.push(read2D(reader, ref));
      });
      await handle.advance(1, STEP);
      expect(pictures).toEqual(["3,4"]);
    });
  });

  it("a first 3D track under a hold reads its own pose", async () => {
    await withEngine(async (handle) => {
      handle.engine.time.holdSimulation("menu");
      await handle.advance(1, STEP);
      const id = spawnSolid(5, 6, 7);
      const reader = handle.engine.inject("transform:3d");
      const ref = reader.track(id);
      const pictures: string[] = [];
      handle.engine.hooks.hook("engine:render", () => {
        pictures.push(read3D(reader, ref));
      });
      await handle.advance(1, STEP);
      expect(pictures).toEqual(["5,6,7"]);
    });
  });

  it("a hold leaves an existing history uncommitted", async () => {
    await withEngine(async (handle) => {
      const flat = spawnFlat(1, 0);
      const reader = handle.engine.inject("transform:2d");
      const ref = reader.track(flat);
      await handle.advance(2, STEP);
      const solid = spawnSolid(5, 6, 7);
      const release = handle.engine.time.holdSimulation("menu");
      Flat._instances.get(flat)?.api?.at.setPosition(9, 0);
      const reader3D = handle.engine.inject("transform:3d");
      const ref3D = reader3D.track(solid);
      const pictures: string[] = [];
      handle.engine.hooks.hook("engine:render", () => {
        pictures.push(`${read2D(reader, ref)} ${read3D(reader3D, ref3D)}`);
      });
      await handle.advance(1, STEP);
      // The 3D history exists now: the hold must not commit a move there either.
      Solid._instances.get(solid)?.api?.at.setPosition(8, 8, 8);
      await handle.advance(1, STEP);
      Solid._instances.get(solid)?.api?.at.setPosition(5, 6, 7);
      release();
      await handle.advance(1, STEP);
      expect(pictures).toEqual(["1,0 5,6,7", "1,0 5,6,7", "9,0 5,6,7"]);
    });
  });
});
