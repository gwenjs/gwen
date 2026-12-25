/**
 * The collision events view is read again at each use. A game that only read a collision gets no
 * `CORE:MEMORY_VIEW_DETACHED` when the core memory grows. Real WASM, real growth.
 * Dev only: production has no such warning.
 */
import { describe, expect, it } from "vitest";

import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { CoreErrorCodes, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { CollisionContact } from "../../src/types/index";

const STEP = 1 / 60;
const LANDING_FRAMES = 240;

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

/** Steps one frame at a time until `count` contacts have started. */
async function landUntil(
  handle: RealEngineHandle,
  started: readonly CollisionContact[],
  count: number,
): Promise<void> {
  for (let frame = 0; frame < LANDING_FRAMES && started.length < count; frame += 1) {
    await handle.advance(1, STEP);
  }
}

function pairOf(contact: CollisionContact | undefined): EntityId[] {
  if (contact === undefined) return [];
  return [contact.entityA, contact.entityB].sort((a, b) => (a < b ? -1 : 1));
}

describe("physics2d collision events across a linear memory growth (real wasm)", () => {
  it.runIf(__GWEN_DEV__)("a growth after a collision is silent", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine } = handle;
      const detached: unknown[] = [];
      engine.errors.on((event) => {
        if (event.code === CoreErrorCodes.MEMORY_VIEW_DETACHED) {
          detached.push(event.context?.["view"]);
        }
      });
      await engine.use(
        Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: 20 }, eventMode: "hybrid" }),
      );
      const physics = engine.inject("physics2d");
      const started: CollisionContact[] = [];
      engine.hooks.hook("physics:collision", (contacts) => {
        for (const contact of contacts) {
          if (contact.started) started.push({ ...contact });
        }
      });
      const floor = engine.createEntity();
      physics.addRigidBody(floor, "fixed", 0, 3);
      physics.addBoxCollider(floor, 40, 0.5);
      const first = engine.createEntity();
      physics.addRigidBody(first, "dynamic", 0, 0);
      physics.addBoxCollider(first, 0.5, 0.5);
      await landUntil(handle, started, 1);
      expect(pairOf(started[0])).toEqual(pairOf({ entityA: floor, entityB: first, started: true }));

      await growAndAdvance(handle);
      const second = engine.createEntity();
      physics.addRigidBody(second, "dynamic", 10, 0);
      physics.addBoxCollider(second, 0.5, 0.5);
      await landUntil(handle, started, 2);

      expect(started).toHaveLength(2);
      expect(pairOf(started[1])).toEqual(
        pairOf({ entityA: floor, entityB: second, started: true }),
      );
      expect(detached).toEqual([]);
    } finally {
      await handle.dispose();
    }
  });
});
