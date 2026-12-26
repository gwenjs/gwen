/** A 2D collision event says when its pair is a sensor pair. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import "../../src/augment";
import type { InternalCollisionEvent } from "../../src/types/index";
import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** `[started, sensor]`, or `[started]` when the event's `sensor` is `undefined`. */
const read = (event: InternalCollisionEvent) =>
  event.sensor !== undefined ? [event.started, event.sensor] : [event.started];

/** A body with one collider: a box, or a ball for a dynamic body. */
function add(world: World, kind: "fixed" | "dynamic", x: number, y: number, isSensor = false) {
  const physics = world.engine.inject("physics2d");
  const id = world.engine.createEntity();
  physics.addRigidBody(id, kind, x, y);
  if (kind === "fixed") physics.addBoxCollider(id, 1, 0.5, { isSensor });
  else physics.addBallCollider(id, 0.5, { isSensor });
  return id;
}

describe("the sensor field of a 2D collision event", () => {
  it("only a sensor pair reads sensor in 2D", async () => {
    const world = await openWorld();
    add(world, "fixed", 0, 0, true);
    add(world, "fixed", 20, -0.5);
    const through = entityIndex(add(world, "dynamic", 0, 3));
    const lander = add(world, "dynamic", 20, 1);
    const events = await world.eventsOver(90);
    world.engine.inject("physics2d").setLinearVelocity(lander, 0, 8);
    events.push(...(await world.eventsOver(15)));
    const of = (slot: number) =>
      events.filter((event) => event.slotA === slot || event.slotB === slot).map(read);
    expect(of(through)).toEqual([
      [true, true],
      [false, true],
    ]);
    expect(of(entityIndex(lander))).toEqual([[true], [false]]);
  });

  it("a removed sensor ends with sensor in 2D", async () => {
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
      await world.eventsOver(2);
      world.engine.inject("physics2d").removeBody(zone);
      const ends = await world.eventsOver(2);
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
