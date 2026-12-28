/**
 * A 3D hero on a kinematic lift that goes down: real WASM, real `defineActor`, dev and production.
 * The hero is a capsule of radius 0.3 and height 1. The gap is its bottom minus the top of what is
 * under it, read after a step. The hole is what a lift falls in one frame: speed x dt.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import type { CharacterControllerOpts } from "../../src/types/joints";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

type World = Awaited<ReturnType<typeof openActorWorld>>;
type Hero = ReturnType<typeof useCharacterController>;

/** Hero bottom under its centre. */
const HALF = 0.8;
const SKIN = 0.02;
/** How far Rapier looks for `grounded`: the skin and 0.05 more. */
const REACH = 0.07;
const TOL = 0.005;
/** The step of a lift: how high it is over the top, and where its face is from the lift centre. */
const STEP = { high: 0.3, face: 1 };
const ZERO = { x: 0, y: 0, z: 0 };

/**
 * A kinematic box 4 m wide and `thick` high, centred at `(x, 0)`, driven by `speed`.
 * With `step`, a second box of the same body stands {@link STEP} over its top.
 */
async function platform(world: World, x = 0, thick = 0.5, step = false) {
  const speed = { x: 0, y: 0 };
  let id: EntityId | undefined;
  await world.spawn(() => {
    useTransform3D().setPosition(x, 0, 0);
    id = useEntityId();
    const body = useKinematicBody();
    useBoxCollider({ w: 4, h: thick, d: 4 });
    if (step) {
      const offsetY = (thick + STEP.high) / 2;
      useBoxCollider({ w: 4, h: STEP.high, d: 4, offsetX: STEP.face + 2, offsetY });
    }
    onUpdate(() => body.setVelocity(speed.x, speed.y, 0));
  });
  if (id === undefined) throw new Error("no platform");
  return { id, speed, half: thick / 2 };
}

/**
 * A hero at `(0, y)` with the loop of the guide while `drive.on`. `drive.jump` asks one jump,
 * `drive.walk` is its speed along x.
 */
async function spawnHero(world: World, y: number, options?: CharacterControllerOpts) {
  const drive = { on: false, jump: false, walk: 0 };
  let hero: Hero | undefined;
  let id: EntityId | undefined;
  await world.spawn(() => {
    useTransform3D().setPosition(0, y, 0);
    id = useEntityId();
    const made = useCharacterController(options);
    useCapsuleCollider({ radius: 0.3, height: 1 });
    hero = made;
    const velocity = { x: 0, y: 0, z: 0 };
    onUpdate((dt) => {
      if (!drive.on) return;
      velocity.x = drive.walk;
      velocity.y = made.grounded ? (drive.jump ? 5 : 0) : velocity.y - 20 * dt;
      drive.jump = false;
      made.move(velocity, dt);
    });
  });
  if (hero === undefined || id === undefined) throw new Error("no hero");
  return { hero, id, drive };
}

function position(world: World, id: EntityId) {
  const at = world.physics.getBodyState(id)?.position;
  if (at === undefined) throw new Error("no body");
  return at;
}

interface Ride {
  fps: number;
  thick?: number;
  step?: boolean;
  options?: CharacterControllerOpts;
}

/** A hero that rests on a still lift, and a way to run frames at a lift speed. */
async function ride({ fps, thick, step, options }: Ride) {
  const world = await openActorWorld(-10, fps);
  const lift = await platform(world, 0, thick, step);
  await world.advance(1);
  const { hero, id, drive } = await spawnHero(world, lift.half + HALF + SKIN, options);
  drive.on = true;
  await world.advance(5);
  expect([hero.grounded, hero.groundEntity], "rests on the lift").toEqual([true, lift.id]);
  const from = position(world, id).x - position(world, lift.id).x;
  /** `frames` with the lift at `speed` (negative y goes down): what each one reads. */
  const run = async (frames: number, y: number, x = 0) => {
    [lift.speed.x, lift.speed.y] = [x, y];
    const read: { ground: EntityId | null; gap: number; fell: number; drift: number }[] = [];
    for (let frame = 0; frame < frames; frame += 1) {
      const before = position(world, lift.id).y;
      await world.advance(1);
      const under = position(world, lift.id);
      const at = position(world, id);
      read.push({
        ground: hero.grounded ? hero.groundEntity : null,
        gap: at.y - HALF - (under.y + lift.half),
        fell: before - under.y,
        drift: at.x - under.x - from,
      });
    }
    return read;
  };
  return { world, lift, hero, id, drive, run };
}

type Frames = Awaited<ReturnType<Awaited<ReturnType<typeof ride>>["run"]>>;

/** The frames that are not grounded on `lift`. */
const offLift = (frames: Frames, lift: EntityId) =>
  frames.flatMap((frame, i) => (frame.ground === lift ? [] : [i]));

/** The frames whose gap leaves `[low, high]`, from frame `from`. */
const outside = (frames: Frames, from: number, low: number, high = low) =>
  frames.flatMap(({ gap }, i) =>
    i < from || (gap >= low - TOL && gap <= high + TOL) ? [] : [{ frame: i, gap }],
  );

/** The first frame where the lift y changed. */
function firstFall(frames: Frames): number {
  const first = frames.findIndex((frame) => frame.fell > 1e-6);
  expect(first, "the lift goes down").toBeGreaterThanOrEqual(0);
  return first;
}

/** Grounded on the lift at every frame, and at the skin from the frame after its first fall. */
function staysAtSkin(frames: Frames, lift: EntityId, hole: number, seen: string): void {
  const first = firstFall(frames);
  expect(offLift(frames, lift), `grounded ${seen}`).toEqual([]);
  expect(outside(frames.slice(0, first + 1), first, SKIN, SKIN + hole), `first ${seen}`).toEqual(
    [],
  );
  expect(outside(frames, first + 1, SKIN), `gap ${seen}`).toEqual([]);
}

/** Grounded on the lift at every frame, one hole and the skin over it from its first fall. */
function keepsGap(frames: Frames, lift: EntityId, hole: number, seen: string): void {
  const first = firstFall(frames);
  expect(offLift(frames, lift), `grounded ${seen}`).toEqual([]);
  expect(outside(frames, first, SKIN + hole), `gap ${seen}`).toEqual([]);
}

/** What `grounded` reads after a move of zero with the hero `gap` over the top of `under`. */
function looks(world: World, hero: Hero, under: { id: EntityId; half: number }, gap: number) {
  const at = position(world, under.id);
  hero.teleport(at.x, at.y + under.half + HALF + gap, 0);
  hero.move(ZERO, 1 / 60);
  return hero.grounded;
}

/** A jump from `start`: how high it goes, and what `grounded` reads over its first 20 frames. */
async function jump(world: World, hero: Hero, id: EntityId, drive: { jump: boolean }) {
  const start = position(world, id).y;
  drive.jump = true;
  let top = start;
  const grounded: boolean[] = [];
  for (let frame = 0; frame < 40; frame += 1) {
    await world.advance(1);
    if (frame < 20) grounded.push(hero.grounded);
    top = Math.max(top, position(world, id).y);
  }
  return { rise: top - start, grounded };
}

const AIR = Array.from({ length: 20 }, () => false);

describe("a 3D hero on a lift that goes down", () => {
  it("stays on a lift going down at 1, 3 and 5 m/s, at 30 and 60 fps", async () => {
    for (const fps of [30, 60]) {
      for (const speed of [1, 3, 5]) {
        const { lift, run } = await ride({ fps });
        staysAtSkin(await run(60, -speed), lift.id, speed / fps, `${speed} m/s ${fps} fps`);
      }
    }
  });

  it("stays on a thin lift going down", async () => {
    const { lift, run } = await ride({ fps: 30, thick: 0.1 });
    staysAtSkin(await run(60, -5), lift.id, 5 / 30, "thin");
  });

  it("stays on a lift that stops, then goes on", async () => {
    for (const fps of [30, 60]) {
      const hole = 5 / fps;
      const { lift, run } = await ride({ fps });
      const frames = [...(await run(20, -5)), ...(await run(20, 0)), ...(await run(20, -5))];
      expect(offLift(frames, lift.id), `grounded ${fps}`).toEqual([]);

      const moving = frames.map((frame) => frame.fell > 1e-6);
      let changes = 0;
      const wrong = frames.flatMap(({ gap }, i) => {
        const changed = moving[i] !== (moving[i - 1] ?? false);
        if (changed) changes += 1;
        const low = changed && !moving[i] ? SKIN - hole : SKIN;
        const high = changed && moving[i] ? SKIN + hole : SKIN;
        return gap >= low - TOL && gap <= high + TOL ? [] : [{ frame: i, gap }];
      });
      expect(changes, `starts, stops, starts ${fps}`).toBe(3);
      expect(wrong, `gap ${fps}`).toEqual([]);
    }
  });

  it("stays on a lift going down and sideways", async () => {
    for (const fps of [30, 60]) {
      const { lift, run } = await ride({ fps });
      const frames = await run(60, -5, 2);
      staysAtSkin(frames, lift.id, 5 / fps, `sideways ${fps}`);
      expect(Math.max(...frames.map((frame) => Math.abs(frame.drift)))).toBeLessThan(0.1);
    }
  });

  it("is carried with snapToGround 0 and keeps the gap of the first frame", async () => {
    for (const fps of [30, 60]) {
      for (const speed of [3, 5]) {
        const { lift, run } = await ride({ fps, options: { snapToGround: 0 } });
        keepsGap(await run(60, -speed), lift.id, speed / fps, `${speed} m/s ${fps} fps`);
      }
    }
  });

  it("closes the gap only up to snapToGround", async () => {
    const over = await ride({ fps: 30, options: { snapToGround: 0.17 } });
    staysAtSkin(await over.run(60, -5), over.lift.id, 5 / 30, "0.17");
    const under = await ride({ fps: 30, options: { snapToGround: 0.16 } });
    keepsGap(await under.run(60, -5), under.lift.id, 5 / 30, "0.16");
  });

  it("reaches farther only toward a lift that goes down", async () => {
    /** A world with a lift going down away from the hero, and a hero that does not move. */
    const scene = async () => {
      const world = await openActorWorld();
      const far = await platform(world, 20);
      far.speed.y = -5;
      await world.advance(1);
      const { hero } = await spawnHero(world, 30);
      return { world, hero, far };
    };

    const floor = await scene();
    const ground = floor.world.engine.createEntity();
    floor.world.physics.createBody(ground, { kind: "fixed" });
    floor.world.physics.addCollider(ground, {
      shape: { type: "box", halfX: 2, halfY: 0.25, halfZ: 2 },
    });
    await floor.world.advance(3);
    const still = { id: ground, half: 0.25 };
    expect(looks(floor.world, floor.hero, still, REACH - TOL), "floor, near").toBe(true);
    expect(looks(floor.world, floor.hero, still, REACH + TOL), "floor").toBe(false);

    for (const [name, speed] of [
      ["still", 0],
      ["rising", 5],
    ] as const) {
      const on = await scene();
      const under = await platform(on.world);
      under.speed.y = speed;
      await on.world.advance(3);
      expect(looks(on.world, on.hero, under, REACH + TOL), `${name} platform`).toBe(false);
    }

    const loose = await scene();
    const ball = loose.world.engine.createEntity();
    loose.world.physics.createBody(ball, { initialLinearVelocity: { x: 0, y: -5, z: 0 } });
    loose.world.physics.addCollider(ball, {
      shape: { type: "box", halfX: 2, halfY: 0.25, halfZ: 2 },
    });
    await loose.world.advance(3);
    const falling = { id: ball, half: 0.25 };
    expect(looks(loose.world, loose.hero, falling, REACH + TOL), "dynamic body").toBe(false);

    const lift = await scene();
    const under = await platform(lift.world);
    under.speed.y = -5;
    await lift.world.advance(3);
    const far = REACH + 5 / 60;
    expect(looks(lift.world, lift.hero, under, far + TOL), "past the fall").toBe(false);
    expect(looks(lift.world, lift.hero, under, far - TOL), "within the fall").toBe(true);
  });

  it("walks up a 0.3 m step on a lift going down at 3 m/s", async () => {
    for (const fps of [30, 60]) {
      for (const walk of [2, 3]) {
        const { lift, drive, run } = await ride({ fps, step: true });
        drive.walk = walk;
        // 2 m of walk. The climb may lose the ground for a few frames: only the end is read.
        const frames = await run(Math.round((2 / walk) * fps), -3);
        const end = frames[frames.length - 1];
        const seen = `${walk} m/s ${fps} fps`;
        // The hero, of radius 0.3, is wholly past the face of the step.
        expect(end?.drift, `past the face ${seen}`).toBeGreaterThan(STEP.face + 0.3);
        expect(end?.ground, `grounded ${seen}`).toBe(lift.id);
        const over = (end?.gap ?? Number.NaN) - STEP.high;
        expect(Math.abs(over - SKIN), `gap over the step ${over} ${seen}`).toBeLessThan(TOL);
      }
    }
  });

  it("jumps off a lift going down, and off a floor as before", async () => {
    // A floor is a lift that never moves: this number is what the base reads.
    const floor = await ride({ fps: 60 });
    const stood = await jump(floor.world, floor.hero, floor.id, floor.drive);
    expect(stood.grounded).toEqual(AIR);
    expect(stood.rise).toBe(0.6666667461395264);

    for (const speed of [1, 3, 5]) {
      const on = await ride({ fps: 60 });
      await on.run(10, -speed);
      const left = await jump(on.world, on.hero, on.id, on.drive);
      expect(left.grounded, `leaves ${speed} m/s`).toEqual(AIR);
      const wanted = stood.rise - 2 * (speed / 60);
      expect(Math.abs(left.rise - wanted), `rise ${speed} m/s: ${left.rise}`).toBeLessThan(TOL);
    }

    // A move up too slow to leave the reach in one frame: the snap does not pull it back.
    const slow = await ride({ fps: 60 });
    await slow.run(10, -1);
    slow.drive.on = false;
    const gaps: number[] = [];
    for (let frame = 0; frame < 5; frame += 1) {
      slow.hero.move({ x: 0, y: 1, z: 0 }, 1 / 60);
      gaps.push(...(await slow.run(1, -1)).map((read) => read.gap));
    }
    expect(Math.max(...gaps), `a slow move up ${gaps.join(" ")}`).toBeGreaterThan(SKIN + 4 / 60);
  });
});
