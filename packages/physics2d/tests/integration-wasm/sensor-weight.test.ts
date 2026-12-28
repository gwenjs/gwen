/**
 * A sensor with no `density` weighs nothing beside a shape that weighs (#1991). Real WASM, real
 * `defineActor` and the collider composables, at 50 px/m. Each body is read against a twin.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { usePolygonCollider } from "../../src/composables/use-polygon-collider";
import { usePolylineCollider } from "../../src/composables/use-polyline-collider";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { Physics2DPlugin } from "../../src/plugin/index";
import { addPrefabCollider } from "../../src/prefab";
import type { BoxColliderHandle } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "SensorWeightMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

afterEach(disposeWorlds);

const PPM = 50;
/** No mass, then that of the 40 px crate at density 1. */
const MASSES = [0, 0.64] as const;
/** The speed an impulse of 100 gives the crate alone, and the zone of 150 px of radius alone. */
const CRATE = 156.25;
const ZONE = 100 / (Math.PI * 9);
/** The speed of the crate beside a shape of `area` px² at `density: 2`. */
const beside = (area: number) => 100 / (0.64 + (2 * area) / PPM ** 2);

type Zone = { density?: number; offsetX?: number; offsetY?: number };

const crate = (extra: { density?: number } = {}) => useBoxCollider({ w: 40, h: 40, ...extra });
const zone = (extra: Zone = {}) => useSphereCollider({ radius: 150, sensor: true, ...extra });
/** A dynamic actor body with `shapes`. A `mass` of 0 is none. */
const body = (mass: number, shapes: () => void) => () => {
  useDynamicBody({ mass });
  shapes();
};

const speeds = (...values: number[]) => values.map((value) => expect.closeTo(value, 2));

async function openWorld(gravityY = 0, ppm = PPM) {
  const { handle, wasm } = await openEngine(64);
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: ppm, gravity }));
  const physics = engine.inject("physics2d");
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  let placed = 0;
  /** A spawn of an actor whose factory is `setup`, 1000 px right of the last one. */
  const spawner = async (setup: () => void, y = 0) => {
    const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    const x = 1000 * placed++;
    return () => engine.run(() => useActor(def).spawn({ at: [x, y] }));
  };
  const spawn = async (setup: () => void, y = 0) => (await spawner(setup, y))();
  /** A body of the service with no mass of its own: its shapes decide. */
  const bare = () => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", 1000 * placed++, 0, { mass: 0 });
    return id;
  };
  /** The speed along X an impulse of 100 gives the body from rest, at once. */
  const speed = (id: EntityId) => {
    physics.setLinearVelocity(id, 0, 0);
    physics.applyImpulse(id, 100, 0);
    return physics.getLinearVelocity(id)?.x ?? Number.NaN;
  };
  /** The angle of each body after a small ball hit it from below, right of its crate. */
  const turns = async (ids: EntityId[]) => {
    const balls = ids.map((id) => {
      physics.setLinearVelocity(id, 0, 0);
      const { x = Number.NaN, y = Number.NaN } = physics.getPosition(id) ?? {};
      const ball = engine.createEntity();
      const initialVelocity = { vx: 0, vy: 200 };
      physics.addRigidBody(ball, "dynamic", x + 15, y - 60, { mass: 0, initialVelocity });
      physics.addBallCollider(ball, 8);
      return ball;
    });
    await advance(30);
    const angles = ids.map((id) => physics.getPosition(id)?.rotation ?? Number.NaN);
    for (const ball of balls) engine.destroyEntity(ball);
    return angles;
  };
  return { engine, physics, wasm, advance, spawner, spawn, bare, speed, turns };
}

/** `shape` as a zone beside the crate: with no density, then with `density: 2`. */
async function crateAndZone(shape: (extra: Zone) => void) {
  const world = await openWorld();
  const read: number[] = [];
  for (const extra of [{}, { density: 2 }]) {
    const both = body(0, () => {
      crate();
      shape(extra);
    });
    read.push(world.speed(await world.spawn(both)));
  }
  return read;
}

describe("2D sensor weight", () => {
  it("zone: same speed", async () => {
    for (const mass of MASSES) {
      const world = await openWorld();
      const twin = await world.spawn(body(mass, () => void crate()));
      const zoned = await world.spawn(
        body(mass, () => {
          crate();
          zone();
        }),
      );
      expect([world.speed(zoned), world.speed(twin)], `mass ${mass}`).toEqual(speeds(CRATE, CRATE));
    }
  });

  it("zone: same turn and rest", async () => {
    for (const mass of MASSES) {
      const world = await openWorld();
      const twin = await world.spawn(body(mass, () => void crate()));
      const zoned = await world.spawn(
        body(mass, () => {
          crate();
          zone({ offsetX: 100 });
        }),
      );
      const [turned = 0, alone = 0] = await world.turns([zoned, twin]);
      expect(Math.abs(alone), "the ball turns the crate").toBeGreaterThan(0.1);
      expect(turned, `turn, mass ${mass}`).toBeCloseTo(alone, 3);

      // On a floor, with a sensor box in front of it.
      const flat = await openWorld(-500);
      const floor = flat.engine.createEntity();
      flat.physics.addRigidBody(floor, "fixed", 0, -20);
      flat.physics.addBoxCollider(floor, 5000, 20);
      const resting = await flat.spawn(
        body(mass, () => {
          crate();
          useBoxCollider({ w: 80, h: 40, offsetX: 60, sensor: true });
        }),
        21,
      );
      const start = flat.physics.getPosition(resting)?.x ?? Number.NaN;
      await flat.advance(120);
      const { x = 0, y = 0, rotation = 0 } = flat.physics.getPosition(resting) ?? {};
      expect([x - start, y, rotation], `rest, mass ${mass}`).toEqual([
        expect.closeTo(0, 0),
        expect.closeTo(20, 0),
        expect.closeTo(0, 2),
      ]);
    }
  });

  it("box zone", async () => {
    const read = await crateAndZone((extra) =>
      useBoxCollider({ w: 150, h: 150, sensor: true, ...extra }),
    );
    expect(read).toEqual(speeds(CRATE, beside(150 * 150)));
  });

  it("sphere zone", async () => {
    const read = await crateAndZone(zone);
    expect(read).toEqual(speeds(CRATE, beside(Math.PI * 150 ** 2)));
  });

  it("capsule zone", async () => {
    const read = await crateAndZone((extra) =>
      useCapsuleCollider({ radius: 25, height: 150, sensor: true, ...extra }),
    );
    expect(read).toEqual(speeds(CRATE, beside(50 * 100 + Math.PI * 25 ** 2)));
  });

  it("polygon zone", async () => {
    const points = [
      { x: -75, y: -50 },
      { x: 75, y: -50 },
      { x: 0, y: 100 },
    ];
    const read = await crateAndZone((extra) =>
      usePolygonCollider({ points, sensor: true, ...extra }),
    );
    expect(read).toEqual(speeds(CRATE, beside((150 * 150) / 2)));
  });

  it("polyline zone", async () => {
    const points = [
      { x: -100, y: 0 },
      { x: 100, y: 0 },
    ];
    const line = (extra: Zone & { sensor: boolean }) => usePolylineCollider({ points, ...extra });
    const world = await openWorld();
    const read: number[] = [];
    // A polyline has no area: beside the crate it gives nothing, bare or not.
    for (const extra of [{}, { density: 2 }]) {
      const all = body(0, () => {
        crate();
        line({ sensor: true, ...extra });
        zone();
      });
      read.push(world.speed(await world.spawn(all)));
    }
    // With no crate nothing else weighs: the zone counts.
    for (const sensor of [false, true]) {
      const two = body(0, () => {
        line({ sensor });
        zone();
      });
      read.push(world.speed(await world.spawn(two)));
    }
    expect(read).toEqual(speeds(CRATE, CRATE, ZONE, ZONE));
  });

  it("only sensors", async () => {
    const world = await openWorld(-500);
    const alone = await world.spawn(body(0, () => void zone()));
    let solid: BoxColliderHandle | undefined;
    const late = await world.spawn(() => {
      const own = useDynamicBody();
      zone();
      void own.bodyId;
      solid = crate();
    });
    const today = world.speed(alone);
    const start = world.physics.getPosition(alone)?.y ?? Number.NaN;
    await world.advance(30);
    expect(world.physics.getPosition(alone)?.y).toBeLessThan(start - 10);

    // A solid added after the build, by a composable and by the service.
    const composed = world.speed(late);
    world.physics.addBoxCollider(alone, 20, 20, { colliderId: 9 });
    const served = world.speed(alone);
    // Removed: the zones weigh again.
    solid?.remove();
    world.wasm.physics_remove_collider(entityIndex(alone), 9);
    expect([today, composed, served, world.speed(late), world.speed(alone)]).toEqual(
      speeds(ZONE, CRATE, CRATE, ZONE, ZONE),
    );
  });

  it("late zone", async () => {
    for (const mass of MASSES) {
      const world = await openWorld();
      const twin = await world.spawn(body(mass, () => void crate()));
      const late = await world.spawn(() => {
        const own = useDynamicBody({ mass });
        crate();
        void own.bodyId;
        zone({ offsetX: 100 });
      });
      expect(world.speed(late), `speed, mass ${mass}`).toBeCloseTo(world.speed(twin), 2);
      const [turned = 0, alone = 0] = await world.turns([late, twin]);
      expect(turned, `turn, mass ${mass}`).toBeCloseTo(alone, 3);
    }
  });

  it("sensor and back", async () => {
    for (const mass of MASSES) {
      const world = await openWorld();
      const sides: BoxColliderHandle[] = [];
      const two = body(mass, () => {
        crate();
        sides.push(useBoxCollider({ w: 40, h: 40, offsetX: 40 }));
      });
      const turned = await world.spawn(two);
      const back = await world.spawn(two);
      const both = await world.spawn(two);
      const alone = await world.spawn(body(mass, () => void crate()));
      const set = (id: EntityId, sensor: boolean) =>
        world.wasm.physics_set_collider_sensor(entityIndex(id), sides[0]?.colliderId ?? -1, sensor);
      set(turned, true);
      set(back, true);
      set(back, false);
      expect([world.speed(turned), world.speed(back)], `speed, mass ${mass}`).toEqual(
        speeds(world.speed(alone), world.speed(both)),
      );
      const [a = 0, b = 0, solid = 0, without = 0] = await world.turns([turned, back, both, alone]);
      expect(a, `turn as a sensor, mass ${mass}`).toBeCloseTo(without, 3);
      expect(b, `turn solid again, mass ${mass}`).toBeCloseTo(solid, 3);
    }
  });

  it("zone with density and mass", async () => {
    const world = await openWorld();
    const zoned = (density: number) => () => {
      crate();
      zone({ offsetX: 100, density });
    };
    const spawned = [
      await world.spawn(body(0.64, () => void crate())),
      await world.spawn(body(0.64, zoned(0))),
      await world.spawn(body(0.64, zoned(2))),
      await world.spawn(body(0.64, zoned(5))),
      await world.spawn(
        body(0.64, () => {
          zoned(2)();
          zone({ offsetX: -100 });
        }),
      ),
    ];
    // The total is the mass, whatever the densities.
    expect(spawned.map(world.speed)).toEqual(speeds(CRATE, CRATE, CRATE, CRATE, CRATE));
    const [alone = 0, zero = 0, two = 0, five = 0, bareBeside = 0] = await world.turns(spawned);
    // A density above 0 moves the centre and the turn, all alike. At 0 the zone changes nothing.
    expect(zero).toBeCloseTo(alone, 3);
    expect(Math.abs(two - alone)).toBeGreaterThan(0.1);
    expect([five, bareBeside]).toEqual([two, two].map((v) => expect.closeTo(v, 3)));

    // Only zones at 0, with a line for the ball: nothing else weighs, so they count as bare ones.
    const points = [
      { x: -30, y: -20 },
      { x: 30, y: -20 },
    ];
    const onLine = (extra: Zone) =>
      body(0.64, () => {
        usePolylineCollider({ points });
        zone({ offsetX: -20, ...extra });
      });
    const only = [await world.spawn(onLine({ density: 0 })), await world.spawn(onLine({}))];
    expect(only.map(world.speed)).toEqual(speeds(CRATE, CRATE));
    const [nought = 0, unset = 0] = await world.turns(only);
    expect(Math.abs(unset)).toBeGreaterThan(0.01);
    expect(nought).toBeCloseTo(unset, 3);

    // A solid at 0 does what a solid with no density does, alone and beside a denser one.
    const side = (density: number) => useBoxCollider({ w: 40, h: 40, offsetX: 40, density });
    const solids: EntityId[] = [];
    for (const extra of [{}, { density: 0 }]) {
      const pair = body(0.64, () => {
        crate(extra);
        side(2);
      });
      solids.push(await world.spawn(body(0.64, () => void crate(extra))));
      solids.push(await world.spawn(pair));
    }
    // Turned into a sensor, a solid at 0 is a zone at 0.
    let turned: BoxColliderHandle | undefined;
    const switched = await world.spawn(
      body(0.64, () => {
        crate();
        turned = side(0);
      }),
    );
    world.wasm.physics_set_collider_sensor(entityIndex(switched), turned?.colliderId ?? -1, true);
    const all = [...solids, switched];
    expect(all.map(world.speed)).toEqual(speeds(CRATE, CRATE, CRATE, CRATE, CRATE));
    const [one = 0, both = 0, oneAtZero, bothAtZero, asZone] = await world.turns(all);
    expect(Math.abs(both - one), "the second solid moves the turn").toBeGreaterThan(0.05);
    expect([oneAtZero, bothAtZero, asZone]).toEqual(
      [one, both, one].map((v) => expect.closeTo(v, 3)),
    );
  });

  it("density zero", async () => {
    const world = await openWorld();
    const read: number[] = [];
    for (const shapes of [
      () => {
        crate();
        zone({ density: 0 });
        zone();
      },
      () => void zone({ density: 0 }),
      () => {
        zone({ density: 0 });
        zone();
      },
      () => {
        crate({ density: 0 });
        zone();
      },
      () => {
        crate();
        zone({ density: 0 });
      },
    ]) {
      read.push(world.speed(await world.spawn(body(0, shapes))));
    }
    expect(read).toEqual(speeds(CRATE, 0, ZONE, ZONE, CRATE));
  });

  it("solid density", async () => {
    const world = await openWorld();
    const composed = await world.spawn(
      body(0, () => {
        crate({ density: 3 });
        zone();
      }),
    );
    const served = world.bare();
    world.physics.addBoxCollider(served, 20, 20, { density: 3 });
    const prefab = world.bare();
    addPrefabCollider(world.physics, prefab, { shape: "box", hw: 20, hh: 20, density: 3 });
    const third = CRATE / 3;
    expect([composed, served, prefab].map(world.speed)).toEqual(speeds(third, third, third));
  });

  it("bad density on a zone", async () => {
    const world = await openWorld();
    for (const density of [-1, Number.NaN]) {
      const spawn = await world.spawner(
        body(0, () => {
          crate();
          zone();
          zone({ density });
        }),
      );
      expect(thrown(spawn), `density ${density}`).toHaveProperty(
        "code",
        "PHYSICS2D:INVALID_BODY_RECORD",
      );
    }
    const good = await world.spawn(
      body(0, () => {
        crate();
        zone();
      }),
    );
    expect(world.speed(good)).toBeCloseTo(CRATE, 2);
  });

  it("service density adds to the mass", async () => {
    const world = await openWorld(0, 1);
    const ids = [0, 1, 3].map((density) => {
      const id = world.engine.createEntity();
      world.physics.addRigidBody(id, "dynamic", 10 * density, 0, { mass: 10 });
      world.physics.addBoxCollider(id, 1, 1, { density });
      return id;
    });
    // The mass of a service body counts from its first step.
    await world.advance(1);
    expect(ids.map((id) => 100 / world.speed(id))).toEqual(speeds(10, 14, 22));
    // The JSDoc of the service option says the same.
    const source = readFileSync(new URL("../../src/types/bodies.ts", import.meta.url), "utf8");
    expect(source.replaceAll(/\s*\n\s*\*\s*/g, " ")).toContain(
      "adds `density` times its area to the `mass` of the body: 0 adds no weight.",
    );
  });
});
