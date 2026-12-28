/**
 * A sensor with no `density` adds no weight, centre or turn to a 3D actor body (#2009). Real WASM,
 * real `defineActor` and the colliders of an actor. Each body is read against a twin or a formula.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex, type EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import type { BoxColliderHandle } from "../../src/types/colliders";
import * as actors from "../support/actor-world";

const { box, codeOf, disposeActorWorlds, openActorWorld, useShape } = actors;

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Body = ReturnType<typeof useDynamicBody>;

const CRATE = { w: 1, h: 1, d: 1 };
const crate = () => useBoxCollider(CRATE);
const sensor = (extra: { w?: number; offsetX?: number; material?: string }) => () =>
  void useBoxCollider({ ...CRATE, h: extra.w ?? 1, d: extra.w ?? 1, ...extra, sensor: true });

/** A spawn of a dynamic actor, 10 m along z from the last one. A `mass` of 0 is none. */
function spawner(world: World) {
  let z = 0;
  return (shapes: (body: Body) => void, mass = 0, y = 0) => {
    const initialPosition = { x: 0, y, z: (z += 10) };
    return world.spawn(() => {
      shapes(useDynamicBody({ initialPosition, ...(mass ? { mass } : {}) }));
    });
  };
}

/**
 * For each body, set level and still: the speed 1 N·s gives it, its spin after 1 N·m·s about z,
 * and the x and y, from its origin, of the centre it turns about. Needs a world with no gravity.
 */
async function read(world: World, ids: readonly EntityId[]) {
  const { physics } = world;
  const still = (id: EntityId) => {
    physics.setLinearVelocity(id, { x: 0, y: 0, z: 0 });
    physics.setAngularVelocity(id, { x: 0, y: 0, z: 0 });
  };
  const before = ids.map((id) => {
    physics.setBodyState(id, { rotation: { x: 0, y: 0, z: 0, w: 1 } });
    still(id);
    physics.applyImpulse(id, { x: 1 });
    const speed = world.velocity(id)?.x ?? Number.NaN;
    still(id);
    physics.applyAngularImpulse(id, { z: 1 });
    const spin = physics.getAngularVelocity(id)?.z ?? Number.NaN;
    const from = physics.getBodyState(id)?.position;
    return { id, speed, spin, x: from?.x ?? Number.NaN, y: from?.y ?? Number.NaN };
  });
  await world.advance(30);
  return before.map(({ id, speed, spin, x, y }) => {
    const { position, rotation } = physics.getBodyState(id) ?? {};
    const angle = 2 * Math.atan2(rotation?.z ?? Number.NaN, rotation?.w ?? Number.NaN);
    const [a, sin] = [1 - Math.cos(angle), Math.sin(angle)];
    const [dx, dy] = [(position?.x ?? Number.NaN) - x, (position?.y ?? Number.NaN) - y];
    return [speed, spin, (a * dx - sin * dy) / (2 * a), (sin * dx + a * dy) / (2 * a)];
  });
}

const close = (rows: (number[] | undefined)[]) =>
  rows.map((row) => row?.map((value) => expect.closeTo(value, 2)));

/** The readings of the crate with `shapes` beside it, then those of its twin, for each mass. */
async function twins(shapes: () => void, masses = [0]) {
  const world = await openActorWorld(0);
  const spawn = spawner(world);
  const ids: EntityId[] = [];
  for (const mass of masses) {
    const both = () => {
      crate();
      shapes();
    };
    ids.push(await spawn(both, mass), await spawn(crate, mass));
  }
  const rows = await read(world, ids);
  return [rows.filter((_, i) => i % 2 === 0), rows.filter((_, i) => i % 2 === 1)] as const;
}

/**
 * `shape` 2 m from the crate as a sensor, with no density and with `density: 2`. With a density
 * it counts per volume as the crate does: `volume` in m³, `gyration` its inertia per kilogram.
 */
async function shapeZone(shape: actors.Primitive["shape"], volume: number, gyration: number) {
  const zone = (extra: { density?: number }) => () =>
    void useShape({ shape, offsetX: 2, isSensor: true, ...extra });
  const [none, alone] = await twins(zone({}));
  const [given] = await twins(zone({ density: 2 }));
  const x = (2 * volume) / (1 + volume);
  const inertia = (1 / 6 + x ** 2 + volume * (gyration + (2 - x) ** 2)) / (1 + volume);
  expect([...none, ...given]).toEqual(close([...alone, [1, 1 / inertia, x, 0]]));
}

describe("3D sensor weight", () => {
  it("lies flat", async () => {
    const world = await openActorWorld();
    await world.spawn(() => {
      useStaticBody();
      useBoxCollider({ w: 10, h: 1, d: 100, offsetY: -0.5 });
    });
    const spawn = spawner(world);
    const both = () => {
      crate();
      sensor({ offsetX: 1.5 })();
    };
    const ids = [await spawn(both, 0, 0.6), await spawn(both, 4, 0.6)];
    await world.advance(120);
    const rest = ids.map((id) => {
      const state = world.physics.getBodyState(id);
      return [state?.position.y ?? Number.NaN, state?.rotation.z ?? Number.NaN];
    });
    const flat = [expect.closeTo(0.5, 1), expect.closeTo(0, 2)];
    expect(rest).toEqual([flat, flat]);
  });

  it("push and turn", async () => {
    const [zoned, alone] = await twins(sensor({ offsetX: 1.5 }), [0, 4]);
    expect(zoned).toEqual(close([...alone]));
  });

  it("wide zone", async () => {
    const [zoned, alone] = await twins(sensor({ w: 4 }), [0, 4]);
    expect(zoned).toEqual(close([...alone]));
  });

  it("box zone", async () => {
    await shapeZone({ type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 }, 1, 1 / 6);
  });

  it("sphere zone", async () => {
    await shapeZone({ type: "sphere", radius: 0.5 }, Math.PI / 6, 0.1);
  });

  it("capsule zone", async () => {
    const [r, h] = [0.25, 0.5];
    const [shaft, caps] = [Math.PI * r * r * 2 * h, (4 / 3) * Math.PI * r ** 3];
    const gyration =
      (shaft * (h ** 2 / 3 + r ** 2 / 4) + caps * (0.4 * r ** 2 + h ** 2 + 0.75 * h * r)) /
      (shaft + caps);
    await shapeZone({ type: "capsule", radius: r, halfHeight: h }, shaft + caps, gyration);
  });

  it("compound zones", async () => {
    const [zoned, alone] = await twins(() => {
      useCompoundCollider({
        shapes: [
          { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5, offsetX: 2, sensor: true },
          { type: "sphere", radius: 1, offsetY: 2, sensor: true },
          { type: "capsule", radius: 0.5, halfHeight: 1, offsetX: -3, sensor: true },
        ],
      });
    });
    expect(zoned).toEqual(close([...alone]));
  });

  it("preset density", async () => {
    const [zoned, alone] = await twins(sensor({ offsetX: 1.5, material: "metal" }));
    expect(zoned).toEqual(close([...alone]));
  });

  it("density values", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    const zone = (density: number) => () => {
      crate();
      useShape({ ...box(2), isSensor: true, density });
    };
    const dense = () => {
      useShape({ ...box(), density: 3 });
      sensor({ offsetX: 2 })();
    };
    const ids = [await spawn(zone(0)), await spawn(dense), await spawn(crate)];
    const [nought, solid, alone] = await read(world, ids);
    expect([nought, solid]).toEqual(close([alone, alone]));
    const refused: string[] = [];
    for (const density of [-1, Number.NaN]) {
      refused.push(await spawn(zone(density)).then(() => "built", codeOf));
    }
    expect(refused).toEqual(Array(2).fill("PHYSICS3D:INVALID_BODY_RECORD"));
  });

  it("only zones", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    const zone = () => void useSphereCollider({ radius: 1, offsetX: 1, sensor: true });
    let solid: BoxColliderHandle | undefined;
    const late = await spawn((body) => {
      zone();
      void body.bodyId;
      solid = crate();
    });
    const ids = [await spawn(zone), late, await spawn(crate)];
    const [only, filled, alone] = await read(world, ids);
    solid?.remove();
    const [, emptied] = await read(world, ids);
    const weighed = [1, 2.5, 1, 0];
    expect([only, filled, emptied]).toEqual(close([weighed, alone, weighed]));

    const falling = await openActorWorld();
    const id = await spawner(falling)(zone);
    await falling.advance(30);
    expect(falling.y(id)).toBeLessThan(-1);
  });

  it("sensor and back", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    const two = () => {
      crate();
      useBoxCollider({ ...CRATE, offsetX: 1.5 });
    };
    const [turned, back] = [await spawn(two), await spawn(two)];
    const set = (id: EntityId, on: boolean) =>
      world.wasm.physics3d_set_collider_sensor(entityIndex(id), 1, on);
    set(turned, true);
    set(back, true);
    set(back, false);
    const ids = [turned, back, await spawn(two), await spawn(crate)];
    const [asSensor, again, solid, alone] = await read(world, ids);
    expect([asSensor, again]).toEqual(close([alone, solid]));
  });

  it("made dynamic", async () => {
    const world = await openActorWorld(0);
    const spawn = (z: number, shapes: () => void) =>
      world.spawn(() => {
        useKinematicBody({ initialPosition: { x: 0, y: 0, z } });
        crate();
        shapes();
      });
    const ids = [await spawn(10, sensor({ offsetX: 1.5 })), await spawn(20, () => {})];
    await world.advance(1);
    for (const id of ids) world.physics.setBodyKind(id, "dynamic");
    await world.advance(1);
    const [zoned, alone] = await read(world, ids);
    expect([zoned]).toEqual(close([alone]));
  });

  it("docs zone rule", () => {
    const read = (path: string) =>
      readFileSync(new URL(path, import.meta.url), "utf8").replaceAll(/\s*\n\s*(\*\s*)?/g, " ");
    expect([
      read("../../../../docs/physics/physics3d-composables.md"),
      read("../../../../docs/fr/physics/physics3d-composables.md"),
      read("../../src/types/colliders.ts"),
    ]).toEqual(
      [
        "A sensor of an actor changes nothing to how its body moves: no weight, no centre, no turn. " +
          "Only sensors count: a body with no other shape keeps their weight. Still counts: a convex " +
          "or mesh sensor, a sensor after a convex, mesh, heightfield or removed shape, a sensor " +
          "added after the build, and a sensor from the service.",
        "Un capteur d'un acteur ne change rien au mouvement de son corps : ni poids, ni centre, ni " +
          "rotation. Seuls, les capteurs comptent : un corps sans autre forme garde leur poids. " +
          "Comptent encore : un capteur convexe ou mesh, un capteur placé après une forme convexe, " +
          "mesh, heightfield ou retirée, un capteur ajouté après la construction, et un capteur du " +
          "service.",
        "A sensor of an actor changes nothing to how its body moves: no weight, no centre, no turn. " +
          "Only sensors count: a body with no other shape keeps their weight.",
      ].map((rule) => expect.stringContaining(rule)),
    );
  });
});
