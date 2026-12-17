/**
 * Physics3D dispatches contact events only for a step that ran.
 * A contact made in the last step before a hold is delivered once, never again while held.
 * The 3D event view consumes its buffer when it is read
 * (packages/physics3d/src/plugin/index.ts:391-405), so a held frame has nothing to replay.
 */
import { describe, expect, it } from "vitest";
import { createRealEngine } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const LANDING_FRAMES = 240;
const HELD_FRAMES = 10;

describe("physics3d contact events on a held frame", () => {
  it("a contact made before a hold is delivered once while held, fixed 60 Hz", async () => {
    const handle = await createRealEngine({
      variant: "physics3d",
      maxEntities: 32,
      physicsHz: 60,
    });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -20, z: 0 } }));
      const physics = engine.inject("physics3d");
      let started = 0;
      let calls = 0;
      engine.hooks.hook("physics:collision", (contacts) => {
        calls += 1;
        for (const contact of contacts) {
          if (contact.started) started += 1;
        }
      });
      const floor = engine.createEntity();
      physics.createBody(floor, { kind: "fixed", initialPosition: { x: 0, y: 0, z: 0 } });
      physics.addCollider(floor, { shape: { type: "box", halfX: 20, halfY: 0.5, halfZ: 20 } });
      const box = engine.createEntity();
      physics.createBody(box, { kind: "dynamic", initialPosition: { x: 0, y: 3, z: 0 } });
      physics.addCollider(box, { shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } });

      for (let frame = 0; frame < LANDING_FRAMES && started === 0; frame += 1) {
        await advance(1, DT);
      }
      const release = engine.time.holdSimulation("game");
      expect(started).toBe(1);
      expect(calls).toBe(1);
      const before = physics.getBodyState(box);
      if (before === undefined) throw new Error("expected a body state before the hold");

      await advance(HELD_FRAMES, DT);
      release();

      const after = physics.getBodyState(box);
      if (after === undefined) throw new Error("expected a body state after the hold");
      expect(started).toBe(1);
      expect(calls).toBe(1);
      expect(after.position.y - before.position.y).toBe(0);
    } finally {
      await handle.dispose();
    }
  });
});
