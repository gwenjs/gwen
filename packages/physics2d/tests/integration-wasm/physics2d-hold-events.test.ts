/**
 * Physics dispatches contact events only for a step that ran.
 * A frame with no step (timeScale 0, a hold) delivers nothing and loses nothing.
 */
import { describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { CollisionContact, Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const DT = 1 / 60;
const LANDING_FRAMES = 240;

interface Scene {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  readonly ball: EntityId;
  readonly counts: { started: number; batches: number };
}

function startedIn(contacts: readonly CollisionContact[]): number {
  let started = 0;
  for (const contact of contacts) {
    if (contact.started) started += 1;
  }
  return started;
}

/**
 * A ball above a wide static floor, on a real 2D engine, with both event hooks counted.
 * The engine is released when `run` ends, whatever the outcome.
 */
async function withScene(
  physicsHz: number | undefined,
  run: (scene: Scene) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 32,
    ...(physicsHz === undefined ? {} : { physicsHz }),
  });
  try {
    const { engine } = handle;
    await engine.use(
      Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: 20 }, eventMode: "hybrid" }),
    );
    const physics = engine.inject("physics2d");
    const counts = { started: 0, batches: 0 };
    engine.hooks.hook("physics:collision", (contacts) => {
      counts.started += startedIn(contacts);
    });
    engine.hooks.hook("physics:collision:batch", () => {
      counts.batches += 1;
    });
    const floor = engine.createEntity();
    physics.addRigidBody(floor, "fixed", 0, 3);
    physics.addBoxCollider(floor, 40, 0.5);
    const ball = engine.createEntity();
    physics.addRigidBody(ball, "dynamic", 0, 0);
    physics.addBoxCollider(ball, 0.5, 0.5);
    await run({ handle, physics, ball, counts });
  } finally {
    await handle.dispose();
  }
}

/** Steps one frame at a time until the ball has landed: one contact started. */
async function land(scene: Scene): Promise<void> {
  for (let frame = 0; frame < LANDING_FRAMES && scene.counts.started === 0; frame += 1) {
    await scene.handle.advance(1, DT);
  }
}

function yOf(scene: Scene, entity: EntityId): number {
  const pose = scene.physics.getPosition(entity);
  if (pose === null) throw new Error("expected a body position");
  return pose.y;
}

describe("physics2d contact events on a frame with no step", () => {
  it("a contact made before a freeze is delivered once at timeScale 0 and after resume", async () => {
    await withScene(undefined, async (scene) => {
      await land(scene);
      expect(scene.counts.started).toBe(1);
      expect(scene.counts.batches).toBe(1);
      scene.handle.engine.timeScale = 0;
      await scene.handle.advance(10, DT);
      expect(scene.counts.started).toBe(1);
      expect(scene.counts.batches).toBe(1);
      scene.handle.engine.timeScale = 1;
      await scene.handle.advance(5, DT);
      expect(scene.counts.started).toBe(1);
    });
  });

  it("a contact made before a hold is delivered once while held, variable and fixed 60 Hz", async () => {
    for (const physicsHz of [undefined, 60]) {
      await withScene(physicsHz, async (scene) => {
        await land(scene);
        expect(scene.counts.started).toBe(1);
        expect(scene.counts.batches).toBe(1);
        const before = yOf(scene, scene.ball);
        const release = scene.handle.engine.time.holdSimulation("game");
        await scene.handle.advance(10, DT);
        release();
        expect(scene.counts.started).toBe(1);
        expect(scene.counts.batches).toBe(1);
        expect(yOf(scene, scene.ball) - before).toBe(0);
      });
    }
  });

  it("a contact made by the first step after a hold is delivered, none lost", async () => {
    await withScene(undefined, async (scene) => {
      await land(scene);
      expect(scene.counts.started).toBe(1);
      const release = scene.handle.engine.time.holdSimulation("game");
      const second = scene.handle.engine.createEntity();
      scene.physics.addRigidBody(second, "dynamic", 10, 2.5);
      scene.physics.addBoxCollider(second, 0.5, 0.5);
      await scene.handle.advance(10, DT);
      expect(scene.counts.started).toBe(1);
      expect(scene.counts.batches).toBe(1);
      release();
      await scene.handle.advance(5, DT);
      expect(scene.counts.started).toBe(2);
      expect(scene.counts.batches).toBe(2);
    });
  });
});
