/**
 * A sensor of the 3D service, or of a late collider of an actor, weighs nothing beside a shape
 * that weighs, unless it has a `density` (#2009). Real WASM. Each body is read against the sums of
 * its shapes, or against a twin with no sensor.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { entityIndex, type EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import type { CompoundShapeSpec, Physics3DColliderOptions } from "../../src/types/colliders";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import * as actors from "../support/actor-world";

const { disposeActorWorlds, openActorWorld, thrown, useShape } = actors;

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;

const ALL = 0xffffffff;
const BAD = [-1, Number.NaN, Number.POSITIVE_INFINITY];
const REFUSED = "PHYSICS3D:INVALID_COLLIDER";

/** 1 m wide, as the crate. */
const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const CORNERS = new Float32Array(
  [-0.5, 0.5].flatMap((x) => [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x, y, z]))),
);
const HULL = { type: "convex", vertices: CORNERS } as const;
/** The closed surface of the same cube. */
const INDICES = new Uint32Array(
  [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ].flatMap(([a = 0, b = 0, c = 0, d = 0]) => [a, b, c, a, c, d]),
);
const MESH = { type: "mesh", vertices: CORNERS, indices: INDICES } as const;

/** The crate on a body of 1 kg: speed of 1 N·s, spin of 1 N·m·s, centre x and y. */
const TWIN = [0.5, 3, 0, 0];

/** The crate with a shape of `mass` kg 2 m along x, `gyration` its inertia per kilogram. */
function beside(mass: number, gyration = 1 / 6) {
  const shapes = 1 + mass;
  const x = (2 * mass) / shapes;
  const inertia = 1 / 6 + x ** 2 + mass * (gyration + (2 - x) ** 2);
  return [1 / (shapes + 1), shapes / (inertia * (shapes + 1)), x, 0];
}

/** A shape of `mass` kg alone, 2 m along x. */
const lone = (mass: number, gyration = 1 / 6) => [
  1 / (mass + 1),
  1 / (gyration * (mass + 1)),
  2,
  0,
];

const close = (rows: (number[] | undefined)[]) =>
  rows.map((row) => row?.map((value) => expect.closeTo(value, 2)));

function codeOf(run: () => unknown): unknown {
  const error = thrown(run);
  return typeof error === "object" && error !== null && "code" in error ? error.code : error;
}

/** Bodies made by the service, 10 m along z from each other. */
function service(world: World) {
  const { physics, wasm } = world;
  let z = 0;
  const bare = (kind: "dynamic" | "kinematic" = "dynamic", y = 0) => {
    const id = world.engine.createEntity();
    physics.createBody(id, { kind, initialPosition: { x: 0, y, z: (z += 10) } });
    return id;
  };
  /** A body with `options` as collider 0. */
  const only = (options: Physics3DColliderOptions, kind?: "kinematic", y?: number) => {
    const id = bare(kind, y);
    physics.addCollider(id, options);
    return id;
  };
  /** A body with a 1 m crate. */
  const crate = (kind?: "kinematic", y?: number) => only({ shape: BOX }, kind, y);
  /** A crate with `options` beside it as collider 5. */
  const both = (options: Physics3DColliderOptions) => {
    const id = crate();
    physics.addCollider(id, { colliderId: 5, ...options });
    return id;
  };
  const compound = (id: EntityId, shapes: CompoundShapeSpec[]) => {
    physics.addCompoundCollider(id, { shapes });
    return id;
  };
  /** The raw convex export: `preset` says the density is that of the preset or the default. */
  const rawHull = (id: EntityId, sensor: boolean, density: number, preset: [] | [number] = []) => {
    const at = [entityIndex(id), CORNERS, 2, 0, 0] as const;
    wasm.physics3d_add_convex_collider(...at, sensor, 0.5, 0, density, ALL, ALL, 5, ...preset);
  };
  return { bare, only, crate, both, compound, rawHull };
}

/** One part of the compound buffer: a 1 m box 2 m along x, with `density` in word 4. */
const part = (id: number, density: number, sensor = 1) => [
  ...[0, 0.5, 0.5, 0.5, density, 2, 0, 0],
  ...[sensor, 0.5, 0, id],
];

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
  // The step counts the mass of each collider added since the last one.
  await world.advance(1);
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

/** The raw export of one primitive, 2 m along x, as collider 5. */
type Raw = (wasm: World["wasm"], slot: number, sensor: boolean, density: [] | [number]) => void;

/** `shape` beside a crate: left out, given, refused, and as a solid. */
async function primitiveZone(
  shape: Physics3DColliderOptions["shape"],
  volume: number,
  gyration: number,
  raw: Raw,
) {
  const world = await openActorWorld(0);
  const { physics, wasm } = world;
  const { crate, both } = service(world);
  const zone = { shape, offsetX: 2, isSensor: true };
  const solid = { shape, offsetX: 2 };
  const call = (id: EntityId, density: [] | [number]) => raw(wasm, entityIndex(id), true, density);
  const [old, number, refused] = [crate(), crate(), crate()];
  call(old, []);
  call(number, [2]);
  const codes = BAD.flatMap((density) => [
    codeOf(() => physics.addCollider(refused, { ...zone, colliderId: 5, density })),
    codeOf(() => call(refused, [density])),
  ]);
  // Nothing was inserted: the id is still free.
  const free = codeOf(() => physics.addCollider(refused, { ...zone, colliderId: 5 }));
  const ids = [
    both(zone),
    both({ ...zone, density: 2 }),
    old,
    number,
    refused,
    both({ ...solid, density: 2 }),
    both({ ...solid, density: Number.NaN }),
  ];
  const rows = await read(world, ids);
  const [given, plain] = [beside(2 * volume, gyration), beside(volume, gyration)];
  expect([...codes, free]).toEqual([...Array(6).fill(REFUSED), undefined]);
  expect(rows).toEqual(close([TWIN, given, TWIN, given, TWIN, plain, plain]));
}

describe("3D sensor weight, service and late colliders", () => {
  it("service box zone", async () => {
    await primitiveZone(BOX, 1, 1 / 6, (wasm, slot, sensor, density) => {
      const rest: [] | [number, number] = density.length ? [0, density[0]] : [];
      const at = [slot, 0.5, 0.5, 0.5, 2, 0, 0] as const;
      wasm.physics3d_add_box_collider(...at, sensor, 0.5, 0, ALL, ALL, 5, ...rest);
    });

    const world = await openActorWorld();
    const { bare, crate } = service(world);
    const ground = bare("kinematic", -0.5);
    world.physics.addCollider(ground, { shape: { type: "box", halfX: 5, halfY: 0.5, halfZ: 50 } });
    const id = crate(undefined, 0.6);
    world.physics.addCollider(id, { shape: BOX, offsetX: 1.5, isSensor: true });
    await world.advance(120);
    const state = world.physics.getBodyState(id);
    expect([state?.position.y, state?.rotation.z]).toEqual([
      expect.closeTo(0.5, 1),
      expect.closeTo(0, 2),
    ]);
  });

  it("service sphere zone", async () => {
    const sphere = { type: "sphere", radius: 0.5 } as const;
    await primitiveZone(sphere, Math.PI / 6, 0.1, (wasm, slot, sensor, density) => {
      const rest: [] | [number, number] = density.length ? [0, density[0]] : [];
      const at = [slot, 0.5, 2, 0, 0] as const;
      wasm.physics3d_add_sphere_collider(...at, sensor, 0.5, 0, ALL, ALL, 5, ...rest);
    });
  });

  it("service capsule zone", async () => {
    const [r, h] = [0.25, 0.5];
    const [shaft, caps] = [Math.PI * r * r * 2 * h, (4 / 3) * Math.PI * r ** 3];
    const gyration =
      (shaft * (h ** 2 / 3 + r ** 2 / 4) + caps * (0.4 * r ** 2 + h ** 2 + 0.75 * h * r)) /
      (shaft + caps);
    const capsule = { type: "capsule", radius: r, halfHeight: h } as const;
    await primitiveZone(capsule, shaft + caps, gyration, (wasm, slot, sensor, density) => {
      const rest: [] | [number, number, number] = density.length ? [0, 0, density[0]] : [];
      const at = [slot, r, h, 2, 0, 0] as const;
      wasm.physics3d_add_capsule_collider(...at, sensor, 0.5, 0, ALL, ALL, 5, ...rest);
    });
  });

  it("service convex zone", async () => {
    const world = await openActorWorld(0);
    const { crate, both, rawHull } = service(world);
    const zone = { shape: HULL, offsetX: 2, isSensor: true };
    const solid = { shape: HULL, offsetX: 2 };
    const [old, preset, refused] = [crate(), crate(), crate()];
    rawHull(old, true, 1);
    rawHull(preset, true, 1, [1]);
    const codes = BAD.map((density) =>
      codeOf(() => world.physics.addCollider(refused, { ...zone, colliderId: 5, density })),
    );
    const ids = [
      both(zone),
      both({ ...zone, density: 2 }),
      old,
      preset,
      refused,
      both({ ...solid, density: 2 }),
      both({ ...solid, material: "metal" }),
      both(solid),
    ];
    const rows = await read(world, ids);
    expect(codes).toEqual(Array(3).fill(REFUSED));
    expect(rows).toEqual(
      close([TWIN, beside(2), beside(1), TWIN, TWIN, beside(2), beside(7.8), beside(1)]),
    );
  });

  it("service compound zone", async () => {
    const world = await openActorWorld(0);
    const { bare, crate, both, compound } = service(world);
    const zone = { ...BOX, offsetX: 2, isSensor: true } as const;
    const solid = { ...BOX, offsetX: 2 } as const;
    const add = (id: EntityId, data: number[]) =>
      world.wasm.physics3d_add_compound_collider(entityIndex(id), new Float32Array(data), ALL, ALL);
    const [raw, refused] = [crate(), crate()];
    add(raw, part(5, 2));
    const codes = BAD.flatMap((density) => [
      codeOf(() => compound(refused, [zone, { ...zone, density }])),
      codeOf(() => add(refused, [...part(5, 0), ...part(6, density)])),
    ]);
    // Nothing was inserted: the ids are still free. A solid's number is not read.
    const free = codeOf(() => add(refused, [...part(5, 0), ...part(6, 0)]));
    const ids = [
      compound(crate(), [zone]),
      compound(crate(), [{ ...zone, density: 2 }]),
      compound(crate(), [{ ...zone, density: 0 }]),
      compound(crate(), [{ ...solid, density: 2 }]),
      raw,
      refused,
      compound(bare(), [zone]),
      compound(bare(), [{ ...zone, density: 0 }]),
      compound(bare(), [{ ...zone, density: 2 }]),
      both({ shape: BOX, offsetX: 2, isSensor: true }),
    ];
    const rows = await read(world, ids);
    expect([...codes, free]).toEqual([...Array(6).fill(REFUSED), undefined]);
    expect(rows).toEqual(
      close([
        ...[TWIN, beside(2), TWIN, beside(1), beside(2), TWIN],
        ...[lone(1), lone(1), lone(2), TWIN],
      ]),
    );
  });

  it("service mesh zones", async () => {
    initSync({
      module: readFileSync(new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url)),
    });
    const world = await openActorWorld(0);
    const { only, crate, both } = service(world);
    const zone = { shape: MESH, offsetX: 2, isSensor: true };
    const rebuilt = both(zone);
    world.physics.rebuildMeshCollider(rebuilt, 5, CORNERS, INDICES, {
      offsetX: 2,
      isSensor: true,
    });
    const baked = crate();
    const bytes = new Uint8Array(build_bvh_buffer(CORNERS, INDICES));
    const at = [entityIndex(baked), bytes, 2, 0, 0] as const;
    world.wasm.physics3d_load_bvh_collider(...at, true, 0.5, 0, ALL, ALL, 5);
    // A zone with a density is a shape that weighs.
    const heavy = only(zone);
    const box = { shape: BOX, offsetX: 2, isSensor: true, density: 3 };
    world.physics.addCollider(heavy, { colliderId: 5, ...box });
    const ids = [both(zone), rebuilt, baked, only(zone), both({ shape: MESH, offsetX: 2 }), heavy];
    expect(await read(world, ids)).toEqual(close([TWIN, TWIN, TWIN, lone(1), beside(1), lone(3)]));
  });

  it("preset convex", async () => {
    const world = await openActorWorld(0);
    const { only, both } = service(world);
    const zone = { shape: HULL, offsetX: 2, isSensor: true };
    const metal = { ...zone, material: "metal" };
    const ids = [both(metal), both({ ...metal, isSensor: false }), only(zone), only(metal)];
    expect(await read(world, ids)).toEqual(close([TWIN, beside(7.8), lone(1), lone(7.8)]));
  });

  it("zero density zone", async () => {
    const world = await openActorWorld(0);
    const { bare, only, crate, both, compound } = service(world);
    const box = { shape: BOX, offsetX: 2, isSensor: true, density: 0 };
    const spec = { ...BOX, offsetX: 2, isSensor: true, density: 0 } as const;
    // Beside a zone with a density, a zone at 0 adds nothing.
    const mixed = only(box);
    world.physics.addCollider(mixed, { colliderId: 5, ...box, density: 3 });
    const parts = compound(bare(), [spec, { ...spec, density: 3 }]);
    const ids = [both(box), compound(crate(), [spec]), only(box), compound(bare(), [spec])];
    // A kinematic body has no mass of its own: made dynamic, a zone at 0 is one with none.
    const sphere = { type: "sphere", radius: 0.5 } as const;
    const capsule = { type: "capsule", radius: 0.25, halfHeight: 0.5 } as const;
    const plain = [BOX, sphere, capsule].map((shape) => ({ shape, offsetX: 2, isSensor: true }));
    const none = { ...BOX, offsetX: 2, isSensor: true } as const;
    const zeros = [
      ...plain.map((zone) => only({ ...zone, density: 0 }, "kinematic")),
      compound(bare("kinematic"), [spec]),
    ];
    const twins = [
      ...plain.map((zone) => only(zone, "kinematic")),
      compound(bare("kinematic"), [none]),
    ];
    await world.advance(1);
    for (const id of [...zeros, ...twins]) world.physics.setBodyKind(id, "dynamic");
    await world.advance(1);
    const rows = await read(world, [...ids, mixed, parts, ...twins, ...zeros]);
    const weighed = rows.slice(6, 10);
    // The twin box zone moves: 1 kg, 2 m along x.
    expect(weighed[0]).toEqual(close([[1, 6, 2, 0]])[0]);
    expect(rows).toEqual([
      ...close([TWIN, TWIN, lone(1), lone(1), lone(3), lone(3)]),
      ...close(weighed),
      ...close(weighed),
    ]);
  });

  it("service only zones", async () => {
    const world = await openActorWorld(0);
    const { physics } = world;
    const { bare, only, compound } = service(world);
    const zone = { offsetX: 2, isSensor: true };
    const ids = [
      only({ shape: BOX, ...zone }),
      only({ shape: { type: "sphere", radius: 0.5 }, ...zone }),
      only({ shape: HULL, ...zone }),
      only({ shape: MESH, ...zone }),
      compound(bare(), [{ ...BOX, ...zone }]),
    ];
    const weighed = [lone(1), lone(Math.PI / 6, 0.1), lone(1), lone(1), lone(1)];
    const alone = await read(world, ids);
    for (const id of ids) physics.addCollider(id, { shape: BOX, colliderId: 9 });
    const filled = await read(world, ids);
    for (const id of ids) physics.removeCollider(id, 9);
    const emptied = await read(world, ids);
    expect([alone, filled, emptied]).toEqual([
      close(weighed),
      close(Array(5).fill(TWIN)),
      close(weighed),
    ]);

    const falling = await openActorWorld();
    const id = service(falling).only({ shape: BOX, ...zone });
    await falling.advance(30);
    expect(falling.y(id)).toBeLessThan(-1);
  });

  it("service solid turned zone", async () => {
    const world = await openActorWorld(0);
    const { both, crate } = service(world);
    const compound = () => {
      const id = crate();
      const data = new Float32Array(part(5, 0, 0));
      world.wasm.physics3d_add_compound_collider(entityIndex(id), data, ALL, ALL);
      return id;
    };
    /** One body per solid, its collider 5 beside the crate. */
    const make = () => [
      both({ shape: BOX, offsetX: 2 }),
      both({ shape: BOX, offsetX: 2, density: 2 }),
      both({ shape: HULL, offsetX: 2 }),
      both({ shape: HULL, offsetX: 2, density: 2 }),
      both({ shape: MESH, offsetX: 2 }),
      compound(),
    ];
    const [turned, back] = [make(), make()];
    const set = (id: EntityId, on: boolean) =>
      world.wasm.physics3d_set_collider_sensor(entityIndex(id), 5, on);
    for (const id of turned) set(id, true);
    for (const id of back) {
      set(id, true);
      set(id, false);
    }
    const rows = await read(world, [...turned, ...back]);
    expect(rows).toEqual(
      close([
        // A convex keeps the number it was given.
        ...[TWIN, TWIN, TWIN, beside(2), TWIN, TWIN],
        ...[beside(1), beside(1), beside(1), beside(2), beside(1), beside(1)],
      ]),
    );
  });

  it("service made dynamic", async () => {
    const world = await openActorWorld(0);
    const { crate } = service(world);
    const [zoned, alone, given] = [crate("kinematic"), crate("kinematic"), crate("kinematic")];
    const shape = { type: "box", halfX: 1, halfY: 1, halfZ: 1 } as const;
    world.physics.addCollider(zoned, { shape, offsetX: 1.5, isSensor: true });
    const heavy = { shape: BOX, offsetX: 2, isSensor: true, density: 2 };
    world.physics.addCollider(given, { colliderId: 5, ...heavy });
    await world.advance(1);
    for (const id of [zoned, alone, given]) world.physics.setBodyKind(id, "dynamic");
    await world.advance(1);
    const oneKilo = [1, 6, 0, 0];
    // The crate and a zone of 2 kg, with no mass of the body.
    const threeKilos = [1 / 3, 6 / 19, 4 / 3, 0];
    const rows = await read(world, [zoned, alone, given]);
    expect(rows).toEqual(close([oneKilo, oneKilo, threeKilos]));
  });

  it("actor late zones", async () => {
    const world = await openActorWorld(0);
    let z = 0;
    const spawn = (zones: () => void) => {
      const initialPosition = { x: 0, y: 0, z: (z += 10) };
      return world.spawn(() => {
        useDynamicBody({ initialPosition });
        useConvexCollider({ vertices: CORNERS });
        zones();
      });
    };
    const zoned = await spawn(() => {
      useBoxCollider({ w: 1, h: 1, d: 1, offsetX: 2, sensor: true });
      useShape({ shape: HULL, offsetY: 2, isSensor: true });
    });
    world.physics.addCollider(zoned, { shape: BOX, offsetX: 3, isSensor: true });
    const twin = await spawn(() => {});
    const [late, alone] = await read(world, [zoned, twin]);
    expect([late]).toEqual(close([alone]));
  });

  it("docs service zone rule", () => {
    const text = (path: string) =>
      readFileSync(new URL(path, import.meta.url), "utf8").replaceAll(/\s*\n\s*(\*\s*)?/g, " ");
    const texts = [
      text("../../../../docs/physics/physics3d-composables.md"),
      text("../../../../docs/fr/physics/physics3d-composables.md"),
      text("../../../../docs/api/physics3d.md"),
      text("../../../../docs/fr/api/physics3d.md"),
      text("../../src/types/colliders.ts"),
    ];
    const en =
      "A sensor from the service does the same. To give it a weight on a body of " +
      "`physics.createBody`, set `density` on a box, sphere, capsule, convex or compound sensor, " +
      "a number in kg/m³.";
    const fr =
      "Un capteur du service fait de même. Pour lui donner un poids sur un corps de " +
      "`physics.createBody`, donnez `density` à un capteur boîte, sphère, capsule, convexe ou " +
      "compound, un nombre en kg/m³.";
    expect(texts).toEqual(
      [en, fr, en, fr, "A sensor from the service does the same, unless it has a `density`."].map(
        (rule) => expect.stringContaining(rule),
      ),
    );
    expect(texts.filter((page) => /Still counts|Comptent encore/.test(page))).toEqual([]);
    expect(texts[4]).toContain("Collider density in kg/m³, on a body of the service.");
  });
});
