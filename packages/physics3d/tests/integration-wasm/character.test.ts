/**
 * `useCharacterController` in 3D: real WASM, real `defineActor`, dev and production. Each hero is
 * a capsule of radius 0.3 and height 1, so its centre rests 0.82 over a flat floor.
 */
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import { useActor, useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { hotReplaceActor } from "@gwenjs/core/testing";
import { entityIndex, type EntityId, type TransformSample3D } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useKinematicBody } from "../../src/composables/use-kinematic-body";
import type { CharacterControllerOpts } from "../../src/types/joints";
import {
  codeOf,
  disposeActorWorlds,
  openActorWorld,
  thrown,
  useRecord,
} from "../support/actor-world";

afterEach(disposeActorWorlds);

const SOURCE = new URL("../../src/composables/use-character-controller.ts", import.meta.url);
type Character = typeof import("../../src/composables/use-character-controller");
type Hero = ReturnType<Character["useCharacterController"]>;
type World = Awaited<ReturnType<typeof openActorWorld>>;

const DT = 1 / 60;
const RADIUS = 0.3;
const REST = 0.82;
const ZERO = { x: 0, y: 0, z: 0 };
const LIMIT = "PHYSICS3D:CHARACTER_CONTROLLER_LIMIT_REACHED";
let character: Character;

async function open(gravityY = -10): Promise<World> {
  expect(existsSync(SOURCE), "the useCharacterController composable").toBe(true);
  character = await import(SOURCE.pathname);
  return openActorWorld(gravityY);
}

/** A fixed box of the service, turned `tilt` radians about z. */
function block(world: World, x: number, y: number, hx: number, hy: number, tilt = 0): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, {
    kind: "fixed",
    initialPosition: { x, y, z: 0 },
    initialRotation: { x: 0, y: 0, z: Math.sin(tilt / 2), w: Math.cos(tilt / 2) },
  });
  world.physics.addCollider(id, { shape: { type: "box", halfX: hx, halfY: hy, halfZ: 5 } });
  return id;
}

/** Its top is at y 0. */
const floor = (world: World) => block(world, 0, -0.5, 30, 0.5);

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** A ramp that leaves y 0 at x `from` and rises toward `dir`, `length` long on its slope. */
function ramp(world: World, dir: number, degrees: number, from = 2, length = 10): EntityId {
  const tilt = radians(degrees);
  const [c, s, half] = [Math.cos(tilt), Math.sin(tilt), length / 2];
  const x = dir * (from + half * c + 0.5 * s);
  return block(world, x, half * s - 0.5 * c, half, 0.5, dir * tilt);
}

/** The centre of a hero that rests on that ramp, `along` metres up its slope. */
function onRamp(dir: number, degrees: number, along: number, from = 2) {
  const tilt = radians(degrees);
  const [c, s, gap] = [Math.cos(tilt), Math.sin(tilt), RADIUS + 0.02];
  return { x: dir * (from + along * c - s * gap), y: along * s + c * gap + 0.5 };
}

const capsule = () => useCapsuleCollider({ radius: RADIUS, height: 1 });

/** A hero whose game loop is the one of the guide, while `drive.on`. */
function heroSetup(at: { x: number; y: number }, options?: CharacterControllerOpts) {
  const drive = { on: false, vx: 0 };
  let hero: Hero | undefined;
  let id: EntityId | undefined;
  let record: ReturnType<typeof useRecord> | undefined;
  let node: ReturnType<typeof useTransform3D> | undefined;
  const setup = (): void => {
    node = useTransform3D();
    node.setPosition(at.x, at.y, 0);
    id = useEntityId();
    const made = character.useCharacterController(options);
    capsule();
    record = useRecord();
    hero = made;
    const velocity = { x: 0, y: 0, z: 0 };
    onUpdate((dt) => {
      if (!drive.on) return;
      velocity.x = drive.vx;
      velocity.y = made.grounded ? 0 : velocity.y - 20 * dt;
      made.move(velocity, dt);
    });
  };
  const made = () => {
    if (hero === undefined || id === undefined || record === undefined || node === undefined) {
      throw new Error("no hero");
    }
    return { hero, id, record, node };
  };
  return { setup, drive, made };
}

/** Spawns a hero, after one step that puts the terrain in the broad phase. */
async function spawnHero(
  world: World,
  at: { x: number; y: number },
  options?: CharacterControllerOpts,
) {
  await world.advance(1);
  const { setup, drive, made } = heroSetup(at, options);
  await world.spawn(setup);
  const { hero, id, record, node } = made();
  const at3 = () => {
    const position = world.physics.getBodyState(id)?.position;
    return { x: position?.x ?? Number.NaN, y: position?.y ?? Number.NaN };
  };
  /** `frames` of the game loop at `vx`: what `grounded` reads after each move. */
  const walk = async (frames: number, vx: number) => {
    drive.on = true;
    drive.vx = vx;
    const grounded: boolean[] = [];
    for (let frame = 0; frame < frames; frame += 1) {
      await world.advance(1);
      grounded.push(hero.grounded);
    }
    drive.on = false;
    return grounded;
  };
  /** Where the body is, and where the node is. */
  const body = () => xyz(world.physics.getBodyState(id)?.position);
  const drawn = () => xyz(node.world);
  return { hero, id, record, at: at3, walk, body, drawn };
}

const xyz = (pose: { x: number; y: number; z: number } | undefined) => [
  pose?.x ?? Number.NaN,
  pose?.y ?? Number.NaN,
  pose?.z ?? Number.NaN,
];
/** A position, to about a ten thousandth. */
const near = (...values: number[]) => values.map((value) => expect.closeTo(value, 4));

/** `teleport` of a hero, after an assertion that it exists: a missing method fails on it. */
function teleport(hero: Hero, x: number, y: number, z: number): void {
  expect(typeof hero.teleport, "teleport").toBe("function");
  hero.teleport(x, y, z);
}

const reads = (hero: Hero) => [hero.grounded, hero.groundNormal, hero.groundEntity];
const AIR = [false, null, null];
const all = (frames: number) => Array.from({ length: frames }, () => true);

/** The controllers Rust made: the arguments and the slot of each. */
function controllers(world: World) {
  const made: { args: readonly unknown[]; slot: number }[] = [];
  const add = world.wasm.physics3d_add_character_controller.bind(world.wasm);
  world.wasm.physics3d_add_character_controller = (...args) => {
    const slot = add(...args);
    made.push({ args, slot });
    return slot;
  };
  return made;
}

/** The moves Rust ran. */
function moves(world: World) {
  const ran: number[] = [];
  const move = world.wasm.physics3d_character_controller_move.bind(world.wasm);
  world.wasm.physics3d_character_controller_move = (...args) => {
    ran.push(args[0]);
    move(...args);
  };
  return ran;
}

/** How many more heroes the world takes: 32 slots less the ones held. */
async function freeSlots(world: World): Promise<number> {
  const def = world.define(() => {
    character.useCharacterController();
    capsule();
  });
  await world.engine.use(def._plugin);
  for (let spawned = 0; spawned <= 32; spawned += 1) {
    const error = thrown(() => void world.engine.run(() => useActor(def).spawn()));
    if (error !== undefined) {
      expect(codeOf(error)).toBe(LIMIT);
      return spawned;
    }
  }
  return Number.NaN;
}

describe("useCharacterController 3D", () => {
  it("climbs both ways", async () => {
    for (const dir of [1, -1]) {
      const stairs = await open();
      floor(stairs);
      block(stairs, dir * 7, 0.2, 5, 0.2);
      const onStep = await spawnHero(stairs, { x: 0, y: REST }, { stepHeight: 0.5 });
      await onStep.walk(90, dir * 3);
      expect(dir * onStep.at().x, `step ${dir}`).toBeGreaterThan(3);
      expect(onStep.at().y, `step ${dir}`).toBeCloseTo(REST + 0.4, 1);
      expect(onStep.hero.grounded).toBe(true);

      const hill = await open();
      floor(hill);
      ramp(hill, dir, 27);
      const onSlope = await spawnHero(hill, { x: 0, y: REST }, { slopeLimit: 46 });
      await onSlope.walk(120, dir * 3);
      expect(dir * onSlope.at().x, `slope ${dir}`).toBeGreaterThan(4);
      expect(onSlope.at().y, `slope ${dir}`).toBeGreaterThan(REST + 0.8);
      expect(onSlope.hero.grounded).toBe(true);
    }
  });

  it("steep slope", async () => {
    for (const dir of [1, -1]) {
      const world = await open();
      floor(world);
      ramp(world, dir, 56);
      const walker = await spawnHero(world, { x: 0, y: REST });
      let top = 0;
      for (let frame = 0; frame < 120; frame += 1) {
        await walker.walk(1, dir * 3);
        top = Math.max(top, walker.at().y);
      }
      expect(top, `stopped ${dir}`).toBeLessThan(REST + 0.3);
      expect(dir * walker.at().x, `stopped ${dir}`).toBeLessThan(2.5);

      const resting = await spawnHero(world, onRamp(dir, 56, 4));
      await world.advance(1);
      resting.hero.move(ZERO, DT);
      expect(reads(resting.hero), `on the slope ${dir}`).toEqual(AIR);
      const service = world.physics.addCharacterController(resting.id);
      service.move(ZERO, DT);
      expect(service.isGrounded, `the service ${dir}`).toBe(true);
    }
  });

  it("grounded at slopeLimit", async () => {
    const hill = await open();
    ramp(hill, 1, 45, 2, 20);
    const onSlope = await spawnHero(hill, onRamp(1, 45, 4));
    const rest: boolean[] = [];
    for (let frame = 0; frame < 30; frame += 1) {
      onSlope.hero.move(ZERO, DT);
      rest.push(onSlope.hero.grounded);
      await hill.advance(1);
    }
    expect(rest).toEqual(all(30));
    const from = onSlope.at().y;
    expect(await onSlope.walk(60, 2)).toEqual(all(60));
    expect(onSlope.at().y - from).toBeGreaterThan(0.5);

    const flat = await open();
    floor(flat);
    const level = await spawnHero(flat, { x: 0, y: REST }, { slopeLimit: 0 });
    level.hero.move(ZERO, DT);
    expect(level.hero.grounded).toBe(true);
    expect(await level.walk(60, 2)).toEqual(all(60));
  });

  it("grounded downhill", async () => {
    const world = await open();
    ramp(world, 1, 40, 0, 20);
    const hero = await spawnHero(world, onRamp(1, 40, 14, 0));
    hero.hero.move(ZERO, DT);
    const from = hero.at().y;
    expect(await hero.walk(40, -6)).toEqual(all(40));
    expect(from - hero.at().y).toBeGreaterThan(2);
  });

  it("tells the ground", async () => {
    const world = await open();
    const ground = floor(world);
    const slope = ramp(world, 1, 20, 8);
    const onFloor = await spawnHero(world, { x: 0, y: 1.6 });
    // The first frames fall: in the air.
    expect(await onFloor.walk(3, 0)).toEqual([false, false, false]);
    expect(reads(onFloor.hero)).toEqual(AIR);
    await onFloor.walk(40, 0);
    expect(await onFloor.walk(60, 0)).toEqual(all(60));
    expect(onFloor.hero.groundEntity).toBe(ground);
    const flat = onFloor.hero.groundNormal;
    expect(flat?.y).toBeCloseTo(1, 4);
    expect(flat?.x).toBeCloseTo(0, 4);
    // One object for each move that is read, never one that changes afterwards.
    expect(onFloor.hero.groundNormal).toBe(flat);
    const kept = { ...flat };
    onFloor.hero.move(ZERO, DT);
    expect(onFloor.hero.groundNormal).not.toBe(flat);
    expect(flat).toEqual(kept);

    const onSlope = await spawnHero(world, onRamp(1, 20, 4, 8));
    onSlope.hero.move(ZERO, DT);
    expect(await onSlope.walk(60, 0)).toEqual(all(60));
    expect(onSlope.hero.groundEntity).toBe(slope);
    expect(onSlope.hero.groundNormal?.x).toBeCloseTo(-Math.sin(radians(20)), 3);
    expect(onSlope.hero.groundNormal?.y).toBeCloseTo(Math.cos(radians(20)), 3);
    expect(onSlope.hero.groundNormal?.z).toBeCloseTo(0, 3);

    const flying = await spawnHero(world, { x: -10, y: 20 });
    await flying.walk(2, 0);
    expect(reads(flying.hero)).toEqual(AIR);
  });

  it("rides a platform", async () => {
    const world = await open();
    const speed = { x: 0, y: 0 };
    let platform: EntityId | undefined;
    await world.spawn(() => {
      platform = useEntityId();
      const body = useKinematicBody();
      useBoxCollider({ w: 4, h: 0.5, d: 4 });
      onUpdate(() => body.setVelocity(speed.x, speed.y, 0));
    });
    if (platform === undefined) throw new Error("no platform");
    const lift = platform;
    const hero = await spawnHero(world, { x: 0, y: 0.25 + REST });
    await hero.walk(5, 0);
    const offset = () => {
      const under = world.physics.getBodyState(lift)?.position;
      return { x: hero.at().x - (under?.x ?? 0), y: hero.at().y - (under?.y ?? 0) };
    };
    const start = offset();
    for (const [vx, vy] of [
      [1.5, 0],
      [0, 1],
    ] as const) {
      [speed.x, speed.y] = [vx, vy];
      const from = hero.at();
      expect(await hero.walk(60, 0), `grounded ${vx} ${vy}`).toEqual(all(60));
      expect(hero.hero.groundEntity).toBe(lift);
      expect(Math.abs(offset().x - start.x), `x ${vx} ${vy}`).toBeLessThan(0.1);
      expect(Math.abs(offset().y - start.y), `y ${vx} ${vy}`).toBeLessThan(0.1);
      expect(hero.at().x - from.x + hero.at().y - from.y).toBeGreaterThan(0.8);
    }
  });

  it("lifetime", async () => {
    const world = await open();
    floor(world);
    const ran = moves(world);
    const still = (hero: Hero) => {
      const before = ran.length;
      hero.move({ x: 1, y: 0, z: 0 }, DT);
      expect([reads(hero), ran.length - before]).toEqual([AIR, 0]);
    };
    const stands = (hero: Hero) => {
      hero.move(ZERO, DT);
      expect(hero.grounded).toBe(true);
    };
    const solo = await spawnHero(world, { x: -5, y: REST });
    expect(reads(solo.hero)).toEqual(AIR);
    stands(solo.hero);
    solo.record.disable();
    still(solo.hero);
    solo.record.enable();
    expect(reads(solo.hero)).toEqual(AIR);
    stands(solo.hero);

    // A pool of one actor: the factory runs once, so one handle serves every life.
    const { setup, made } = heroSetup({ x: 5, y: REST });
    const pool = await world.pooled(setup);
    pool.acquire();
    const { hero, record } = made();
    stands(hero);
    for (let life = 0; life < 40; life += 1) {
      // One life in two ends with no body, so the next one builds a new body.
      if (life % 2 === 0) record.disable();
      const id = made().id;
      pool.release(id);
      await world.advance(1);
      still(hero);
      pool.acquire();
      expect(reads(hero), `life ${life}`).toEqual(AIR);
      stands(hero);
    }

    world.engine.destroyEntity(solo.id);
    still(solo.hero);

    // A hot swap makes a new handle: the old one is inert, and one controller is left.
    const heroes: Hero[] = [];
    const version = () =>
      world.define(() => {
        useTransform3D().setPosition(-8, REST, 0);
        heroes.push(character.useCharacterController());
        capsule();
      }, "SwappedHero");
    const [first, next] = [version(), version()];
    await world.spawnDef(first);
    const old = heroes[0];
    if (old === undefined) throw new Error("no hero");
    stands(old);
    // Only a dev build swaps: in production the first hero stays, with its controller.
    if (__GWEN_DEV__) {
      await hotReplaceActor(first, next);
      const swapped = heroes[1];
      if (swapped === undefined) throw new Error("no swapped hero");
      still(old);
      expect(reads(swapped)).toEqual(AIR);
      await world.advance(1);
      stands(swapped);
    }
    // The pooled hero and the swapped one hold one controller each.
    expect(await freeSlots(world)).toBe(30);

    await world.close();
    expect(codeOf(thrown(() => hero.move(ZERO, DT)))).toBe("PHYSICS3D:NOT_INITIALIZED");
    expect(codeOf(thrown(() => solo.hero.move(ZERO, DT)))).toBe("PHYSICS3D:NOT_INITIALIZED");
    expect(reads(hero)).toEqual(AIR);
  });

  it("old handle is inert", async () => {
    const world = await open();
    floor(world);
    const made = controllers(world);
    const first = await spawnHero(world, { x: 0, y: REST });
    first.hero.move(ZERO, DT);
    world.engine.destroyEntity(first.id);
    const second = await spawnHero(world, { x: 0, y: REST });
    second.hero.move(ZERO, DT);
    expect(entityIndex(second.id)).toBe(entityIndex(first.id));
    expect(made.map((controller) => controller.slot)).toEqual([0, 0]);
    expect(second.hero.grounded).toBe(true);
    first.hero.move({ x: 5, y: 0, z: 0 }, DT);
    await world.advance(2);
    expect(second.at().x).toBeCloseTo(0, 4);
    expect(reads(first.hero)).toEqual(AIR);
  });

  it("two heroes", async () => {
    const world = await open();
    floor(world);
    const stood = await spawnHero(world, { x: 0, y: REST });
    const flying = await spawnHero(world, { x: 8, y: 20 });
    stood.hero.move({ x: 3, y: 0, z: 0 }, DT);
    flying.hero.move(ZERO, DT);
    await world.advance(1);
    expect([stood.hero.grounded, flying.hero.grounded]).toEqual([true, false]);
    expect(stood.at().x).toBeCloseTo(3 * DT, 4);
    expect(flying.at().x).toBeCloseTo(8, 4);

    const other = await open();
    floor(other);
    const twin = await spawnHero(other, { x: 0, y: REST });
    await twin.walk(30, -3);
    expect(twin.at().x).toBeLessThan(-1.2);
    expect(stood.at().x).toBeCloseTo(3 * DT, 4);
    await other.close();
    stood.hero.move(ZERO, DT);
    expect(stood.hero.grounded).toBe(true);
    expect(codeOf(thrown(() => twin.hero.move(ZERO, DT)))).toBe("PHYSICS3D:NOT_INITIALIZED");
  });

  it("one body", async () => {
    const world = await open();
    floor(world);
    await world.advance(1);
    const heroes: Hero[] = [];
    for (const first of [true, false]) {
      await world.spawn(() => {
        useTransform3D().setPosition(first ? 0 : 3, REST, 0);
        if (first) capsule();
        heroes.push(character.useCharacterController());
        if (!first) capsule();
      });
    }
    for (const hero of heroes) hero.move(ZERO, DT);
    expect(heroes.map((hero) => hero.grounded)).toEqual([true, true]);

    for (const setup of [
      () => void [useKinematicBody(), character.useCharacterController()],
      () => void [character.useCharacterController(), useKinematicBody()],
    ]) {
      const code = await world.spawn(setup).then(() => "spawned", codeOf);
      expect(code).toBe("PHYSICS3D:BODY_ALREADY_EXISTS");
    }
    expect(thrown(() => world.engine.run(() => character.useCharacterController()))).toMatchObject({
      code: "CORE:OUTSIDE_ACTOR_CONTEXT",
      composable: "useCharacterController",
    });
  });

  it("options", async () => {
    const defaults = await open();
    const made = controllers(defaults);
    await spawnHero(defaults, { x: 0, y: REST });
    expect(made.map((controller) => controller.args.slice(1))).toEqual([
      [0.35, 45, 0.02, 0.2, true, true],
    ]);

    /** A world with `terrain`, and a hero at `at`. */
    const scene = async (
      options: CharacterControllerOpts,
      at: { x: number; y: number },
      terrain: (world: World) => unknown,
    ) => {
      const world = await open();
      terrain(world);
      return { world, ...(await spawnHero(world, at, options)) };
    };
    const step = (world: World) => [floor(world), block(world, 7, 0.2, 5, 0.2)];
    const low = await scene({ stepHeight: 0 }, { x: 0, y: REST }, step);
    await low.walk(90, 3);
    expect(low.at().x).toBeLessThan(2);

    const steep = await scene({ slopeLimit: 60 }, onRamp(1, 50, 4), (world) => ramp(world, 1, 50));
    await steep.world.advance(1);
    steep.hero.move(ZERO, DT);
    expect(steep.hero.grounded).toBe(true);

    const skin = await scene({ skinWidth: 0.1 }, { x: 0, y: 1.2 }, floor);
    await skin.walk(40, 0);
    expect(skin.at().y).toBeCloseTo(0.9, 2);

    const loose = await scene({ snapToGround: 0 }, onRamp(1, 40, 14, 0), (world) =>
      ramp(world, 1, 40, 0, 20),
    );
    loose.hero.move(ZERO, DT);
    expect(await loose.walk(40, -6)).toContain(false);

    const drop = async (slideOnSteepSlopes: boolean) => {
      const on = await scene({ slideOnSteepSlopes }, onRamp(1, 60, 6), (world) =>
        ramp(world, 1, 60),
      );
      const from = on.at().y;
      await on.walk(30, 0);
      return from - on.at().y;
    };
    expect(await drop(true)).toBeGreaterThan(0.3);
    expect(await drop(false)).toBeLessThan(0.05);

    const pushed = async (applyImpulsesToDynamic: boolean) => {
      let box: EntityId | undefined;
      const on = await scene({ applyImpulsesToDynamic }, { x: 0, y: REST }, (world) => {
        floor(world);
        box = world.engine.createEntity();
        world.physics.createBody(box, { initialPosition: { x: 1.2, y: 0.4, z: 0 } });
        world.physics.addCollider(box, {
          shape: { type: "box", halfX: 0.4, halfY: 0.4, halfZ: 0.4 },
        });
      });
      await on.walk(60, 2);
      return box === undefined ? Number.NaN : (on.world.physics.getBodyState(box)?.position.x ?? 0);
    };
    expect(await pushed(true)).toBeGreaterThan(1.7);
    expect(await pushed(false)).toBeLessThan(1.3);
  });

  it("32 heroes not 33", async () => {
    const world = await open();
    floor(world);
    await world.advance(1);
    const heroes: Hero[] = [];
    const ids: EntityId[] = [];
    const def = world.define(() => {
      useTransform3D().setPosition(ids.length - 16, REST, 0);
      ids.push(useEntityId());
      heroes.push(character.useCharacterController());
      capsule();
    });
    await world.engine.use(def._plugin);
    const spawn = () => world.engine.run(() => useActor(def).spawn());
    const count = () => world.engine.run(() => useActor(def).count());
    for (let i = 0; i < 32; i += 1) spawn();
    for (const hero of heroes) hero.move(ZERO, DT);
    expect(heroes.filter((hero) => hero.grounded)).toHaveLength(32);

    expect(codeOf(thrown(() => void spawn()))).toBe(LIMIT);
    const refused = ids[32];
    expect(refused !== undefined && world.physics.hasBody(refused)).toBe(false);
    expect(count()).toBe(32);

    const [gone] = ids;
    if (gone === undefined) throw new Error("no hero");
    world.engine.destroyEntity(gone);
    spawn();
    const last = heroes.at(-1);
    last?.move(ZERO, DT);
    expect([last?.grounded, count()]).toEqual([true, 32]);
  });

  it("teleport through a wall", async () => {
    const world = await open();
    const ground = floor(world);
    block(world, 4, 2, 0.5, 2);
    const walker = await spawnHero(world, { x: 0, y: REST });
    const yaw = { x: 0, y: Math.sin(0.4), z: 0, w: Math.cos(0.4) };
    world.physics.setBodyState(walker.id, { rotation: yaw });
    walker.hero.move(ZERO, DT);
    expect(walker.hero.grounded).toBe(true);

    teleport(walker.hero, 8, 3, 1);
    expect(walker.body()).toEqual(near(8, 3, 1));
    expect(walker.drawn()).toEqual(near(8, 3, 1));
    expect(reads(walker.hero)).toEqual(AIR);
    // The angle is kept.
    expect(world.physics.getBodyState(walker.id)?.rotation.y).toBeCloseTo(yaw.y, 5);

    walker.hero.move(ZERO, DT);
    expect(walker.hero.grounded).toBe(false);
    await walker.walk(90, 0);
    expect(walker.body()).toEqual([
      expect.closeTo(8, 3),
      expect.closeTo(REST, 1),
      expect.closeTo(1, 3),
    ]);
    expect([walker.hero.grounded, walker.hero.groundEntity]).toEqual([true, ground]);
    expect(world.physics.getBodyState(walker.id)?.rotation.y).toBeCloseTo(yaw.y, 5);
  });

  it("teleport beats move and factory", async () => {
    const world = await open();
    floor(world);
    const walker = await spawnHero(world, { x: 0, y: REST });
    walker.hero.move({ x: 60, y: 0, z: 0 }, DT);
    teleport(walker.hero, 8, 2, 0);
    await world.advance(1);
    expect(walker.body()).toEqual(near(8, 2, 0));
    expect(walker.drawn()).toEqual(near(8, 2, 0));

    // In the factory, before the first step, with the collider before the call or after it.
    for (const colliderFirst of [true, false]) {
      const x = colliderFirst ? -8 : -4;
      let made: { hero: Hero; id: EntityId; node: ReturnType<typeof useTransform3D> } | undefined;
      await world.spawn(() => {
        const node = useTransform3D();
        node.setPosition(x + 2, REST, 0);
        const hero = character.useCharacterController();
        made = { hero, id: useEntityId(), node };
        if (colliderFirst) capsule();
        teleport(hero, x, REST, 0);
        if (!colliderFirst) capsule();
      });
      if (made === undefined) throw new Error("no hero");
      await world.advance(1);
      expect(xyz(world.physics.getBodyState(made.id)?.position)).toEqual(near(x, REST, 0));
      expect(xyz(made.node.world)).toEqual(near(x, REST, 0));
      made.hero.move(ZERO, DT);
      expect(made.hero.grounded).toBe(true);
    }
  });

  it("teleport per hero and life", async () => {
    const world = await open();
    floor(world);
    const first = await spawnHero(world, { x: -5, y: REST });
    const second = await spawnHero(world, { x: 5, y: REST });
    const other = await open();
    floor(other);
    const twin = await spawnHero(other, { x: 5, y: REST });

    teleport(first.hero, -9, 2, 0);
    await world.advance(1);
    await other.advance(1);
    expect(first.body()).toEqual(near(-9, 2, 0));
    expect([second.body(), second.drawn()]).toEqual([near(5, REST, 0), near(5, REST, 0)]);
    expect([twin.body(), twin.drawn()]).toEqual([near(5, REST, 0), near(5, REST, 0)]);

    // A pool of one actor: the factory runs once, so one handle serves every life.
    const { setup, made } = heroSetup({ x: 0, y: REST });
    const pool = await world.pooled(setup);
    pool.acquire();
    const { hero, id, record, node } = made();
    const body = () => xyz(world.physics.getBodyState(id)?.position);

    pool.release(id);
    await world.advance(1);
    const released = xyz(node.world);
    expect(thrown(() => hero.teleport(3, 3, 0))).toBeUndefined();
    expect(thrown(() => hero.teleport(Number.NaN, 0, 0))).toBeUndefined();
    expect(xyz(node.world)).toEqual(released);

    pool.acquire();
    teleport(hero, 3, 3, 0);
    await world.advance(1);
    expect([body(), xyz(node.world)]).toEqual([near(3, 3, 0), near(3, 3, 0)]);

    record.disable();
    expect(thrown(() => hero.teleport(7, 7, 0))).toBeUndefined();
    expect(thrown(() => hero.teleport(Number.NaN, 0, 0))).toBeUndefined();
    expect(xyz(node.world)).toEqual(near(3, 3, 0));
    record.enable();
    expect(body()).toEqual(near(3, 3, 0));
  });

  it("teleport after destroy and teardown", async () => {
    const world = await open();
    floor(world);
    const gone = await spawnHero(world, { x: 0, y: REST });
    expect(typeof gone.hero.teleport, "teleport").toBe("function");
    world.engine.destroyEntity(gone.id);
    const code = (hero: Hero, x: number) => codeOf(thrown(() => hero.teleport(x, 5, 0)));
    expect(code(gone.hero, 5)).toBe("PHYSICS3D:STALE_ENTITY");

    // The next hero takes the slot: the old handle does not move it.
    const next = await spawnHero(world, { x: 0, y: REST });
    expect(entityIndex(next.id)).toBe(entityIndex(gone.id));
    expect(code(gone.hero, 5)).toBe("PHYSICS3D:STALE_ENTITY");
    await world.advance(1);
    expect([next.body(), next.drawn()]).toEqual([near(0, REST, 0), near(0, REST, 0)]);

    await world.close();
    expect(code(next.hero, 5)).toBe("CORE:ENGINE_DISPOSED");
    expect(code(next.hero, Number.NaN)).toBe("CORE:ENGINE_DISPOSED");
  });

  it("teleport refuses a bad position", async () => {
    const world = await open();
    floor(world);
    const walker = await spawnHero(world, { x: 0, y: REST });
    expect(typeof walker.hero.teleport, "teleport").toBe("function");
    walker.hero.move(ZERO, DT);
    const [body, drawn] = [walker.body(), walker.drawn()];
    const past = 1e7 + 1;
    for (const [x, y, z, axis, value] of [
      [Number.NaN, REST, 0, "x", Number.NaN],
      [0, Number.NaN, 0, "y", Number.NaN],
      [0, REST, Number.NaN, "z", Number.NaN],
      [Number.POSITIVE_INFINITY, REST, 0, "x", Number.POSITIVE_INFINITY],
      [0, Number.NEGATIVE_INFINITY, 0, "y", Number.NEGATIVE_INFINITY],
      [past, REST, 0, "x", past],
      [0, -past, 0, "y", -past],
      [0, REST, past, "z", past],
    ] as const) {
      const where = `${x} ${y} ${z}`;
      expect(() => walker.hero.teleport(x, y, z), where).toThrow(
        expect.objectContaining({
          code: "PHYSICS3D:INVALID_QUERY",
          message: expect.stringContaining(
            `teleport() ${axis} is ${value}; it must be finite and within ±1e7`,
          ),
        }),
      );
      expect([walker.body(), walker.drawn()], where).toEqual([body, drawn]);
      expect(walker.hero.grounded, where).toBe(true);
    }
    expect(thrown(() => walker.hero.teleport(1e7, -1e7, 1e7))).toBeUndefined();
    expect(walker.body()).toEqual(near(1e7, -1e7, 1e7));
    expect(walker.drawn()).toEqual(near(1e7, -1e7, 1e7));
  });

  it("teleport does not slide", async () => {
    const world = await open();
    floor(world);
    const walker = await spawnHero(world, { x: 0, y: REST });
    const reader = world.engine.tryInject("transform:3d");
    if (reader === undefined) throw new Error("no transform:3d");
    const ref = reader.track(walker.id);
    const out: TransformSample3D = {
      ...{ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
      ...{ scaleX: 1, scaleY: 1, scaleZ: 1 },
    };
    const seen: number[][] = [];
    world.engine.hooks.hook("engine:render", (alpha: number) => {
      const read = reader.read(ref, out);
      seen.push([alpha, ...(read ? xyz(out) : xyz(undefined))]);
    });
    await world.advance(3);

    teleport(walker.hero, 8, 3, 1);
    seen.length = 0;
    // Half a step a frame: a render before the step, then alpha 0 and 0.5 after it.
    await world.handle.advance(4, DT / 2);
    expect(seen).toEqual([
      near(0.5, 0, REST, 0),
      near(0, 8, 3, 1),
      near(0.5, 8, 3, 1),
      near(0, 8, 3, 1),
    ]);
  });
});
