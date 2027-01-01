/**
 * `face(x, z)` of a 3D hero: real WASM, real `defineActor`, dev and production. With no gravity, a
 * hero moves only when the test moves it. A front is where the +Z of a hero looks.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  definePrefab,
  onReset,
  useActor,
  useEntityId,
  useTransform3D,
} from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { setEntityDormant } from "@gwenjs/core/testing";
import { defineCollisions } from "@gwenjs/physics-core";
import type { EntityId, TransformSample3D } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import {
  useCharacterController,
  type UseCharacterControllerHandle,
} from "../../src/composables/use-character-controller";
import { useSphereCollider } from "../../src/composables/use-sphere-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import type { BodyKind } from "../../src/types/bodies";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Hero = UseCharacterControllerHandle;
type Node = ReturnType<typeof useTransform3D>;
type Vec = readonly [number, number, number];
interface Made {
  readonly hero: Hero;
  readonly id: EntityId;
  readonly node: Node;
}
interface Options {
  readonly at?: Vec;
  /** Radians about y at the spawn: 0 looks along +Z. */
  readonly yaw?: number;
  readonly collider?: () => void;
  /** Runs in the factory, after the collider. */
  readonly inside?: (made: Made) => void;
}

const DT = 1 / 60;
const QUARTER = Math.PI / 2;
const ORIGIN: Vec = [0, 0, 0];
const PLUS_X: Vec = [1, 0, 0];
const MINUS_X: Vec = [-1, 0, 0];
const PLUS_Z: Vec = [0, 0, 1];
const MINUS_Z: Vec = [0, 0, -1];

const capsule = () => useCapsuleCollider({ radius: 0.3, height: 1 });
/** A box 0.4 wide and 2 long: its long side is along its front. */
const longBox = () => useBoxCollider({ w: 0.4, h: 1, d: 2 });
/** A box 2 wide and 0.4 long. */
const wideBox = () => useBoxCollider({ w: 2, h: 1, d: 0.4 });
/** A ball 0.8 ahead of the body. */
const ahead = () => useSphereCollider({ radius: 0.3, offsetZ: 0.8 });

/** `face` of a hero, after an assertion that it exists: a missing method fails on it. */
function face(hero: Hero, x: number, z: number): void {
  expect(typeof hero.face, "face").toBe("function");
  hero.face(x, z);
}

/** Where the +Z of a rotation looks. */
const front = (x: number, y: number, z: number, w: number) => [
  2 * (x * z + w * y),
  2 * (y * z - w * x),
  1 - 2 * (x * x + y * y),
];
const drawn = (node: Node) => {
  const { qx, qy, qz, qw }: TransformSample3D = node.world;
  return front(qx, qy, qz, qw);
};
/** The front of the colliders: that of the body. */
function turned(world: World, id: EntityId) {
  const q = world.physics.getBodyState(id)?.rotation;
  return front(q?.x ?? Number.NaN, q?.y ?? Number.NaN, q?.z ?? Number.NaN, q?.w ?? Number.NaN);
}
function place(world: World, id: EntityId) {
  const at = world.physics.getBodyState(id)?.position;
  return [at?.x ?? Number.NaN, at?.y ?? Number.NaN, at?.z ?? Number.NaN];
}
/** A front or a place, to about a ten thousandth. */
const near = (values: readonly number[]) => values.map((value) => expect.closeTo(value, 4));
/** The node and the colliders both look along `to`. */
function looks(world: World, made: Made, to: readonly number[], label = ""): void {
  expect(drawn(made.node), `node ${label}`).toEqual(near(to));
  expect(turned(world, made.id), `colliders ${label}`).toEqual(near(to));
}
const along = (yaw: number) => [Math.sin(yaw), 0, Math.cos(yaw)];
const yawTo = (node: Node, yaw: number) =>
  node.setRotation(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));

/** The factory of a hero, and what it made. */
function heroSetup(options: Options = {}) {
  const { at = ORIGIN, yaw = 0, collider = capsule, inside } = options;
  let made: Made | undefined;
  const setup = (): void => {
    const node = useTransform3D();
    node.setPosition(...at);
    yawTo(node, yaw);
    const hero = useCharacterController();
    collider();
    made = { hero, id: useEntityId(), node };
    inside?.(made);
  };
  const get = (): Made => {
    if (made === undefined) throw new Error("no hero");
    return made;
  };
  return { setup, get };
}

async function spawnHero(world: World, options?: Options): Promise<Made> {
  const { setup, get } = heroSetup(options);
  await world.spawn(setup);
  return get();
}

interface Solid {
  readonly kind?: BodyKind;
  readonly sensor?: boolean;
  readonly group?: ReturnType<typeof defineCollisions>[string];
}

/** A box of the service, by its half sizes. */
function box(world: World, at: Vec, half: Vec, { kind = "fixed", sensor, group }: Solid = {}) {
  const id = world.engine.createEntity();
  const [x, y, z] = at;
  const [halfX, halfY, halfZ] = half;
  world.physics.createBody(id, { kind, initialPosition: { x, y, z } });
  world.physics.addCollider(id, {
    shape: { type: "box", halfX, halfY, halfZ },
    ...(sensor === undefined ? {} : { isSensor: sensor }),
    ...(group === undefined ? {} : { group }),
  });
  return id;
}

/** A wall 0.1 thick across `way`, its middle `far` from the origin. */
function wall(world: World, way: Vec, far: number, solid?: Solid) {
  const [x, , z] = way;
  const half: Vec = x === 0 ? [3, 2, 0.05] : [0.05, 2, 3];
  return box(world, [x * far, 0, z * far], half, solid);
}

/** `frames` of a game that moves the hero at `(x, z)` metres a second. */
async function walk(world: World, hero: Hero, frames: number, x: number, z: number) {
  for (let frame = 0; frame < frames; frame += 1) {
    hero.move({ x, y: 0, z }, DT);
    await world.advance(1);
  }
}

const At = definePrefab([], { init: (_: void, set) => set.at3d(0, 0, 0) });

/** Spawns an actor at `at` under `parent`, with the body `setup` gives it. */
async function spawnUnder(world: World, at: Vec, setup: () => void, parent?: EntityId) {
  const def = defineActor(At, () => {
    setup();
    return {};
  });
  await world.engine.use(def._plugin);
  const local: [number, number, number] = [...at];
  world.engine.run(() =>
    useActor(def).spawn(undefined, {
      at: local,
      ...(parent === undefined ? {} : { parent: { entityId: parent } }),
    }),
  );
}

describe("hero.face 3D", () => {
  it("the node looks along +X and stays so", async () => {
    const ends: number[][] = [];
    for (const order of ["alone", "face first", "move first"] as const) {
      const world = await openActorWorld(0);
      // A floor whose top is at y 0: the capsule rests 0.82 over it.
      box(world, [0, -0.5, 0], [30, 0.5, 30]);
      await world.advance(1);
      const made = await spawnHero(world, { at: [0, 0.82, 0] });
      const move = () => made.hero.move({ x: 0, y: -1, z: 3 }, DT);
      if (order === "move first") move();
      face(made.hero, 1, 0);
      if (order === "face first") move();
      await world.advance(1);
      looks(world, made, PLUS_X, `${order}, step 1`);
      for (let step = 1; step < 60; step += 1) {
        if (order !== "alone") move();
        await world.advance(1);
      }
      looks(world, made, PLUS_X, `${order}, step 60`);
      ends.push(place(world, made.id));
    }
    const [alone, first, last] = ends;
    expect(alone?.[2]).toBeCloseTo(0, 4);
    expect(first?.[2], "the move is kept").toBeCloseTo(3, 1);
    expect(last).toEqual(near(first ?? []));

    const world = await openActorWorld(0);
    const one = await spawnHero(world, { at: [-5, 0, 0] });
    const other = await spawnHero(world, { at: [5, 0, 0] });
    face(one.hero, 1, 0);
    // Any length does.
    face(other.hero, -250, 0);
    await world.advance(1);
    looks(world, one, PLUS_X, "one");
    looks(world, other, MINUS_X, "the other");

    // Under a turned parent, `(x, z)` is a world direction.
    let holder: { id: EntityId; node: Node } | undefined;
    await spawnUnder(world, [10, 0, 0], () => {
      holder = { id: useEntityId(), node: useTransform3D() };
    });
    if (holder === undefined) throw new Error("no holder");
    yawTo(holder.node, 1.1);
    const child = heroSetup();
    await spawnUnder(world, ORIGIN, child.setup, holder.id);
    face(child.get().hero, 1, 0);
    await world.advance(1);
    looks(world, child.get(), PLUS_X, "under a parent");
  });

  it("a long box is stopped at its turned size", async () => {
    const world = await openActorWorld(0);
    wall(world, PLUS_X, 3.05);
    await world.advance(1);
    const made = await spawnHero(world, { collider: longBox });
    face(made.hero, 1, 0);
    await world.advance(1);
    await walk(world, made.hero, 90, 3, 0);
    // The wall starts at 3: half of the length, 1, and the skin, 0.02, before it.
    expect(place(world, made.id)[0]).toBeCloseTo(1.98, 2);
  });

  it("face(0, 0) keeps the last direction", async () => {
    const world = await openActorWorld(0);
    const made = await spawnHero(world, { yaw: 2.5 });
    for (const [x, z] of [
      [0, 0],
      [-0, -0],
      [0, -0],
      [-0, 0],
    ] as const) {
      face(made.hero, x, z);
      await world.advance(1);
      looks(world, made, along(2.5), `before any face, ${Object.is(x, -0)} ${Object.is(z, -0)}`);
    }
    face(made.hero, 1, 0);
    // A wish that waits stays too.
    face(made.hero, 0, 0);
    await world.advance(1);
    looks(world, made, PLUS_X, "in the same frame");
    for (const [x, z] of [
      [0, 0],
      [-0, -0],
      [0, -0],
    ] as const) {
      face(made.hero, x, z);
      await world.advance(1);
      looks(world, made, PLUS_X, "after a face");
    }
  });

  it("a turn beside a wall stays on its side", async () => {
    for (const way of [PLUS_X, MINUS_X, PLUS_Z, MINUS_Z]) {
      const [x, , z] = way;
      // The long box turns into a wall 0.5 to 0.6 away; the ball ahead turns across one at 0.8.
      const cases = [
        {
          collider: x === 0 ? wideBox : longBox,
          yaw: 0,
          wanted: x === 0 ? PLUS_X : way,
          far: 0.55,
        },
        { collider: ahead, yaw: Math.atan2(-x, -z), wanted: way, far: 0.8 },
      ];
      for (const { collider, yaw, wanted, far } of cases) {
        const label = `wall ${x} ${z}, ${far}`;
        const world = await openActorWorld(0);
        wall(world, way, far);
        const made = await spawnHero(world, { collider, yaw });
        await world.advance(1);
        face(made.hero, wanted[0], wanted[2]);
        await world.advance(10);
        looks(world, made, along(yaw), `${label}, beside`);
        expect(place(world, made.id), label).toEqual(near(ORIGIN));
        // The wish waits: it is made once the hero steps away.
        await walk(world, made.hero, 30, -3 * x, -3 * z);
        looks(world, made, wanted, `${label}, away`);
        // 30 frames at 3 m/s, less the one a move can lose from flush against the wall.
        const [px = 0, , pz = 0] = place(world, made.id);
        expect(-(px * x + pz * z), label).toBeGreaterThan(1.4);
      }
    }
  });

  it("a new wall holds the turn", async () => {
    // Before any step: nothing has seen the wall yet.
    const first = await openActorWorld(0);
    wall(first, PLUS_X, 0.55);
    const early = await spawnHero(first, { collider: longBox });
    face(early.hero, 1, 0);
    await first.advance(1);
    looks(first, early, PLUS_Z, "before any step");

    const world = await openActorWorld(0);
    const late = await spawnHero(world, { collider: longBox });
    await world.advance(3);
    wall(world, PLUS_X, 0.55, { kind: "kinematic" });
    face(late.hero, 1, 0);
    await world.advance(1);
    looks(world, late, PLUS_Z, "a wall of this frame");

    // A wall that stood far, moved beside the hero in this frame.
    const third = await openActorWorld(0);
    const moved = wall(third, PLUS_X, 20);
    const last = await spawnHero(third, { collider: longBox });
    await third.advance(3);
    third.physics.setBodyState(moved, { position: { x: 0.55, y: 0, z: 0 } });
    face(last.hero, 1, 0);
    await third.advance(1);
    looks(third, last, PLUS_Z, "a wall moved in this frame");
    // The wish waits, it is not lost: with the wall gone, the next step turns the hero.
    third.physics.setBodyState(moved, { position: { x: 20, y: 0, z: 0 } });
    await third.advance(1);
    looks(third, last, PLUS_X, "the wall gone");
  });

  it("a hero on a moving lift turns at once", async () => {
    // Down faster than the skin per step, and up: the lift is a solid the hero stands on.
    for (const speed of [-2, -3, 2]) {
      const world = await openActorWorld(0);
      let rising = 0;
      let lift: EntityId | undefined;
      await world.spawn(() => {
        lift = useEntityId();
        const body = useKinematicBody();
        useBoxCollider({ w: 4, h: 0.5, d: 4 });
        onUpdate(() => body.setVelocity(0, rising, 0));
      });
      // The box rests on the top of the lift, by the skin.
      const made = await spawnHero(world, { at: [0, 0.77, 0], collider: longBox });
      const ride = async (steps: number) => {
        for (let step = 0; step < steps; step += 1) {
          made.hero.move({ x: 0, y: -3, z: 0 }, DT);
          await world.advance(1);
        }
      };
      await ride(3);
      rising = speed;
      await ride(20);
      expect(made.hero.groundEntity, `lift ${speed}`).toBe(lift);
      face(made.hero, 1, 0);
      await ride(1);
      looks(world, made, PLUS_X, `lift ${speed}`);
    }
  });

  it("of two heroes that turn into each other, one waits", async () => {
    // Apart as they look now, and 0.8 into each other if both turned.
    const world = await openActorWorld(0);
    const left = await spawnHero(world, { at: [-0.6, 0, 0], collider: longBox });
    const right = await spawnHero(world, { at: [0.6, 0, 0], collider: longBox });
    await world.advance(1);
    face(left.hero, 1, 0);
    face(right.hero, 1, 0);
    const turnedHeroes = () =>
      [left, right].filter((made) => Math.abs(turned(world, made.id)[0] ?? 0) > 0.5).length;
    await world.advance(1);
    expect(turnedHeroes(), "in the step of the wish").toBe(1);
    await world.advance(5);
    expect(turnedHeroes(), "later").toBe(1);
  });

  it("only new solids hold a turn", async () => {
    const groups = defineCollisions({ hero: ["wall"], wall: [], ghost: [] });
    const grouped = () => useBoxCollider({ w: 0.4, h: 1, d: 2, group: groups.hero });
    const beside: Vec = [0.55, 0, 0];
    const thin: Vec = [0.05, 2, 3];
    const cases: readonly (readonly [string, boolean, (world: World) => unknown])[] = [
      ["a static wall", false, (world) => box(world, beside, thin, { group: groups.wall })],
      [
        "a kinematic wall",
        false,
        (world) => box(world, beside, thin, { kind: "kinematic", group: groups.wall }),
      ],
      ["a sensor", true, (world) => box(world, beside, thin, { sensor: true })],
      ["a dynamic body", true, (world) => box(world, beside, thin, { kind: "dynamic" })],
      ["an excluded group", true, (world) => box(world, beside, thin, { group: groups.ghost })],
      // Overlapped before the turn, and after it: inside the box, and through its side.
      ["a solid inside", true, (world) => box(world, ORIGIN, [0.05, 0.05, 0.05])],
      ["a solid across", true, (world) => box(world, [0.15, 0, 0], thin)],
      [
        "a dormant wall",
        true,
        async (world) => {
          // An actor: only an entity with a component can be dormant.
          const id = await world.spawn(() => {
            useTransform3D().setPosition(...beside);
            useStaticBody();
            useBoxCollider({ w: 0.1, h: 4, d: 6 });
          });
          expect(setEntityDormant(world.handle.engine, id, true)).toBe(true);
        },
      ],
    ];
    for (const [label, turns, put] of cases) {
      const world = await openActorWorld(0);
      await put(world);
      const made = await spawnHero(world, { collider: grouped });
      face(made.hero, 1, 0);
      await world.advance(1);
      looks(world, made, turns ? PLUS_X : PLUS_Z, label);
    }
  });

  it("teleport, pool and pause", async () => {
    const world = await openActorWorld(0);
    const stop = wall(world, PLUS_X, 0.55);
    const made = await spawnHero(world, { collider: longBox });
    face(made.hero, 1, 0);
    await world.advance(1);
    looks(world, made, PLUS_Z, "held");
    made.hero.teleport(0, 0, 10);
    await world.advance(2);
    looks(world, made, PLUS_Z, "a teleport drops a wish that waits");
    face(made.hero, -1, 0);
    made.hero.teleport(0, 0, 20);
    await world.advance(2);
    looks(world, made, PLUS_Z, "a teleport drops a wish of its frame");

    // A pause applies nothing and keeps the wish.
    face(made.hero, -1, 0);
    world.physics.step(0);
    expect(turned(world, made.id), "paused").toEqual(near(PLUS_Z));
    await world.advance(1);
    looks(world, made, MINUS_X, "after the pause");

    face(made.hero, 0, -1);
    expect(setEntityDormant(world.handle.engine, made.id, true)).toBe(true);
    await world.advance(1);
    expect(setEntityDormant(world.handle.engine, made.id, false)).toBe(true);
    await world.advance(1);
    looks(world, made, MINUS_X, "dormancy drops the wish");

    // A pool of one actor: the wish of a life is not that of the next one.
    for (const held of [true, false]) {
      const blocked = wall(world, PLUS_X, 0.55);
      const { setup, get } = heroSetup({ collider: longBox });
      const pool = await world.pooled(setup);
      pool.acquire();
      const first = get();
      await world.advance(1);
      if (!held) world.physics.removeBody(blocked);
      face(first.hero, 1, 0);
      if (held) await world.advance(1);
      pool.release(first.id);
      if (held) world.physics.removeBody(blocked);
      await world.advance(1);
      pool.acquire();
      await world.advance(2);
      looks(world, get(), PLUS_Z, `a new life, held ${held}`);
      pool.release(get().id);
      await world.advance(1);
    }
    world.physics.removeBody(stop);
  });

  it("a face at spawn and reuse survives", async () => {
    const world = await openActorWorld(0);
    const probe = await spawnHero(world, { at: [-20, 0, 0] });
    face(probe.hero, 1, 0);

    const spawned = await spawnHero(world, { inside: ({ hero }) => hero.face(1, 0) });
    await world.advance(1);
    looks(world, spawned, PLUS_X, "in the factory");

    const { setup, get } = heroSetup({
      at: [20, 0, 0],
      inside: ({ hero, node }) =>
        onReset(() => {
          yawTo(node, 0);
          hero.face(1, 0);
        }),
    });
    const pool = await world.pooled(setup);
    pool.acquire();
    await world.advance(1);
    pool.release(get().id);
    await world.advance(1);
    pool.acquire();
    await world.advance(1);
    looks(world, get(), PLUS_X, "in onReset");
  });

  it("a non-finite number is refused", async () => {
    const world = await openActorWorld(0);
    const made = await spawnHero(world, { yaw: QUARTER });
    const refused = () => {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        for (const [x, z] of [
          [bad, 1],
          [1, bad],
        ] as const) {
          expect(codeOf(thrown(() => face(made.hero, x, z))), `${x} ${z}`).toBe(
            "PHYSICS3D:INVALID_QUERY",
          );
        }
      }
    };
    refused();
    await world.advance(1);
    looks(world, made, PLUS_X, "no wish");
    // The wish that waits stays as it was.
    face(made.hero, 0, -1);
    refused();
    await world.advance(1);
    looks(world, made, MINUS_Z, "a wish");
  });
});
