import { describe, expect, it } from "vitest";

import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { Physics2DPlugin, usePhysics2D } from "@gwenjs/physics2d";

const DT = 1 / 60;
/** Three seconds: each throw is over and each box rests. */
const FRAMES = 180;
const QUARTER_TURN = Math.PI / 2;
/** World units per second. From 100 units under the platform, the box flies well past it. */
const THROW_SPEED = 400;

const Marker = defineComponent({
  name: "IntegrationPhysics2dOneWayMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** A transform only. The service gives it a body, which starts at the pose of the transform. */
const Node = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => ({}));

interface BoxStart {
  readonly y: number;
  readonly vy?: number;
  readonly rotation?: number;
}

/**
 * The 2D physics plugin at its defaults, but for `gravity`. The default one is +490.5 on Y:
 * bodies fall towards +Y, and "above" is -Y.
 */
async function mountWorld(handle: RealEngineHandle, gravity?: { x: number; y: number }) {
  const { engine } = handle;
  await engine.use(Physics2DPlugin({ maxEntities: 64, ...(gravity ? { gravity } : {}) }));
  await engine.use(Node.plugin);
  const physics = engine.run(() => usePhysics2D());

  function pose(id: EntityId) {
    const found = physics.getPosition(id);
    if (found === null) throw new Error("expected a physics2d body");
    return found;
  }

  return {
    pose,
    /** A fixed box of 400 x 20, centred at (0, 0). */
    platform(oneWay: boolean): void {
      const id = engine.createEntity();
      physics.addRigidBody(id, "fixed", 0, 0);
      physics.addBoxCollider(id, 200, 10, { oneWay });
    },
    /** A dynamic box of 80 x 20 that keeps its angle. */
    box({ y, vy = 0, rotation = 0 }: BoxStart): EntityId {
      const id = engine.run(() => useActor(Node).spawn({ at: [0, y], rotation }));
      physics.addRigidBody(id, "dynamic", undefined, undefined, {
        fixedRotation: true,
        initialVelocity: { vx: 0, vy },
      });
      physics.addBoxCollider(id, 40, 10);
      return id;
    },
    /** Where the box ends, and the smallest Y it reached on the way. */
    async settle(id: EntityId): Promise<{ y: number; minY: number }> {
      let minY = pose(id).y;
      for (let frame = 0; frame < FRAMES; frame += 1) {
        await handle.advance(1, DT);
        minY = Math.min(minY, pose(id).y);
      }
      return { y: pose(id).y, minY };
    },
  };
}

interface Scene {
  readonly box: BoxStart;
  readonly oneWay?: boolean;
  readonly platformFirst?: boolean;
  readonly gravity?: { x: number; y: number };
}

/** One box and one platform in their own world, stepped until the box rests. */
async function play({ box, oneWay = true, platformFirst = false, gravity }: Scene) {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
  try {
    const world = await mountWorld(handle, gravity);
    if (platformFirst) world.platform(oneWay);
    const id = world.box(box);
    if (!platformFirst) world.platform(oneWay);
    const startRotation = world.pose(id).rotation;
    return { startRotation, ...(await world.settle(id)) };
  } finally {
    await handle.dispose();
  }
}

describe("integration physics2d one-way platform", () => {
  it("a quarter-turned box created before the platform rests on it", async () => {
    const turned = await play({ box: { y: -100, rotation: QUARTER_TURN } });

    expect(turned.startRotation).toBeCloseTo(QUARTER_TURN, 5);
    expect(turned.y).toBeCloseTo(-50, 0);
  });

  it("a quarter-turned box thrown from below passes", async () => {
    const turned = await play({ box: { y: 100, vy: -THROW_SPEED, rotation: QUARTER_TURN } });

    expect(turned.startRotation).toBeCloseTo(QUARTER_TURN, 5);
    expect(turned.y).toBeCloseTo(-50, 0);
  });

  it("with default gravity a one-way platform holds its upper side in both creation orders", async () => {
    const thrown = { y: 100, vy: -THROW_SPEED };
    for (const platformFirst of [true, false]) {
      const order = platformFirst ? "platform created first" : "platform created second";

      const fallen = await play({ box: { y: -100 }, platformFirst });
      expect(fallen.y, order).toBeCloseTo(-20, 0);

      const passed = await play({ box: thrown, platformFirst });
      expect(passed.y, order).toBeCloseTo(-20, 0);

      const stopped = await play({ box: thrown, platformFirst, oneWay: false });
      expect(stopped.minY, order).toBeGreaterThan(19);
    }
  });

  it("with negative gravity a one-way platform holds the +Y side", async () => {
    const gravity = { x: 0, y: -490.5 };

    const fallen = await play({ box: { y: 100 }, gravity });
    expect(fallen.y).toBeCloseTo(20, 0);

    const passed = await play({ box: { y: -100, vy: THROW_SPEED }, gravity });
    expect(passed.y).toBeCloseTo(20, 0);
  });
});
