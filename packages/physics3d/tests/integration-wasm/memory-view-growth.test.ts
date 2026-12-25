/**
 * The three physics3d views are read again at each use. A game that used one of them gets no
 * `CORE:MEMORY_VIEW_DETACHED` when the core memory grows. Real WASM, real growth.
 * Dev only: production has no such warning.
 */
import { describe, expect, it } from "vitest";

import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { CoreErrorCodes, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const STEP = 1 / 60;
const LANDING_FRAMES = 240;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const BALL = { type: "sphere", radius: 1 } as const;

const at = (x: number, y: number) => ({ x, y, z: 0 });
const box = (halfX: number, halfY: number) =>
  ({ type: "box", halfX, halfY, halfZ: halfX }) as const;

/** Boots a real physics3d engine, runs `body` with the detached views, disposes in `finally`. */
async function withWorld(
  gravityY: number,
  body: (world: {
    handle: RealEngineHandle;
    physics: Physics3DAPI;
    place: (
      kind: "fixed" | "dynamic" | "kinematic",
      x: number,
      y: number,
      half?: number,
    ) => EntityId;
    detached: unknown[];
  }) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32, physicsHz: 60 });
  try {
    const { engine } = handle;
    const detached: unknown[] = [];
    engine.errors.on((event) => {
      if (event.code === CoreErrorCodes.MEMORY_VIEW_DETACHED) {
        detached.push(event.context?.["view"]);
      }
    });
    await engine.use(Physics3DPlugin({ gravity: at(0, gravityY), maxEntities: 32 }));
    const physics = engine.inject("physics3d");
    const place = (
      kind: "fixed" | "dynamic" | "kinematic",
      x: number,
      y: number,
      half = 0.5,
    ): EntityId => {
      const id = engine.createEntity();
      const colliders = [{ shape: box(half, 0.5) }];
      physics.createBody(id, { kind, initialPosition: at(x, y), colliders });
      return id;
    };
    await body({ handle, physics, place, detached });
  } finally {
    await handle.dispose();
  }
}

/** Grows the core memory by Rust allocations, then runs one frame so the loop sees it. */
async function growAndAdvance(handle: RealEngineHandle): Promise<void> {
  const memory = handle.bridge.getLinearMemory();
  if (memory === null) throw new Error("wasm memory unavailable");
  const bytes = memory.buffer.byteLength;
  const epoch = handle.engine.memory.epoch;
  for (let i = 0; i < 64 && memory.buffer.byteLength === bytes; i += 1) {
    handle.bridge.allocSharedBuffer(1024 * 1024);
  }
  await handle.advance(1, STEP);
  expect(memory.buffer.byteLength).toBeGreaterThan(bytes);
  expect(handle.engine.memory.epoch).toBeGreaterThan(epoch);
}

const sorted = (ids: EntityId[]): EntityId[] => ids.sort((a, b) => (a < b ? -1 : 1));

describe("physics3d views across a linear memory growth (real wasm)", () => {
  it.runIf(__GWEN_DEV__)("a growth after a 3D collision is silent", async () => {
    await withWorld(-20, async ({ handle, place, detached }) => {
      const started: EntityId[][] = [];
      handle.engine.hooks.hook("physics:collision", (contacts) => {
        for (const contact of contacts) {
          if (contact.started) started.push(sorted([contact.entityA, contact.entityB]));
        }
      });
      const landUntil = async (count: number): Promise<void> => {
        for (let frame = 0; frame < LANDING_FRAMES && started.length < count; frame += 1) {
          await handle.advance(1, STEP);
        }
      };
      const floor = place("fixed", 0, 0, 40);
      const first = place("dynamic", 0, 2);
      await landUntil(1);
      expect(started).toEqual([sorted([floor, first])]);

      await growAndAdvance(handle);
      const second = place("dynamic", 10, 2);
      await landUntil(2);

      expect(started).toEqual([sorted([floor, first]), sorted([floor, second])]);
      expect(detached).toEqual([]);
    });
  });

  it.runIf(__GWEN_DEV__)("a growth after a character move is silent", async () => {
    await withWorld(0, async ({ handle, physics, place, detached }) => {
      const floor = place("fixed", 0, 0, 10);
      // A small start gap: flush on the floor, `isGrounded` alternates from one move to the next.
      const walker = place("kinematic", 0, 1.03);
      const controller = physics.addCharacterController(walker);
      await handle.advance(1, STEP);
      controller.move(at(0, -1), STEP);
      await handle.advance(1, STEP);
      expect([controller.isGrounded, controller.groundEntity]).toEqual([true, floor]);

      await growAndAdvance(handle);
      controller.move(at(0, -1), STEP);

      expect([controller.isGrounded, controller.groundEntity]).toEqual([true, floor]);
      expect(detached).toEqual([]);
    });
  });

  it.runIf(__GWEN_DEV__)("a growth after an overlap is silent", async () => {
    await withWorld(0, async ({ handle, physics, place, detached }) => {
      const near = place("fixed", 0, 0);
      const far = place("fixed", 10, 0);
      await handle.advance(1, STEP);
      expect(physics.overlapShape(at(0, 0), IDENTITY, BALL)).toEqual([near]);

      await growAndAdvance(handle);

      expect(physics.overlapShape(at(10, 0), IDENTITY, BALL)).toEqual([far]);
      expect(physics.overlapShape(at(0, 0), IDENTITY, BALL)).toEqual([near]);
      expect(detached).toEqual([]);
    });
  });
});
