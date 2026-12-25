/** The 2D grounded helper reads the foot box of an actor. Real WASM, gravity -10. */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types } from "@gwenjs/schema";
import * as entry from "../../src/index";
import { disposeWorlds, openEngine } from "../support/build-world";

const Marker = defineComponent({ name: "GroundedMarker", schema: { v: Types.u32 } });

afterEach(disposeWorlds);

describe("the 2D grounded helper", () => {
  it("a foot box grounds the body, with no built-in id", async () => {
    const { handle } = await openEngine(64);
    const { engine } = handle;
    const gravity = { x: 0, y: -10 };
    await engine.use(entry.Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
    const physics = engine.inject("physics2d");
    const floor = engine.createEntity();
    physics.addRigidBody(floor, "fixed", 0, -0.5);
    physics.addBoxCollider(floor, 10, 0.5);

    let footId: number | undefined;
    const Player = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      entry.useDynamicBody({ fixedRotation: true });
      entry.useBoxCollider({ w: 1, h: 1 });
      const foot = entry.useBoxCollider({ w: 0.8, h: 0.2, offsetY: -0.5, sensor: true });
      footId = foot.colliderId;
      return {};
    });
    await engine.use(Player._plugin);
    const id = engine.run(() => useActor(Player).spawn({ at: [0, 3] }));
    if (footId === undefined) throw new Error("no foot sensor");
    const grounded = entry.createPlatformerGroundedSystem({ physics, sensorId: footId });
    const advance = (frames: number) => handle.advance(frames, 1 / 60);

    await advance(2);
    const inTheAir = grounded.isGrounded(id);
    await advance(120);
    const atRest = grounded.isGrounded(id);
    physics.setLinearVelocity(id, 0, 8);
    await advance(20);
    const afterLeaving = grounded.isGrounded(id);

    expect([inTheAir, atRest, afterLeaving]).toEqual([false, true, false]);
    expect(Object.keys(entry)).not.toContain("SENSOR_ID_FOOT");
  });
});
