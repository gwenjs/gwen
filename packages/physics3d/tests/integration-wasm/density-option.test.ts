/**
 * `density` on the 3D collider composables and the service (#2009): a zone counts with one, a bad
 * one is refused, and one that does nothing is warned in dev. Real WASM.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { useEntityId } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import { useConvexCollider } from "../../src/composables/use-convex-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useHeightfieldCollider } from "../../src/composables/use-heightfield-collider";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import { useMeshCollider } from "../../src/composables/use-mesh-collider";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { usePhysics3D } from "../../src/composables";
import * as actors from "../support/actor-world";

const { codeOf, disposeActorWorlds, openActorWorld, square, thrown } = actors;

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Density = { density?: number };
type Position = { x: number; y: number; z: number };

const CRATE = { w: 1, h: 1, d: 1 };
const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const BALL = { type: "sphere", radius: 0.5 } as const;
const PILL = { type: "capsule", radius: 0.25, halfHeight: 0.25 } as const;
/** The 8 corners of a 1 m cube, `x` metres along x. */
const corners = (x = 0) =>
  new Float32Array(
    [-0.5, 0.5].flatMap((cx) =>
      [-0.5, 0.5].flatMap((y) => [-0.5, 0.5].flatMap((z) => [x + cx, y, z])),
    ),
  );
const HULL = { type: "convex", vertices: corners() } as const;
/** `1e39` is finite, and infinite as the 32-bit float Rust reads. */
const BAD = [-1, Number.NaN, Number.POSITIVE_INFINITY, 1e39];

/** Volume and inertia per kilogram about z of the capsule `PILL`. */
const [R, H] = [PILL.radius, PILL.halfHeight];
const SHAFT = Math.PI * R * R * 2 * H;
const CAPS = (4 / 3) * Math.PI * R ** 3;
const PILL_GYRATION =
  (SHAFT * (H ** 2 / 3 + R ** 2 / 4) + CAPS * (0.4 * R ** 2 + H ** 2 + 0.75 * H * R)) /
  (SHAFT + CAPS);

/** Per composable: its shape as a zone 2 m along x, with its volume and its inertia per kilogram. */
const ZONES: readonly (readonly [string, number, number, (extra: Density) => void])[] = [
  [
    "box",
    1,
    1 / 6,
    (extra) => void useBoxCollider({ ...CRATE, offsetX: 2, sensor: true, ...extra }),
  ],
  [
    "sphere",
    Math.PI / 6,
    0.1,
    (extra) => void useSphereCollider({ radius: 0.5, offsetX: 2, sensor: true, ...extra }),
  ],
  [
    "capsule",
    SHAFT + CAPS,
    PILL_GYRATION,
    (extra) =>
      void useCapsuleCollider({ radius: R, height: 2 * H, offsetX: 2, sensor: true, ...extra }),
  ],
  [
    "convex",
    1,
    1 / 6,
    (extra) => void useConvexCollider({ vertices: corners(2), sensor: true, ...extra }),
  ],
  [
    "compound",
    1,
    1 / 6,
    (extra) =>
      void useCompoundCollider({ shapes: [{ ...BOX, offsetX: 2, sensor: true, ...extra }] }),
  ],
];

/** A spawn of an actor, dynamic of 1 kg by default, 10 m along z from the last one. */
function spawner(
  world: World,
  useBody: (options: { initialPosition: Position }) => unknown = useDynamicBody,
) {
  let z = 0;
  return (shapes: () => void) => {
    const initialPosition = { x: 0, y: 0, z: (z += 10) };
    return world.spawn(() => {
      useBody({ initialPosition });
      shapes();
    });
  };
}

/** Per composable: one solid shape of its own. */
const SOLIDS: readonly ((extra: Density) => void)[] = [
  (extra) => void useBoxCollider({ ...CRATE, ...extra }),
  (extra) => void useSphereCollider({ radius: 0.5, ...extra }),
  (extra) => void useCapsuleCollider({ radius: R, height: 2 * H, ...extra }),
  (extra) => void useConvexCollider({ vertices: corners(), ...extra }),
  (extra) => void useCompoundCollider({ shapes: [{ ...BOX, ...extra }] }),
];

/** A body of the service with no collider. */
function bare(world: World) {
  const id = world.engine.createEntity();
  world.physics.createBody(id);
  return id;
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
  // The step counts a collider added after the build of its body.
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

/** The crate of 1 kg alone, and with a zone of `volume` 2 m along x that counts. */
const ALONE = [1, 6, 0, 0];
function counted(volume: number, gyration: number) {
  const x = (2 * volume) / (1 + volume);
  const inertia = (1 / 6 + x ** 2 + volume * (gyration + (2 - x) ** 2)) / (1 + volume);
  return [1, 1 / inertia, x, 0];
}

const close = (rows: number[][]) => rows.map((row) => row.map((v) => expect.closeTo(v, 2)));

const warned = (world: World) =>
  world.messages("warn").filter((text) => text.includes("[PHYSICS3D:DENSITY_IGNORED]"));

/** In dev, one warning for each of `kinds`, in order, that says what to do. None in production. */
function says(...kinds: string[]) {
  const told = kinds.map((kind): unknown =>
    expect.stringMatching(
      new RegExp(`of a ${kind} collider.*\`mass\`.*\`sensor: true\`.*remove`, "u"),
    ),
  );
  return __GWEN_DEV__ ? told : [];
}

describe("3D density option", () => {
  it("a zone of each composable counts", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    const ids: EntityId[] = [];
    const expected: number[][] = [];
    for (const [, volume, gyration, zone] of ZONES) {
      const densities: Density[] = [{ density: 0.1 }, { density: 5 }, { density: 0 }, {}];
      for (const extra of densities) {
        const both = () => {
          useBoxCollider(CRATE);
          zone(extra);
        };
        ids.push(await spawn(both));
        expected.push(extra.density ? counted(volume, gyration) : ALONE);
      }
    }
    expect(await read(world, ids)).toEqual(close(expected));
  });

  it("a bad zone density is refused", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    const results: unknown[] = [];
    const reason = (error: unknown) => (error instanceof Error ? error.message : "");
    for (const [name, , , zone] of ZONES) {
      for (const density of BAD) {
        const result = await spawn(() => zone({ density })).then(
          () => ["built"],
          (error: unknown) => [codeOf(error), reason(error)],
        );
        results.push([`${name} ${density}`, ...result]);
      }
    }
    expect(results).toEqual(
      ZONES.flatMap(([name]) =>
        BAD.map((density) => [
          `${name} ${density}`,
          "PHYSICS3D:INVALID_COLLIDER",
          expect.stringContaining("the density of a zone is 0 or more"),
        ]),
      ),
    );
  });

  it("actor solid warns", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    await spawn(() => void useBoxCollider({ ...CRATE, density: 2 }));
    await spawn(() => void useSphereCollider({ radius: 0.5, density: 0 }));
    await spawn(() => void useCapsuleCollider({ radius: R, height: 2 * H, density: 2 }));
    await spawn(() => void useConvexCollider({ vertices: corners(), density: 2 }));

    const compound = await openActorWorld(0);
    await spawner(
      compound,
      useDynamicBody,
    )(() => void useCompoundCollider({ shapes: [{ ...BOX, density: 2 }] }));

    // `addCollider` on the body of an actor record.
    const late = await openActorWorld(0);
    const held = await spawner(late)(() => void useBoxCollider(CRATE));
    late.physics.addCollider(held, { shape: HULL, colliderId: 5, density: 2 });

    // A bad number on a solid does nothing either: the actor still spawns.
    const bad = await openActorWorld(0);
    const put = spawner(bad);
    const built: string[] = [];
    for (const setup of [
      () => void useBoxCollider({ ...CRATE, density: Number.NaN }),
      () => void useSphereCollider({ radius: 0.5, density: -1 }),
      () => void useCompoundCollider({ shapes: [{ ...PILL, density: Number.NaN }] }),
      () => void useConvexCollider({ vertices: corners(), density: Number.POSITIVE_INFINITY }),
      () => void useCompoundCollider({ shapes: [{ ...BOX, density: 1e39 }] }),
    ]) {
      built.push(await put(setup).then(() => "built", codeOf));
    }
    const other = await put(() => void useBoxCollider(CRATE));
    const unweighed = { shape: HULL, colliderId: 5, density: Number.NaN };
    const refused = [unweighed, { ...unweighed, colliderId: 6, density: 1e39 }].map((late) =>
      thrown(() => bad.physics.addCollider(other, late)),
    );
    // A compound part of the service too, for the silence of production.
    bad.physics.addCompoundCollider(bare(bad), { shapes: [{ ...BOX, density: 2 }] });

    // A kinematic actor made dynamic: a solid given a `density` weighs as one given none.
    const turned = await openActorWorld(0);
    const ride = spawner(turned, useKinematicBody);
    const weighted: EntityId[] = [];
    const plain: EntityId[] = [];
    for (const solid of SOLIDS) {
      weighted.push(await ride(() => solid({ density: 4 })));
      plain.push(await ride(() => solid({})));
    }
    for (const id of [...weighted, ...plain]) turned.physics.setBodyKind(id, "dynamic");
    const rows = await read(turned, [...weighted, ...plain]);
    expect(rows.slice(0, SOLIDS.length)).toEqual(close(rows.slice(SOLIDS.length)));

    expect([built, refused]).toEqual([Array(5).fill("built"), [undefined, undefined]]);
    expect([warned(world), warned(compound), warned(late), warned(bad)]).toEqual([
      says("box", "sphere", "capsule", "convex"),
      says("box"),
      says("convex"),
      says("box", "sphere", "capsule", "convex"),
    ]);
  });

  it.runIf(__GWEN_DEV__)("mesh and heightfield warn", async () => {
    const mesh = { ...square(), density: 2 };
    const field = { heights: new Float32Array(4), rows: 2, cols: 2, density: 0 };
    const solid = await openActorWorld(0);
    await solid.spawn(() => void useMeshCollider(mesh));
    await solid.spawn(() => void useHeightfieldCollider(field));
    const zone = await openActorWorld(0);
    await zone.spawn(() => void useMeshCollider({ ...mesh, sensor: true }));

    const service = await openActorWorld(0);
    const shape = { type: "mesh", ...square() } as const;
    const id = bare(service);
    service.physics.addCollider(id, { shape, density: 2 });
    const heights = { type: "heightfield", heights: field.heights, rows: 2, cols: 2 } as const;
    service.physics.addCollider(id, { colliderId: 1, shape: heights, density: 2 });
    const served = await openActorWorld(0);
    served.physics.addCollider(bare(served), { shape, isSensor: true, density: 2 });

    expect([warned(solid), warned(zone), warned(service), warned(served)]).toEqual([
      says("mesh", "heightfield"),
      says("mesh"),
      says("mesh", "heightfield"),
      says("mesh"),
    ]);
  });

  it.runIf(__GWEN_DEV__)("service solid warns", async () => {
    const world = await openActorWorld(0);
    const id = bare(world);
    world.physics.addCollider(id, { shape: BOX, density: 2 });
    world.physics.addCollider(id, { colliderId: 1, shape: BALL, density: 0 });
    world.physics.addCollider(id, { colliderId: 2, shape: PILL, density: 2 });

    const parts = await openActorWorld(0);
    parts.physics.addCompoundCollider(bare(parts), {
      shapes: [
        { ...BOX, density: 2 },
        { ...BALL, density: 0 },
        { ...PILL, density: Number.NaN },
      ],
    });

    const listed = await openActorWorld(0);
    const colliders = [{ shape: BOX, density: 2 }];
    listed.physics.createBody(listed.engine.createEntity(), { colliders });

    expect([warned(world), warned(parts), warned(listed)]).toEqual([
      says("box", "sphere", "capsule"),
      says("box", "sphere", "capsule"),
      says("box"),
    ]);
  });

  it.runIf(__GWEN_DEV__)("silent cases, then one solid warns", async () => {
    const world = await openActorWorld(0);
    const spawn = spawner(world);
    // The key is there and its value is `undefined`: no density is given.
    const none: Density = {};
    Object.assign(none, { density: undefined });
    for (const [, , , zone] of ZONES) await spawn(() => zone({ density: 2 }));
    // A preset density, no density, and `density: undefined`.
    await spawn(() => {
      useBoxCollider({ ...CRATE, material: "metal" });
      useSphereCollider({ radius: 0.5, ...none });
      useCapsuleCollider({ radius: R, height: 2 * H });
      useConvexCollider({ vertices: corners(), material: "metal" });
      useCompoundCollider({ shapes: [{ ...BOX, ...none }] });
      useMeshCollider({ ...square(), material: "metal" });
      useHeightfieldCollider({ heights: new Float32Array(4), rows: 2, cols: 2, ...none });
    });
    // A solid convex on a body of `createBody` reads it: by composable and by `addCollider`.
    await world.spawn(() => {
      usePhysics3D().createBody(useEntityId());
      useConvexCollider({ vertices: corners(), density: 2 });
    });
    const served = bare(world);
    world.physics.addCollider(served, { shape: HULL, density: 2 });
    // A zone of the service reads it.
    const zone = { isSensor: true, density: 2 };
    [BOX, BALL, PILL, HULL].forEach((shape, i) =>
      world.physics.addCollider(served, { colliderId: i + 1, shape, ...zone }),
    );
    world.physics.addCompoundCollider(bare(world), { shapes: [{ ...BOX, ...zone }] });
    world.physics.addCollider(bare(world), { shape: BOX, material: "metal" });
    expect(warned(world)).toEqual([]);

    await spawn(() => void useBoxCollider({ ...CRATE, density: 2 }));
    expect(warned(world)).toEqual(says("box"));
  });

  it.runIf(__GWEN_DEV__)("once per engine and kind", async () => {
    const solid = () => void useBoxCollider({ ...CRATE, density: 2 });
    const one = await openActorWorld(0);
    const spawn = spawner(one);
    await spawn(solid);
    await spawn(solid);
    await spawn(() => void useCompoundCollider({ shapes: [{ ...BOX, density: 2 }] }));
    one.physics.addCollider(bare(one), { shape: BOX, density: 2 });
    await spawn(() => void useSphereCollider({ radius: 0.5, density: 2 }));
    const two = await openActorWorld(0);
    await spawner(two)(solid);
    expect([warned(one), warned(two)]).toEqual([says("box", "sphere"), says("box")]);
  });

  it("docs density rule", () => {
    const text = (path: string) =>
      readFileSync(new URL(path, import.meta.url), "utf8").replaceAll(/\s*\n\s*(\*\s*)?/g, " ");
    const composables = text("../../../../docs/physics/physics3d-composables.md");
    const composablesFr = text("../../../../docs/fr/physics/physics3d-composables.md");
    const ruled = [
      composables,
      text("../../../../docs/api/physics3d.md"),
      text("../../../physics-core/src/types.ts"),
      text("../../src/composables/use-convex-collider.ts"),
      text("../../src/types/colliders.ts"),
    ];
    const ruledFr = [composablesFr, text("../../../../docs/fr/api/physics3d.md")];
    const rules = [
      "On an actor, a `density` above 0 only says that the zone counts, for the centre and the " +
        "turn: each shape counts the same per volume. The weight stays the `mass` of the body, " +
        "1 kg with none, so `0.1` and `5` give the same. A zone at 0 changes nothing.",
      "The number is in kg/m³ only for the colliders of the service.",
    ];
    const rulesFr = [
      "Sur un acteur, une `density` au-dessus de 0 dit seulement que la zone compte, pour le " +
        "centre et la rotation : chaque forme compte pareil par unité de volume. Le poids reste " +
        "la `mass` du corps, 1 kg sans valeur, donc `0.1` et `5` donnent le même résultat. Une " +
        "zone à 0 ne change rien.",
      "Le nombre n'est en kg/m³ que pour les colliders du service.",
    ];
    const missing = (pages: string[], wanted: string[]) =>
      pages.map((page) => wanted.filter((rule) => !page.includes(rule)));
    expect([missing(ruled, rules), missing(ruledFr, rulesFr)]).toEqual([
      ruled.map(() => []),
      ruledFr.map(() => []),
    ]);

    expect(composables).toContain("### Give a zone a weight {#zone-weight}");
    expect(composablesFr).toContain("### Donner un poids à une zone {#zone-weight}");
    expect(composables).not.toContain("These composables take no `density`");
    expect(composablesFr).not.toContain("Ces composables n'ont pas de `density`");
    const row = "### PHYSICS3D:DENSITY_IGNORED {#physics3d-density-ignored}";
    expect(text("../../../../docs/api/errors.md")).toContain(row);
    expect(text("../../../../docs/fr/api/errors.md")).toContain(row);
  });
});
