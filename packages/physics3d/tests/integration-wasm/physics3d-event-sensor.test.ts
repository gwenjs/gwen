/** A 3D collision event says when its pair is a sensor pair. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import type { InternalCollisionEvent } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import "../../src/augment";
import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** `[started, sensor]`, or `[started]` when the event's `sensor` is `undefined`. */
const read = (event: InternalCollisionEvent) =>
  event.sensor !== undefined ? [event.started, event.sensor] : [event.started];

/** A body with one collider: a box, or a ball for a dynamic body. */
function add(world: World, kind: "fixed" | "dynamic", x: number, y: number, isSensor = false) {
  const id = world.engine.createEntity();
  const shape =
    kind === "fixed"
      ? { type: "box" as const, halfX: 1, halfY: 0.5, halfZ: 1 }
      : { type: "sphere" as const, radius: 0.5 };
  world.engine.inject("physics3d").createBody(id, {
    kind,
    initialPosition: { x, y, z: 0 },
    colliders: [{ shape, isSensor }],
  });
  return id;
}

describe("the sensor field of a 3D collision event", () => {
  it("only a sensor pair reads sensor in 3D", async () => {
    const world = await openWorld();
    add(world, "fixed", 0, 0, true);
    add(world, "fixed", 20, -0.5);
    const through = entityIndex(add(world, "dynamic", 0, 3));
    const lander = add(world, "dynamic", 20, 1);
    const events = world.step(90);
    world.engine.inject("physics3d").setLinearVelocity(lander, { x: 0, y: 8, z: 0 });
    events.push(...world.step(15));
    const of = (slot: number) =>
      events.filter((event) => event.slotA === slot || event.slotB === slot).map(read);
    expect(of(through)).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(of(entityIndex(lander))).toEqual([[true], [false]]);
  });

  it("a removed sensor ends with sensor in 3D", async () => {
    const sides = new Set<string>();
    for (const sensorFirst of [true, false]) {
      const world = await openWorld(0);
      let zone: EntityId;
      if (sensorFirst) {
        zone = add(world, "fixed", 0, 0, true);
        add(world, "dynamic", 0, 0);
      } else {
        add(world, "dynamic", 0, 0);
        zone = add(world, "fixed", 0, 0, true);
      }
      world.step(2);
      world.engine.inject("physics3d").removeBody(zone);
      const ends = world.step(2);
      expect(ends.map(read)).toEqual([[false, true]]);
      const [end] = ends;
      const side = end?.slotA === entityIndex(zone) ? "a" : "b";
      sides.add(side);
      expect([end?.aRemoved, end?.bRemoved]).toEqual(
        side === "a" ? [true, undefined] : [undefined, true],
      );
    }
    expect(sides.size).toBe(2);
  });
});
