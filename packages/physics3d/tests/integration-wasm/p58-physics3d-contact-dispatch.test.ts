/**
 * One 3D frame records the sensor hook, the collision hook and onContact: the base plugin runs
 * them in that order.
 */
import { describe, expect, it } from "vitest";
import { createRealEngine } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { onContact } from "@gwenjs/physics-core";
import { defineActor, definePrefab } from "#gwen/actor";
import type { Physics3DAPI } from "../../src/types/api";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const SENSOR_ID = 7;
/** u32::MAX, so the plugin skips that side (packages/physics3d/src/plugin/constants.ts:13). */
const ABSENT_COLLIDER_ID = 0xffffffff;
const DT = 1 / 60;
const FRAMES = 8;

type Order = string[];

describe("physics3d contact dispatch order", () => {
  it("runs sensor transitions before physics:collision and onContact", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      const physics = engine.inject("physics3d");
      const order: Order = [];
      engine.hooks.hook("physics:sensor:changed", () => {
        order.push("sensor-changed");
      });
      engine.hooks.hook("physics:collision", () => {
        order.push("collision");
      });
      const Listener = defineActor(definePrefab([]), () => {
        onContact(() => void order.push("contact"));
      });
      await engine.use(Listener._plugin);
      const sensor = engine.createEntity();
      const solid = engine.createEntity();
      physics.createBody(sensor, { kind: "fixed", initialPosition: { x: 0, y: 0, z: 0 } });
      const sensorAdded = physics.addCollider(sensor, {
        colliderId: SENSOR_ID,
        isSensor: true,
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
      });
      physics.createBody(solid, {
        kind: "dynamic",
        gravityScale: 0,
        initialPosition: { x: 0, y: 0, z: 0 },
      });
      const solidAdded = physics.addCollider(solid, {
        colliderId: ABSENT_COLLIDER_ID,
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
      });
      // `onContact` hears no sensor pair: two solid bodies, away from the sensor, make one.
      const shape = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
      const listener = engine.run(() => Listener._plugin.spawn());
      for (const [id, kind] of [
        [listener, "fixed"],
        [engine.createEntity(), "dynamic"],
      ] as const) {
        physics.createBody(id, { kind, gravityScale: 0, initialPosition: { x: 10, y: 0, z: 0 } });
        expect(physics.addCollider(id, { colliderId: ABSENT_COLLIDER_ID, shape })).toBe(true);
      }
      expect(sensorAdded).toBe(true);
      expect(solidAdded).toBe(true);
      for (let frame = 0; frame < FRAMES; frame += 1) {
        order.length = 0;
        await advance(1, DT);
        if (order.includes("sensor-changed") && order.includes("collision")) break;
      }
      expect(order).toEqual(["sensor-changed", "collision", "contact"]);
    } finally {
      await handle.dispose();
    }
  });
});
