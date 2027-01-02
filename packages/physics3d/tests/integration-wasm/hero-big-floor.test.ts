/**
 * 3D heroes on big floors, a stair and a slope: real WASM, real `defineActor`, dev and production.
 * The box hero is 0.8 x 2 x 0.8 m, so it rests at y 1.02: its half height and its skin.
 * The capsule hero has a radius of 0.3 m and a height of 1 m, so it rests at y 0.82.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useMeshCollider } from "../../src/composables/use-mesh-collider";
import { useStaticBody } from "../../src/composables/use-static-body";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

/** Step height and snap distance: neither, each alone, and both. */
const CASES = [
  { stepHeight: 0, snapToGround: 0 },
  { stepHeight: 0.35, snapToGround: 0 },
  { stepHeight: 0, snapToGround: 0.2 },
  { stepHeight: 0.35, snapToGround: 0.2 },
];

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** The shape of a hero, the height they start at and the one they rest at on a floor at 0. */
type HeroShape = { collide: () => void; start: number; rest: number };
const BOX = {
  collide: () => useBoxCollider({ w: 0.8, h: 2, d: 0.8 }),
  start: 1.5,
  rest: 1.02,
};
const CAPSULE = {
  collide: () => useCapsuleCollider({ radius: 0.3, height: 1 }),
  start: 1.3,
  rest: 0.82,
};

/** Spawns a still box of `size`, its centre at `(x, y, 0)`. */
function block(world: World, x: number, y: number, size: Parameters<typeof useBoxCollider>[0]) {
  return world.spawn(() => {
    useTransform3D().setPosition(x, y, 0);
    useStaticBody();
    useBoxCollider(size);
  });
}

/** Spawns a hero who walks along x at `speed`, with gravity added at each picture, on the ground too. */
function walker(
  world: World,
  collide: () => void,
  options: (typeof CASES)[number] | undefined,
  { x, y, speed }: { x: number; y: number; speed: number },
) {
  return world.spawn(() => {
    useTransform3D().setPosition(x, y, 0);
    const controller = useCharacterController(options);
    collide();
    const velocity = { x: speed, y: 0, z: 0 };
    onUpdate((dt) => {
      velocity.y = controller.grounded ? -20 * dt : velocity.y - 20 * dt;
      controller.move(velocity, dt);
    });
  });
}

/** Where the hero is after some pictures on a box floor of half size `half`, its top at 0. */
async function heightAfter(
  options: (typeof CASES)[number] | undefined,
  {
    hero = BOX,
    half = 50,
    start = hero.start,
    pictures = 60,
  }: { hero?: HeroShape; half?: number; start?: number; pictures?: number } = {},
): Promise<number> {
  const world = await openActorWorld(-10, 60);
  await block(world, 0, -0.5, { w: half * 2, h: 1, d: half * 2 });
  await world.advance(1);
  // It starts off its rest height: a hero that does not move fails too.
  const id = await walker(world, hero.collide, options, {
    x: 0,
    y: start,
    speed: 0,
  });
  await world.advance(pictures);
  return world.physics.getBodyState(id)?.position.y ?? Number.NaN;
}

/** Box floors and start heights that sank a capsule hero with default options: `[half, start]`. */
const SINKS = [
  [10.1, 0.9],
  [10.1, 1.5],
  [10.1, 2.55],
  [200, 0.9],
  [200, 1.2],
  [200, 2.25],
] as const;

/** The half sizes of a box floor a hero rests on, in metres. */
const HALVES = [1, 1.5, 2, 2.25, 3, 4.5, 4.99, 5, 6, 8, 9, 9.9, 10, 10.1, 20, 50, 200, 500];

/** The 20 degree slope, and the two starts along it that sank a capsule hero. */
const LEAN = (20 * Math.PI) / 180;
const LEAN_STARTS = [4, 8];

/** Two seconds up a ground of two triangles of half size 50 m that leans by {@link LEAN}. */
async function slopeWalk(start: number): Promise<{ deepest: number; way: number }> {
  const world = await openActorWorld(-10, 60);
  const at = (x: number, z: number) => [x * 50 * Math.cos(LEAN), x * 50 * Math.sin(LEAN), z * 50];
  const vertices = new Float32Array([at(-1, -1), at(-1, 1), at(1, -1), at(1, 1)].flat());
  await world.spawn(() => {
    useStaticBody();
    useMeshCollider({ vertices, indices: new Uint32Array([0, 1, 2, 1, 3, 2]) });
  });
  await world.advance(1);
  // From near the middle of the mesh, its round bottom about 0.2 m over the skin.
  const from = -1.9 + 0.39 * start;
  const up = CAPSULE.rest / Math.cos(LEAN) + 0.6 * Math.sin(LEAN) + from * Math.tan(LEAN);
  const id = await world.spawn(() => {
    useTransform3D().setPosition(from, up, 0);
    const controller = useCharacterController();
    CAPSULE.collide();
    onUpdate((dt) => {
      controller.move({ x: 0.7, y: -3, z: 0.31 }, dt);
    });
  });
  let deepest = 0;
  let way = 0;
  for (let picture = 0; picture < 120; picture += 1) {
    await world.advance(1);
    const { x = Number.NaN, y = Number.NaN } = world.physics.getBodyState(id)?.position ?? {};
    // The first third of a second settles the hero.
    if (picture < 20) continue;
    // Under their skin: 0.32 m from the slope to the centre of the round bottom, 0.5 m down.
    const over = -x * Math.sin(LEAN) + (y - 0.5) * Math.cos(LEAN);
    deepest = Math.max(deepest, 0.32 - over);
    way = x - from;
  }
  return { deepest, way };
}

describe("a big floor in 3D", () => {
  it("a box hero stays on a floor of 100 m", async () => {
    const off: { options: (typeof CASES)[number]; y: number }[] = [];
    for (const options of CASES) {
      const y = await heightAfter(options);
      // Negated, so a height that is not a number fails the case too.
      if (!(Math.abs(y - 1.02) <= 0.01)) off.push({ options, y });
      await disposeActorWorlds();
    }
    expect(off).toEqual([]);
  });

  it("a capsule hero stays on a box floor", async () => {
    const off: { half: number; start: number; y: number }[] = [];
    for (const [half, start] of SINKS) {
      const y = await heightAfter(undefined, {
        hero: CAPSULE,
        half,
        start,
        pictures: 180,
      });
      if (!(Math.abs(y - CAPSULE.rest) <= 0.02)) off.push({ half, start, y });
      await disposeActorWorlds();
    }
    expect(off).toEqual([]);
  });

  // The box hero is a guard: without the exact casts, only the capsule sinks, at a snap of 0.2 m.
  for (const [name, hero] of [
    ["capsule", CAPSULE],
    ["box", BOX],
  ] as const) {
    for (const options of CASES) {
      const { stepHeight, snapToGround } = options;
      it(`a ${name} hero rests on each box floor size, step ${stepHeight} m, snap ${snapToGround} m`, async () => {
        const off: { half: number; y: number }[] = [];
        for (const half of HALVES) {
          const y = await heightAfter(options, { hero, half });
          if (!(Math.abs(y - hero.rest) <= 0.01)) off.push({ half, y });
          await disposeActorWorlds();
        }
        expect(off).toEqual([]);
      });
    }
  }

  it("a capsule hero climbs a stair", async () => {
    const world = await openActorWorld(-10, 60);
    await block(world, 0, -0.5, { w: 16, h: 1, d: 16 });
    // Five steps 0.3 m high and 0.3 m deep from x 1, the last one long enough to stand on.
    for (let step = 0; step < 5; step += 1) {
      const from = 1 + 0.3 * step;
      const to = step === 4 ? 9 : from + 0.3;
      const high = 0.3 * (step + 1);
      await block(world, (from + to) / 2, high / 2, {
        w: to - from,
        h: high,
        d: 10,
      });
    }
    await world.advance(1);
    const id = await walker(world, CAPSULE.collide, undefined, {
      x: 0.6,
      y: CAPSULE.rest,
      speed: 1,
    });
    await world.advance(150);
    const { x = Number.NaN, y = Number.NaN } = world.physics.getBodyState(id)?.position ?? {};
    expect(y).toBeCloseTo(CAPSULE.rest + 1.5, 2);
    expect(x).toBeGreaterThan(2.2);
  });

  it("a capsule hero walks up a slope made of triangles", async () => {
    const off: { start: number; deepest: number; way: number }[] = [];
    for (const start of LEAN_STARTS) {
      const { deepest, way } = await slopeWalk(start);
      // Half of the 1.4 m that 2 s at 0.7 m/s go.
      if (!(deepest <= 0.01 && way > 0.66)) off.push({ start, deepest, way });
      await disposeActorWorlds();
    }
    expect(off).toEqual([]);
  });
});
