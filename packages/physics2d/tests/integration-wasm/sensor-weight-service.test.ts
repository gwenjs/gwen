/**
 * The sensors of the service and of prefabs follow the rule of the composable ones (#1991): with
 * no `density` they weigh nothing beside a shape that weighs. Real WASM, at 50 px/m unless a test
 * says otherwise. Each body is read against a twin or an exact speed.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { Physics2DPlugin } from "../../src/plugin/index";
import { addPrefabCollider } from "../../src/prefab";
import type { PhysicsColliderDef } from "../../src/types/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

const Marker = defineComponent({
  name: "SensorWeightServiceMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

afterEach(disposeWorlds);

const PPM = 50;
const EVERY = 0xffff_ffff;
/** The speed an impulse of 100 gives the 40 px crate alone, and the zone of 150 px of radius alone. */
const CRATE = 156.25;
const ZONE = 100 / (Math.PI * 9);
/** The speed of the crate beside a shape of `area` px² at `density: 2`. */
const beside = (area: number) => 100 / (0.64 + (2 * area) / PPM ** 2);
const BOX = 150 * 150;
const BALL = Math.PI * 150 ** 2;

const speeds = (...values: number[]) => values.map((value) => expect.closeTo(value, 2));

async function openWorld(gravityY = 0, ppm = PPM) {
  const { handle, wasm } = await openEngine(64);
  const { engine } = handle;
  const gravity = { x: 0, y: gravityY };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: ppm, gravity }));
  const physics = engine.inject("physics2d");
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  let placed = 0;
  const spawn = async (setup: () => void, y = 0) => {
    const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    const x = 1000 * placed++;
    return engine.run(() => useActor(def).spawn({ at: [x, y] }));
  };
  /** A dynamic body of the service, 1000 px right of the last one, and its raw handle. */
  const served = (mass = 0, y = 0) => {
    const id = engine.createEntity();
    const raw = physics.addRigidBody(id, "dynamic", 1000 * placed++, y, { mass });
    return { id, raw };
  };
  /** A body of the service with the 40 px crate. */
  const crate = (mass = 0, y = 0) => {
    const { id } = served(mass, y);
    physics.addBoxCollider(id, 20, 20);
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
  const sensor = (id: EntityId, colliderId: number, is: boolean) =>
    wasm.physics_set_collider_sensor(entityIndex(id), colliderId, is);
  return { engine, physics, wasm, advance, spawn, served, crate, speed, turns, sensor };
}

/** The crate beside a sensor that `add` puts on it: with no density, then with `density: 2`. */
async function crateAndZone(
  add: (
    world: Awaited<ReturnType<typeof openWorld>>,
    id: EntityId,
    extra: { density?: number },
  ) => void,
) {
  const world = await openWorld();
  return [{}, { density: 2 }].map((extra) => {
    const id = world.crate();
    add(world, id, extra);
    return world.speed(id);
  });
}

describe("2D sensor weight of the service and the prefabs", () => {
  it("service zone", async () => {
    const box = await crateAndZone(({ physics }, id, extra) =>
      physics.addBoxCollider(id, 75, 75, { isSensor: true, ...extra }),
    );
    const ball = await crateAndZone(({ physics }, id, extra) =>
      physics.addBallCollider(id, 150, { isSensor: true, ...extra }),
    );
    expect([box, ball]).toEqual([speeds(CRATE, beside(BOX)), speeds(CRATE, beside(BALL))]);
  });

  it("prefab zone", async () => {
    const box = await crateAndZone(({ physics }, id, extra) =>
      addPrefabCollider(physics, id, { shape: "box", hw: 75, hh: 75, isSensor: true, ...extra }),
    );
    const ball = await crateAndZone(({ physics }, id, extra) =>
      addPrefabCollider(physics, id, { shape: "ball", radius: 150, isSensor: true, ...extra }),
    );
    expect([box, ball]).toEqual([speeds(CRATE, beside(BOX)), speeds(CRATE, beside(BALL))]);
  });

  it("turn and rest", async () => {
    for (const mass of [0, 0.64]) {
      const world = await openWorld();
      const twin = world.crate(mass);
      const zoned = world.crate(mass);
      world.physics.addBallCollider(zoned, 150, { isSensor: true, offsetX: 100 });
      const [turned = 0, alone = 0] = await world.turns([zoned, twin]);
      expect(Math.abs(alone), "the ball turns the crate").toBeGreaterThan(0.1);
      expect(turned, `turn, mass ${mass}`).toBeCloseTo(alone, 3);

      // On a floor, with a sensor box in front of it.
      const flat = await openWorld(-500);
      const floor = flat.engine.createEntity();
      flat.physics.addRigidBody(floor, "fixed", 0, -20);
      flat.physics.addBoxCollider(floor, 5000, 20);
      flat.served(); // Place the body off the origin.
      const resting = flat.crate(mass, 21);
      flat.physics.addBoxCollider(resting, 40, 20, { isSensor: true, offsetX: 60 });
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

  it("only sensors", async () => {
    const world = await openWorld(-500);
    const zone = { isSensor: true };
    const { id: alone } = world.served();
    world.physics.addBallCollider(alone, 150, zone);
    const { id: prefab } = world.served();
    addPrefabCollider(world.physics, prefab, { shape: "ball", radius: 150, isSensor: true });
    const today = [alone, prefab].map(world.speed);
    const start = world.physics.getPosition(alone)?.y ?? Number.NaN;
    await world.advance(30);
    expect(world.physics.getPosition(alone)?.y).toBeLessThan(start - 10);

    // A solid added after the step removes their weight, until it is removed.
    for (const id of [alone, prefab]) world.physics.addBoxCollider(id, 20, 20, { colliderId: 9 });
    const late = [alone, prefab].map(world.speed);
    for (const id of [alone, prefab]) world.wasm.physics_remove_collider(entityIndex(id), 9);
    expect([today, late, [alone, prefab].map(world.speed)]).toEqual([
      speeds(ZONE, ZONE),
      speeds(CRATE, CRATE),
      speeds(ZONE, ZONE),
    ]);
  });

  it("turned sensor", async () => {
    for (const mass of [0, 0.64]) {
      const world = await openWorld();
      const side = (id: EntityId) =>
        world.physics.addBoxCollider(id, 20, 20, { colliderId: 7, offsetX: 40 });
      const twin = world.crate(mass);
      const both = world.crate(mass);
      side(both);
      const turned = world.crate(mass);
      side(turned);
      world.sensor(turned, 7, true);
      const back = world.crate(mass);
      side(back);
      world.sensor(back, 7, true);
      world.sensor(back, 7, false);
      await world.advance(1);
      expect([turned, back].map(world.speed), `speed, mass ${mass}`).toEqual(
        speeds(...[twin, both].map(world.speed)),
      );
      const [a = 0, b = 0, solid = 0, without = 0] = await world.turns([turned, back, both, twin]);
      expect(a, `turn as a sensor, mass ${mass}`).toBeCloseTo(without, 3);
      expect(b, `turn solid again, mass ${mass}`).toBeCloseTo(solid, 3);
    }
  });

  it("material", async () => {
    const world = await openWorld();
    const read = (part: Partial<PhysicsColliderDef>) => {
      const id = world.crate();
      addPrefabCollider(world.physics, id, {
        shape: "box",
        hw: 75,
        hh: 75,
        isSensor: true,
        ...part,
      });
      return world.speed(id);
    };
    const parts: Partial<PhysicsColliderDef>[] = [
      { material: "ice" },
      { material: "default" },
      { material: { friction: 1 } },
      { material: { density: 2 } },
      { material: "ice", density: 2 },
    ];
    // A solid keeps its density, from a name or from an object.
    const solid = (material: NonNullable<PhysicsColliderDef["material"]>) => {
      const { id } = world.served();
      addPrefabCollider(world.physics, id, { shape: "box", hw: 20, hh: 20, material });
      return world.speed(id);
    };
    const heavy = beside(BOX);
    expect([...parts.map(read), solid("rubber"), solid({ density: 4 })]).toEqual(
      speeds(CRATE, CRATE, CRATE, heavy, heavy, CRATE, CRATE / 4),
    );
  });

  it("mixed", async () => {
    for (const mass of [0, 0.64]) {
      const world = await openWorld();
      const composed = () => {
        useDynamicBody({ mass });
        useBoxCollider({ w: 40, h: 40 });
      };
      const twin = await world.spawn(composed);
      const zoned = await world.spawn(composed);
      world.physics.addBallCollider(zoned, 150, { isSensor: true, offsetX: 100 });
      expect(world.speed(zoned), `service zone, mass ${mass}`).toBeCloseTo(world.speed(twin), 2);
      const [turned = 0, alone = 0] = await world.turns([zoned, twin]);
      expect(turned, `service zone turn, mass ${mass}`).toBeCloseTo(alone, 3);

      // The other way: the zone of a composable, the solid of the service.
      const plain = await world.spawn(() => void useDynamicBody({ mass }));
      world.physics.addBoxCollider(plain, 20, 20);
      const sensing = await world.spawn(() => {
        useDynamicBody({ mass });
        useSphereCollider({ radius: 150, sensor: true, offsetX: 100 });
      });
      world.physics.addBoxCollider(sensing, 20, 20);
      await world.advance(1);
      expect(world.speed(sensing), `composable zone, mass ${mass}`).toBeCloseTo(
        world.speed(plain),
        2,
      );
      const [a = 0, b = 0] = await world.turns([sensing, plain]);
      expect(a, `composable zone turn, mass ${mass}`).toBeCloseTo(b, 3);
    }
  });

  it("zone at zero", async () => {
    const world = await openWorld();
    const { physics, wasm } = world;
    type Zone = (body: ReturnType<typeof world.served>) => void;
    const body = (...zones: Zone[]) => {
      const served = world.served(0.64);
      physics.addBoxCollider(served.id, 20, 20, { density: 0 });
      for (const add of zones) add(served);
      return served.id;
    };
    const zone = { isSensor: true, offsetX: 100 };
    const zero = { ...zone, density: 0 };
    const ball: Zone = ({ id }) => physics.addBallCollider(id, 150, zero);
    const box: Zone = ({ id }) => physics.addBoxCollider(id, 75, 75, zero);
    // The service has no capsule: the export itself, at density 0.
    const capsule: Zone = ({ raw }) =>
      wasm.physics_add_capsule_collider(raw, 25, 50, 0, 0.5, 1, 0, EVERY, EVERY, 5, 100, 0, 0);
    // The last zoned body has a zone with no density beside the zone at 0. The twin has none.
    const bare: Zone = ({ id }) => physics.addBallCollider(id, 150, zone);
    const ids = [body(ball), body(box), body(capsule), body(ball, bare), body()];
    await world.advance(1);
    expect(ids.map(world.speed)).toEqual(speeds(...ids.map(() => CRATE)));
    const turned = await world.turns(ids);
    const alone = turned.at(-1) ?? Number.NaN;
    expect(Math.abs(alone), "the ball turns the crate").toBeGreaterThan(0.1);
    expect(turned).toEqual(ids.map(() => expect.closeTo(alone, 3)));
  });

  it("exports", async () => {
    const world = await openWorld();
    const { wasm } = world;
    const material = [0, 0.5, 1] as const;
    const rest = [EVERY, EVERY, 5, 0, 0] as const;
    type Add = (raw: number, density: number | undefined) => void;
    const box: Add = (raw, density) =>
      wasm.physics_add_box_collider(raw, 75, 75, ...material, density, ...rest, 0);
    const ball: Add = (raw, density) =>
      wasm.physics_add_ball_collider(raw, 150, ...material, density, ...rest);
    const capsule: Add = (raw, density) =>
      wasm.physics_add_capsule_collider(raw, 25, 50, ...material, density, ...rest, 0);
    const read = (add: Add, density: number | undefined) => {
      const { id, raw } = world.served();
      world.physics.addBoxCollider(id, 20, 20);
      add(raw, density);
      return world.speed(id);
    };
    const capsuleArea = 50 * 100 + Math.PI * 25 ** 2;
    for (const [add, area] of [
      [box, BOX],
      [ball, BALL],
      [capsule, capsuleArea],
    ] as const) {
      expect([read(add, undefined), read(add, 2)]).toEqual(speeds(CRATE, beside(area)));
    }
    // A NaN is a number: a box and a ball take it, a capsule refuses it.
    expect([read(box, Number.NaN), read(ball, Number.NaN)]).toEqual([Number.NaN, Number.NaN]);
    const refused = thrown(() => read(capsule, Number.NaN));
    expect(refused).toHaveProperty("code", "PHYSICS2D:INVALID_COLLIDER");
    const served = (add: (id: EntityId) => void) => {
      const id = world.crate();
      add(id);
      return world.speed(id);
    };
    // The service gives the exports no density of its own.
    expect([
      served((id) => world.physics.addBoxCollider(id, 75, 75, { isSensor: true })),
      served((id) => world.physics.addBallCollider(id, 150, { isSensor: true })),
    ]).toEqual(speeds(CRATE, CRATE));
    const bad = { isSensor: true, density: Number.NaN };
    expect([
      served((id) => world.physics.addBoxCollider(id, 75, 75, bad)),
      served((id) => world.physics.addBallCollider(id, 150, bad)),
    ]).toEqual([Number.NaN, Number.NaN]);
  });

  it("before first step", async () => {
    const world = await openWorld(0, 1);
    const read: number[][] = [];
    // The default mass is 1.
    for (const options of [{}, { mass: 10 }]) {
      for (const zone of [false, true]) {
        const id = world.engine.createEntity();
        world.physics.addRigidBody(id, "dynamic", 100 * read.length, 0, options);
        world.physics.addBoxCollider(id, 1, 1);
        if (zone) world.physics.addBallCollider(id, 5, { isSensor: true });
        const before = world.speed(id);
        await world.advance(1);
        read.push([before, world.speed(id)]);
      }
    }
    // A body with solids alone takes its mass at the first step; with a zone, at once.
    expect(read).toEqual([
      speeds(25, 20),
      speeds(20, 20),
      speeds(25, 100 / 14),
      speeds(100 / 14, 100 / 14),
    ]);
  });

  it("docs", () => {
    const text = (path: string) =>
      readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8");
    const jsdoc = text("packages/physics2d/src/types/bodies.ts").replaceAll(/\s*\n\s*\*\s*/g, " ");
    const rule =
      "A sensor of the service or of a prefab with no `density` weighs nothing beside a shape that weighs.";
    const regle =
      "Un capteur du service ou d'un prefab sans `density` ne pèse rien à côté d'une forme qui pèse.";
    const pages = [
      ["docs/physics/physics2d-composables.md", rule, "still count in the mass"],
      ["docs/fr/physics/physics2d-composables.md", regle, "comptent toujours dans la masse"],
      ["docs/api/physics2d.md", rule, "A sensor added by the service counts in the mass."],
      ["docs/fr/api/physics2d.md", regle, "Un capteur ajouté par le service compte dans la masse."],
    ] as const;
    for (const [path, now, old] of pages) {
      const page = text(path);
      expect(page, path).not.toContain(old);
      expect(page, path).toContain(now);
    }
    expect(jsdoc).not.toContain("a prefab counts in the mass.");
    expect(jsdoc).toContain(
      "A sensor with no `density` weighs nothing beside a shape that weighs.",
    );
  });
});
