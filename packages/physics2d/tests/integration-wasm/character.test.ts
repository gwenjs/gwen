/**
 * `useCharacterController` in 2D: real WASM, real `defineActor`, public entry, dev and production.
 * Each hero is a 16 by 32 box at 50 world units per metre, +Y down: at y 0 it rests on a floor.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import {
  entityIndex,
  GwenError,
  Types,
  type EntityId,
  type TransformSample2D,
} from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDestroy,
  useActor,
  useActorPool,
  useEntityId,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { onUpdate } from "#gwen/system";
import { hotReplaceActor } from "@gwenjs/core/testing";
import { useActorBody2D } from "../../src/plugin/actor-body";
import { disposeWorlds, openEngine } from "../support/build-world";

const DT = 1 / 60;
/** The top face of the floor: a hero at y 0 rests on it, its gap of 0.32 over it. */
const TOP = 16.3;
const ZERO = { x: 0, y: 0 };
const AIR = [false, null, null];
const Marker = defineComponent({
  name: "CharacterMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

afterEach(disposeWorlds);

const tan = (degrees: number) => Math.tan((degrees * Math.PI) / 180);
const reads = (hero: physics2d.UseCharacterControllerHandle) => [
  hero.grounded,
  hero.groundNormal,
  hero.groundEntity,
];
const all = (frames: number) => Array.from({ length: frames }, () => true);

function codeOf(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
  return "no error";
}

async function open(config: physics2d.Physics2DConfig = {}) {
  expect(typeof physics2d.useCharacterController, "the composable").toBe("function");
  const { handle, wasm, memory } = await openEngine(64);
  const { engine } = handle;
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64, ...config }));
  const physics = engine.inject("physics2d");
  /** The 7 query words of each move Rust ran. */
  const ran: number[][] = [];
  const move = wasm.physics_move_character.bind(wasm);
  wasm.physics_move_character = (slot) => {
    const at = wasm.physics_get_query_buffer_ptr() >>> 0;
    ran.push([...new Float32Array(memory.buffer, at, 7)]);
    return move(slot);
  };
  /** The side gravity pulls to: the terrain and the heroes are mirrored with it. */
  const down = Math.sign(config.gravity?.y ?? 1);
  const define = (setup: () => void, name?: string) => {
    const factory = () => {
      setup();
      return {};
    };
    return name === undefined ? defineActor(prefab, factory) : defineActor(name, prefab, factory);
  };
  const spawnDef = async (def: ReturnType<typeof define>, x = 0, y = 0) => {
    await engine.use(def._plugin);
    return engine.run(() => useActor(def).spawn({ at: [x, y * down] }));
  };
  const spawn = (setup: () => void, x = 0, y = 0) => spawnDef(define(setup), x, y);
  const advance = (frames: number) => handle.advance(frames, DT);
  /** A fixed polygon, its points given with +Y down. */
  const solid = async (...points: (readonly [number, number])[]) => {
    let made: EntityId | undefined;
    await spawn(() => {
      made = useEntityId();
      physics2d.useStaticBody();
      physics2d.usePolygonCollider({ points: points.map(([x, y]) => ({ x, y: y * down })) });
    });
    return made;
  };
  const box = (x0: number, x1: number, y0: number, y1: number) =>
    solid([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
  const floor = () => box(-900, 900, TOP, TOP + 40);
  /** A slope of 200 across that leaves the floor at `from` and rises toward `dir`. */
  const ramp = (dir: number, degrees: number, from = 40) =>
    solid(
      [dir * from, TOP],
      [dir * (from + 200), TOP],
      [dir * (from + 200), TOP - 200 * tan(degrees)],
    );
  /** A hero whose game loop is the one of the guide, while `drive.on`. */
  const heroSetup = (options?: physics2d.CharacterControllerOpts) => {
    const drive = { on: false, vx: 0, jump: false };
    const lives: {
      hero: physics2d.UseCharacterControllerHandle;
      id: EntityId;
      record: ReturnType<typeof useActorBody2D>;
    }[] = [];
    const setup = (): void => {
      const id = useEntityId();
      const hero = physics2d.useCharacterController(options);
      physics2d.useBoxCollider({ w: 16, h: 32 });
      lives.push({ hero, id, record: useActorBody2D(physics2d.usePhysics2D()) });
      const velocity = { x: 0, y: 0 };
      onUpdate((dt) => {
        if (!drive.on) return;
        velocity.x = drive.vx;
        const jumped = drive.jump ? -300 * down : 0;
        velocity.y = hero.grounded ? jumped : velocity.y + 900 * down * dt;
        hero.move(velocity, dt);
      });
    };
    const made = () => {
      const [first] = lives;
      if (first === undefined) throw new Error("no hero");
      return first;
    };
    return { setup, drive, made };
  };
  /** Spawns a hero, after one step that puts the terrain in the broad phase. */
  const spawnHero = async (x = 0, y = 0, options?: physics2d.CharacterControllerOpts) => {
    await advance(1);
    const { setup, drive, made } = heroSetup(options);
    await spawn(setup, x, y);
    const parts = made();
    /** Where the hero is, with +Y down. */
    const at = () => {
      const pose = physics.getPosition(parts.id);
      return { x: pose?.x ?? Number.NaN, y: (pose?.y ?? Number.NaN) * down };
    };
    /** `frames` of the game loop at `vx`: what `grounded` reads after each move. */
    const walk = async (frames: number, vx: number) => {
      Object.assign(drive, { on: true, vx });
      const grounded: boolean[] = [];
      for (let frame = 0; frame < frames; frame += 1) {
        await advance(1);
        grounded.push(parts.hero.grounded);
      }
      drive.on = false;
      return grounded;
    };
    return { ...parts, drive, at, walk };
  };
  /** Disposes this world before the end of the test. */
  const close = () => handle.dispose();
  /** The world position of the transform node of `id`. */
  const node = (id: EntityId) => ({
    x: handle.bridge.engine().get_entity_world_x(entityIndex(id)),
    y: handle.bridge.engine().get_entity_world_y(entityIndex(id)),
  });
  return {
    ...{ handle, node },
    ...{ engine, physics, memory, ran, down, define, spawnDef, spawn, advance, close },
    ...{ solid, box, floor, ramp, heroSetup, spawnHero },
  };
}

/** One hero of a test that names them. */
interface Life {
  hero: physics2d.UseCharacterControllerHandle;
  record: ReturnType<typeof useActorBody2D>;
  id: EntityId;
}

/** `teleport` of a hero, after an assertion that it exists: a missing method fails on it. */
function teleport(hero: physics2d.UseCharacterControllerHandle, x: number, y: number): void {
  expect(typeof hero.teleport, "teleport").toBe("function");
  hero.teleport(x, y);
}

/** A position, to about a thousandth. */
const near = (x: number, y: number) => ({
  x: expect.closeTo(x, 3),
  y: expect.closeTo(y, 3),
});

/** The body of `id` leaves and a new one takes its place, by the service alone. */
function remake(physics: physics2d.Physics2DAPI, id: EntityId): void {
  physics.removeBody(id);
  physics.addRigidBody(id, "kinematic");
  physics.addBoxCollider(id, 8, 16);
}

/** A walk of one second down a slope of 27 degrees: what `grounded` reads after each move. */
async function downhill(dir: number, options: physics2d.CharacterControllerOpts = {}) {
  const world = await open();
  await world.solid([0, TOP], [dir * 400, TOP], [0, TOP - 400 * tan(27)]);
  const walker = await world.spawnHero(dir * 40, TOP - 368 * tan(27) - 17, options);
  await walker.walk(30, 0);
  expect(walker.hero.grounded).toBe(true);
  return walker.walk(60, dir * 150);
}

describe("useCharacterController 2D", () => {
  it("climbs both ways", async () => {
    for (const dir of [1, -1]) {
      const stairs = await open();
      await stairs.floor();
      await stairs.box(dir * 40, dir * 400, TOP - 6, TOP);
      const onStep = await stairs.spawnHero(0, 0, { stepHeight: 8 });
      await onStep.walk(90, dir * 90);
      expect(dir * onStep.at().x, `step ${dir}`).toBeGreaterThan(80);
      expect(onStep.at().y, `step ${dir}`).toBeCloseTo(-6, 0);
      expect(onStep.hero.grounded).toBe(true);

      const hill = await open();
      await hill.floor();
      await hill.ramp(dir, 27);
      const onSlope = await hill.spawnHero(0, 0, { slopeLimit: 45 });
      await onSlope.walk(90, dir * 90);
      expect(dir * onSlope.at().x, `slope ${dir}`).toBeGreaterThan(80);
      expect(onSlope.at().y, `slope ${dir}`).toBeLessThan(-25);
      expect(onSlope.hero.grounded).toBe(true);
    }
  });

  it("steep slope", async () => {
    for (const dir of [1, -1]) {
      const world = await open();
      await world.floor();
      await world.ramp(dir, 56);
      const walker = await world.spawnHero();
      let top = 0;
      for (let frame = 0; frame < 120; frame += 1) {
        await walker.walk(1, dir * 90);
        top = Math.min(top, walker.at().y);
      }
      expect(top, `stopped ${dir}`).toBeGreaterThan(-2);
      expect(dir * walker.at().x, `stopped ${dir}`).toBeGreaterThan(25);
      expect(dir * walker.at().x, `stopped ${dir}`).toBeLessThan(34);

      const bare = await open();
      await bare.ramp(dir, 56);
      const sliding = await bare.spawnHero(dir * 140, -161);
      expect(await sliding.walk(30, 0), `on the slope ${dir}`).not.toContain(true);
      expect(reads(sliding.hero)).toEqual(AIR);
      expect(dir * sliding.at().x).toBeLessThan(135);
      expect(sliding.at().y).toBeGreaterThan(-150);
    }
  });

  it("grounded downhill", async () => {
    for (const dir of [1, -1]) {
      expect(await downhill(dir), `snap ${dir}`).toEqual(all(60));
      expect(await downhill(dir, { snapToGround: 0 }), `no snap ${dir}`).toContain(false);
    }
  });

  it("tells the ground", async () => {
    for (const gravity of [undefined, { x: 0, y: -490.5 }]) {
      const world = await open(gravity === undefined ? {} : { gravity });
      const { down } = world;
      const ground = await world.floor();
      const slope = await world.ramp(1, 20, 100);
      const onFloor = await world.spawnHero(0, -80);
      // The first frames fall: in the air.
      expect(await onFloor.walk(3, 0)).toEqual([false, false, false]);
      expect(reads(onFloor.hero)).toEqual(AIR);
      await onFloor.walk(40, 0);
      expect(await onFloor.walk(60, 0), `at rest ${down}`).toEqual(all(60));
      expect(onFloor.hero.groundEntity).toBe(ground);
      const flat = onFloor.hero.groundNormal;
      expect(flat?.x).toBeCloseTo(0, 4);
      expect(flat?.y).toBeCloseTo(-down, 4);
      // One object for each move that is read, never one that changes afterwards.
      expect(onFloor.hero.groundNormal).toBe(flat);
      const kept = { ...flat };
      onFloor.hero.move(ZERO, DT);
      expect(onFloor.hero.groundNormal).not.toBe(flat);
      expect(flat).toEqual(kept);

      onFloor.drive.jump = true;
      expect(await onFloor.walk(1, 0)).toEqual([false]);
      onFloor.drive.jump = false;
      await onFloor.walk(10, 0);
      expect(reads(onFloor.hero), `jumping ${down}`).toEqual(AIR);
      expect(onFloor.at().y).toBeLessThan(-30);
      await onFloor.walk(60, 0);
      expect(onFloor.hero.grounded).toBe(true);

      const onSlope = await world.spawnHero(200, -80);
      await onSlope.walk(40, 0);
      expect(await onSlope.walk(30, 0)).toEqual(all(30));
      expect(onSlope.hero.groundEntity).toBe(slope);
      expect(onSlope.hero.groundNormal?.x).toBeCloseTo(-Math.sin(Math.PI / 9), 3);
      expect(onSlope.hero.groundNormal?.y).toBeCloseTo(-down * Math.cos(Math.PI / 9), 3);
    }
  });

  it("tilemap chunk ground", async () => {
    const world = await open();
    const map = physics2d.buildTilemapPhysicsChunks({
      tiles: [1, 1, 1, 1, 1, 1, 1, 1],
      mapWidthTiles: 8,
      mapHeightTiles: 1,
      chunkSizeTiles: 8,
      tileSizePx: 16,
    });
    const [chunk] = map.chunks;
    if (chunk === undefined) throw new Error("no chunk");
    world.physics.loadTilemapPhysicsChunk(chunk, -64, TOP);
    const walker = await world.spawnHero();
    expect(await walker.walk(10, 0)).toEqual(all(10));
    expect(walker.hero.groundEntity).toBeNull();
    expect(walker.hero.groundNormal?.y).toBeCloseTo(-1, 4);
  });

  it("lifetime", async () => {
    const world = await open();
    await world.floor();
    const { ran } = world;
    /** A move that Rust does not run, on a handle that reads the air. */
    const still = (hero: physics2d.UseCharacterControllerHandle) => {
      const before = ran.length;
      hero.move({ x: 60, y: 0 }, DT);
      expect([reads(hero), ran.length - before]).toEqual([AIR, 0]);
    };
    /** A move on the floor, and the `was_grounded` it gave Rust. */
    const stands = (hero: physics2d.UseCharacterControllerHandle) => {
      hero.move(ZERO, DT);
      expect(hero.grounded).toBe(true);
      return ran.at(-1)?.[6];
    };
    const solo = await world.spawnHero(-200, 0);
    expect(reads(solo.hero)).toEqual(AIR);
    expect(stands(solo.hero)).toBe(0);
    expect(stands(solo.hero)).toBe(1);
    solo.hero.move({ x: 0, y: -300 }, DT);
    expect([ran.at(-1)?.[6], solo.hero.grounded]).toEqual([1, false]);
    expect(stands(solo.hero)).toBe(0);

    solo.record.disable();
    still(solo.hero);
    solo.record.enable();
    expect(reads(solo.hero)).toEqual(AIR);
    expect(stands(solo.hero)).toBe(0);
    // Off and on again with no read between: the answer is of the body that left.
    solo.record.disable();
    solo.record.enable();
    expect(reads(solo.hero)).toEqual(AIR);
    expect(stands(solo.hero)).toBe(0);

    // A pool of one actor: the factory runs once, so one handle serves every life.
    const { setup, made } = world.heroSetup();
    const def = world.define(setup);
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    let id = world.engine.run(() => pool.acquire());
    const { hero } = made();
    for (let life = 0; life < 3; life += 1) {
      expect(stands(hero)).toBe(0);
      expect(stands(hero)).toBe(1);
      pool.release(id);
      await world.advance(1);
      still(hero);
      id = world.engine.run(() => pool.acquire());
      expect(reads(hero), `life ${life}`).toEqual(AIR);
    }
    expect(stands(hero)).toBe(0);

    // The actor ends, and the next one takes its slot: the old handle moves nothing.
    world.engine.destroyEntity(solo.id);
    still(solo.hero);
    const next = await world.spawnHero(200, 0);
    expect(entityIndex(next.id)).toBe(entityIndex(solo.id));
    still(solo.hero);

    // A hot swap makes a new handle: the old one is inert.
    const heroes: physics2d.UseCharacterControllerHandle[] = [];
    const version = () =>
      world.define(() => {
        heroes.push(physics2d.useCharacterController());
        physics2d.useBoxCollider({ w: 16, h: 32 });
      }, "SwappedHero");
    const [first, second] = [version(), version()];
    await world.spawnDef(first, -400, 0);
    const [old] = heroes;
    if (old === undefined) throw new Error("no hero");
    stands(old);
    // Only a dev build swaps.
    if (__GWEN_DEV__) {
      await hotReplaceActor(first, second);
      const swapped = heroes[1];
      if (swapped === undefined) throw new Error("no swapped hero");
      still(old);
      expect(reads(swapped)).toEqual(AIR);
      await world.advance(1);
      expect(stands(swapped)).toBe(0);
    }

    // Two heroes each move by their own velocity, and two engines too.
    const flying = await world.spawnHero(400, -200);
    next.hero.move({ x: 60, y: 0 }, DT);
    flying.hero.move({ x: -120, y: 0 }, DT);
    await world.advance(1);
    expect([next.hero.grounded, flying.hero.grounded]).toEqual([true, false]);
    expect(next.at().x).toBeCloseTo(201, 3);
    expect(flying.at().x).toBeCloseTo(398, 3);

    const other = await open();
    await other.floor();
    const twin = await other.spawnHero();
    twin.hero.move({ x: -180, y: 0 }, DT);
    await other.advance(1);
    expect(twin.at().x).toBeCloseTo(-3, 3);
    expect(next.at().x).toBeCloseTo(201, 3);
    await other.close();
    expect(codeOf(() => twin.hero.move(ZERO, DT))).toBe("PHYSICS2D:NOT_INITIALIZED");

    // The linear memory grows between two moves.
    stands(next.hero);
    world.memory.grow(1);
    next.hero.move({ x: 60, y: 0 }, DT);
    await world.advance(1);
    expect([next.hero.grounded, next.at().x]).toEqual([true, expect.closeTo(202, 3)]);

    stands(hero);
    await world.close();
    expect(reads(hero)).toEqual(AIR);
    expect(codeOf(() => hero.move(ZERO, DT))).toBe("PHYSICS2D:NOT_INITIALIZED");
  });

  it("one body and error codes", async () => {
    const world = await open();
    await world.floor();
    await world.advance(1);
    const heroes: physics2d.UseCharacterControllerHandle[] = [];
    for (const colliderFirst of [true, false]) {
      await world.spawn(
        () => {
          if (colliderFirst) physics2d.useBoxCollider({ w: 16, h: 32 });
          heroes.push(physics2d.useCharacterController());
          if (!colliderFirst) physics2d.useBoxCollider({ w: 16, h: 32 });
        },
        colliderFirst ? -100 : 100,
      );
    }
    for (const hero of heroes) hero.move(ZERO, DT);
    expect(heroes.map((hero) => hero.grounded)).toEqual([true, true]);

    for (const setup of [
      () => void [physics2d.useKinematicBody(), physics2d.useCharacterController()],
      () => void [physics2d.useCharacterController(), physics2d.useKinematicBody()],
    ]) {
      const code = await world.spawn(setup).then(
        () => "spawned",
        (error: unknown) => (error instanceof GwenError ? error.code : error),
      );
      expect(code).toBe("PHYSICS2D:BODY_ALREADY_EXISTS");
    }

    const walker = await world.spawnHero(300, 0);
    walker.hero.move(ZERO, DT);
    for (const [velocity, dt] of [
      [{ x: Number.NaN, y: 0 }, DT],
      [{ x: 0, y: Number.POSITIVE_INFINITY }, DT],
      [{ x: 1e9, y: 0 }, DT],
      [ZERO, -DT],
      [ZERO, Number.NaN],
    ] as const) {
      expect(codeOf(() => walker.hero.move(velocity, dt))).toBe("PHYSICS2D:INVALID_QUERY");
    }
    // A refused move leaves the last answer, and `dt` 0 does nothing.
    expect(walker.hero.grounded).toBe(true);
    expect(codeOf(() => walker.hero.move(ZERO, 0))).toBe("no error");
    for (const options of [{ slopeLimit: Number.NaN }, { stepHeight: -1 }, { snapToGround: -1 }]) {
      const bad = await world.spawnHero(-300, 0, options);
      expect(codeOf(() => bad.hero.move(ZERO, DT))).toBe("PHYSICS2D:INVALID_QUERY");
    }

    let shapeless: physics2d.UseCharacterControllerHandle | undefined;
    await world.spawn(() => {
      shapeless = physics2d.useCharacterController();
    }, 500);
    expect(codeOf(() => shapeless?.move(ZERO, DT))).toBe("PHYSICS2D:COLLIDER_NOT_FOUND");

    // No live body: nothing, and no error.
    const moved = world.ran.length;
    walker.record.disable();
    expect(codeOf(() => walker.hero.move(ZERO, DT))).toBe("no error");
    world.engine.destroyEntity(walker.id);
    expect(codeOf(() => walker.hero.move(ZERO, DT))).toBe("no error");
    expect(world.ran.length).toBe(moved);

    await world.close();
    expect(codeOf(() => walker.hero.move(ZERO, DT))).toBe("PHYSICS2D:NOT_INITIALIZED");
  });

  it("options and defaults", async () => {
    /** The slope limit, step and snap that Rust gets. */
    const sent = async (
      config: physics2d.Physics2DConfig,
      options?: physics2d.CharacterControllerOpts,
    ) => {
      const world = await open(config);
      const walker = await world.spawnHero(0, 0, options);
      walker.hero.move(ZERO, DT);
      return world.ran.at(-1)?.slice(3, 6);
    };
    const close = (values: number[]) => values.map((value) => expect.closeTo(value, 4));
    // 45 degrees, then 0.35 and 0.2 metres.
    expect(await sent({})).toEqual(close([Math.PI / 4, 17.5, 10]));
    expect(await sent({ pixelsPerMeter: 2 })).toEqual(close([Math.PI / 4, 0.7, 0.4]));
    const given = { slopeLimit: 30, stepHeight: 3, snapToGround: 1 };
    expect(await sent({}, given)).toEqual(close([Math.PI / 6, 3, 1]));
    const none = { slopeLimit: 0, stepHeight: 0, snapToGround: 0 };
    expect(await sent({}, none)).toEqual([0, 0, 0]);

    /** A hero that walks at a 6 step, and where it is one and a half seconds later. */
    const atStep = async (stepHeight: number) => {
      const world = await open();
      await world.floor();
      await world.box(40, 400, TOP - 6, TOP);
      const walker = await world.spawnHero(0, 0, { stepHeight });
      await walker.walk(90, 90);
      return walker.at().x;
    };
    expect(await atStep(0)).toBeLessThan(34);
    expect(await atStep(3)).toBeLessThan(34);

    /** A hero dropped on a slope with no floor under it: whether it stands there. */
    const onSlope = async (degrees: number, slopeLimit: number) => {
      const world = await open();
      await world.ramp(1, degrees);
      const walker = await world.spawnHero(140, TOP - 108 * tan(degrees) - 17, { slopeLimit });
      await walker.walk(20, 0);
      return walker.hero.grounded;
    };
    expect([await onSlope(27, 20), await onSlope(56, 60)]).toEqual([false, true]);

    const flat = await open();
    await flat.floor();
    const level = await flat.spawnHero(0, 0, { slopeLimit: 0 });
    level.hero.move(ZERO, DT);
    expect(level.hero.grounded).toBe(true);
  });

  it("getter that casts", async () => {
    const world = await open();
    await world.floor();
    const walker = await world.spawnHero();
    /** A ray writes in the words of the move. */
    const cast = (value: number) => {
      const origin = { x: -700, y: -300 };
      physics2d.castRay(world.physics, { origin, direction: { x: 0, y: 1 }, maxDist: 900 });
      return value;
    };
    walker.hero.move(
      {
        get x() {
          return cast(120);
        },
        get y() {
          return cast(0);
        },
      },
      DT,
    );
    await world.advance(1);
    expect(walker.at().x).toBeCloseTo(2, 3);
  });

  it("rides a platform", async () => {
    const world = await open();
    const lifts: { id: EntityId; body: physics2d.KinematicBodyHandle }[] = [];
    await world.spawn(
      () => {
        lifts.push({ id: useEntityId(), body: physics2d.useKinematicBody() });
        physics2d.useBoxCollider({ w: 200, h: 16 });
      },
      0,
      TOP + 8,
    );
    const [lift] = lifts;
    if (lift === undefined) throw new Error("no platform");
    const rider = await world.spawnHero();
    await rider.walk(30, 0);
    const carrier = () => world.physics.getPosition(lift.id) ?? { x: Number.NaN, y: Number.NaN };
    /** The hero seen from the platform. */
    const place = () => ({ x: rider.at().x - carrier().x, y: rider.at().y - carrier().y });
    const rest = place();

    for (const [vx, vy] of [
      [60, 0],
      [-60, 0],
      [0, -60],
    ] as const) {
      const from = { ...carrier() };
      lift.body.setVelocity(vx, vy);
      const rides: { grounded: boolean; ground: EntityId | null; x: number; y: number }[] = [];
      for (let frame = 0; frame < 70; frame += 1) {
        await rider.walk(1, 0);
        const { grounded, groundEntity: ground } = rider.hero;
        rides.push({ grounded, ground, ...place() });
      }
      const way = `${vx} ${vy}`;
      expect(Math.abs(carrier().x - from.x) + Math.abs(carrier().y - from.y), way).toBeGreaterThan(
        60,
      );
      expect(
        rides.map((ride) => [ride.grounded, ride.ground]),
        way,
      ).toEqual(rides.map(() => [true, lift.id]));
      // It trails by at most one frame of travel, and no more from the second frame on.
      const [, settled = rest] = rides;
      expect(Math.abs(settled.x - rest.x), way).toBeLessThan(1.1);
      expect(Math.abs(settled.y - rest.y), way).toBeLessThan(1.1);
      for (const ride of rides.slice(1)) {
        expect(ride.x, way).toBeCloseTo(settled.x, 2);
        expect(ride.y, way).toBeCloseTo(settled.y, 2);
      }
    }

    // The platform still rises: a jump leaves it.
    rider.drive.jump = true;
    await rider.walk(1, 0);
    rider.drive.jump = false;
    const jumped: unknown[] = [];
    for (let frame = 0; frame < 10; frame += 1) {
      await rider.walk(1, 0);
      jumped.push([rider.hero.grounded, rider.hero.groundEntity]);
    }
    expect(jumped).toEqual(jumped.map(() => [false, null]));
    lift.body.setVelocity(0, 0);
    await rider.walk(90, 0);
    expect(rider.hero.groundEntity).toBe(lift.id);

    remake(world.physics, rider.id);
    expect(reads(rider.hero)).toEqual(AIR);
  });

  it("crosses a one-way platform", async () => {
    for (const shape of ["box", "polyline"] as const) {
      const world = await open();
      const ground = await world.floor();
      let shelf: EntityId | undefined;
      // Its top at -26, over the head of a hero at rest and under the top of its jump.
      await world.spawn(
        () => {
          shelf = useEntityId();
          physics2d.useStaticBody();
          if (shape === "box") {
            physics2d.useBoxCollider({ w: 100, h: 8, oneWay: true });
          } else {
            const points = [
              { x: -50, y: -4 },
              { x: 50, y: -4 },
            ];
            physics2d.usePolylineCollider({ points, oneWay: true });
          }
        },
        0,
        -22,
      );
      const jumper = await world.spawnHero();
      await jumper.walk(30, 0);
      expect(jumper.hero.groundEntity, shape).toBe(ground);
      jumper.drive.jump = true;
      await jumper.walk(1, 0);
      jumper.drive.jump = false;
      await jumper.walk(90, 0);
      expect([jumper.hero.grounded, jumper.hero.groundEntity], shape).toEqual([true, shelf]);
      expect(jumper.at().y, shape).toBeCloseTo(-26 - TOP, 0);

      remake(world.physics, jumper.id);
      expect(reads(jumper.hero), shape).toEqual(AIR);
    }
  });

  it("forgets the ground of a removed body", async () => {
    const world = await open();
    const ground = await world.floor();
    const other = await world.spawnHero(-200, 0);
    const { removeBody } = world.physics;
    const walker = await world.spawnHero();
    await other.walk(10, 0);

    // With no step between, then after one, then after several: no read or move until then.
    for (const steps of [0, 1, 3]) {
      await walker.walk(10, 0);
      expect(walker.hero.groundEntity, `${steps} steps`).toBe(ground);
      remake(world.physics, walker.id);
      if (steps > 0) await world.advance(steps);
      expect(reads(walker.hero), `${steps} steps`).toEqual(AIR);
      walker.hero.move(ZERO, DT);
      expect(world.ran.at(-1)?.[6], `${steps} steps`).toBe(0);
      expect([other.hero.grounded, other.hero.groundEntity]).toEqual([true, ground]);
    }

    const third = await world.spawnHero(200, 0);
    world.engine.destroyEntity(third.id);
    expect(world.physics.removeBody).toBe(removeBody);
  });

  it("teleport through a wall", async () => {
    const world = await open();
    const ground = await world.floor();
    await world.box(100, 116, -900, TOP);
    const walker = await world.spawnHero();
    await walker.walk(10, 0);
    walker.hero.move(ZERO, DT);
    expect([walker.hero.grounded, world.ran.at(-1)?.[6]]).toEqual([true, 1]);

    teleport(walker.hero, 300, -120);
    expect(world.physics.getPosition(walker.id)).toMatchObject(near(300, -120));
    expect(world.node(walker.id)).toEqual(near(300, -120));
    expect(reads(walker.hero)).toEqual(AIR);

    // The first move, with no step between, is not told that it was on the ground.
    walker.hero.move(ZERO, DT);
    expect([world.ran.at(-1)?.[6], walker.hero.grounded]).toEqual([0, false]);
    await walker.walk(60, 0);
    expect(walker.at()).toEqual({ x: expect.closeTo(300, 3), y: expect.closeTo(0, 0) });
    expect([walker.hero.grounded, walker.hero.groundEntity]).toEqual([true, ground]);

    // The angle is kept.
    const turned = await world.spawnHero(-300, -200);
    world.physics.setKinematicPositionWithAngle(turned.id, -300, -200, 1);
    await world.advance(1);
    teleport(turned.hero, -500, -200);
    expect(world.physics.getPosition(turned.id)?.rotation).toBeCloseTo(1, 5);
    await world.advance(1);
    expect(world.physics.getPosition(turned.id)?.rotation).toBeCloseTo(1, 5);
  });

  it("teleport beats move and factory", async () => {
    const world = await open();
    await world.floor();
    const walker = await world.spawnHero();
    walker.hero.move({ x: 6000, y: 0 }, DT);
    teleport(walker.hero, 300, -40);
    await world.advance(1);
    expect(walker.at()).toEqual(near(300, -40));
    expect(world.node(walker.id)).toEqual(near(300, -40));

    // In the factory, before the first step, with the collider before the call or after it.
    for (const colliderFirst of [true, false]) {
      const x = colliderFirst ? -300 : -100;
      let made: { hero: physics2d.UseCharacterControllerHandle; id: EntityId } | undefined;
      await world.spawn(() => {
        const hero = physics2d.useCharacterController();
        made = { hero, id: useEntityId() };
        if (colliderFirst) physics2d.useBoxCollider({ w: 16, h: 32 });
        teleport(hero, x, 0);
        if (!colliderFirst) physics2d.useBoxCollider({ w: 16, h: 32 });
      });
      if (made === undefined) throw new Error("no hero");
      await world.advance(1);
      expect(world.physics.getPosition(made.id)).toMatchObject(near(x, 0));
      expect(world.node(made.id)).toEqual(near(x, 0));
      made.hero.move(ZERO, DT);
      expect(made.hero.grounded).toBe(true);
    }
  });

  it("teleport per hero and life", async () => {
    const world = await open();
    await world.floor();
    const first = await world.spawnHero(-200, 0);
    const second = await world.spawnHero(200, 0);
    const other = await open();
    await other.floor();
    const twin = await other.spawnHero(200, 0);

    teleport(first.hero, -400, -40);
    await world.advance(1);
    await other.advance(1);
    expect(first.at()).toEqual(near(-400, -40));
    expect([second.at(), world.node(second.id)]).toEqual([near(200, 0), near(200, 0)]);
    expect([twin.at(), other.node(twin.id)]).toEqual([near(200, 0), near(200, 0)]);

    // A pool of one actor: the factory runs once, so one handle serves every life.
    const { setup, made } = world.heroSetup();
    const def = world.define(setup);
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    let id = world.engine.run(() => pool.acquire());
    const { hero, record } = made();

    pool.release(id);
    await world.advance(1);
    const released = world.node(id);
    expect(codeOf(() => hero.teleport(50, -50))).toBe("no error");
    expect(codeOf(() => hero.teleport(Number.NaN, 0))).toBe("no error");
    expect(world.node(id)).toEqual(released);

    id = world.engine.run(() => pool.acquire());
    teleport(hero, 60, -60);
    await world.advance(1);
    expect(world.physics.getPosition(id)).toMatchObject(near(60, -60));
    expect(world.node(id)).toEqual(near(60, -60));

    record.disable();
    expect(codeOf(() => hero.teleport(90, -90))).toBe("no error");
    expect(codeOf(() => hero.teleport(Number.NaN, 0))).toBe("no error");
    expect(world.node(id)).toEqual(near(60, -60));
    record.enable();
    expect(world.physics.getPosition(id)).toMatchObject(near(60, -60));
  });

  it("teleport after destroy and teardown", async () => {
    const world = await open();
    await world.floor();
    const gone = await world.spawnHero();
    expect(typeof gone.hero.teleport, "teleport").toBe("function");
    world.engine.destroyEntity(gone.id);
    expect(codeOf(() => gone.hero.teleport(50, 0))).toBe("no error");

    // The next hero takes the slot: the old handle does not move it.
    const next = await world.spawnHero(200, 0);
    expect(entityIndex(next.id)).toBe(entityIndex(gone.id));
    expect(codeOf(() => gone.hero.teleport(50, 0))).toBe("no error");
    await world.advance(1);
    expect([next.at(), world.node(next.id)]).toEqual([near(200, 0), near(200, 0)]);

    await world.close();
    expect(codeOf(() => next.hero.teleport(50, 0))).toBe("CORE:ENGINE_DISPOSED");
    expect(codeOf(() => next.hero.teleport(Number.NaN, 0))).toBe("CORE:ENGINE_DISPOSED");
  });

  it("a stop ends the heroes, and only one that held its body then says disposed", async () => {
    const world = await open();
    await world.floor();
    const ended: string[] = [];
    const lives = new Map<string, Life>();
    const setup = (name: string) => () => {
      const hero = physics2d.useCharacterController();
      physics2d.useBoxCollider({ w: 16, h: 32 });
      const record = useActorBody2D(physics2d.usePhysics2D());
      lives.set(name, { hero, record, id: useEntityId() });
      onDestroy(() => void ended.push(name));
    };
    await world.advance(1);
    for (const name of ["held", "destroyed", "disabled"]) await world.spawn(setup(name));
    const def = world.define(setup("released"));
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    pool.release(world.engine.run(() => pool.acquire()));
    await world.advance(1);
    const names = ["held", "destroyed", "disabled", "released"];
    const of = (name: string) => {
      const life = lives.get(name);
      if (life === undefined) throw new Error(`no hero ${name}`);
      return life;
    };
    world.engine.destroyEntity(of("destroyed").id);
    of("disabled").record.disable();

    await world.close();
    const codes = (x: number) => names.map((name) => codeOf(() => of(name).hero.teleport(x, 0)));
    const answers = ["CORE:ENGINE_DISPOSED", "no error", "no error", "no error"];
    expect([[...ended].sort(), codes(50), codes(Number.NaN)]).toEqual([
      [...names].sort(),
      answers,
      answers,
    ]);
  });

  it("a faulted stop ends the hero, and its handle says disposed", async () => {
    const world = await open();
    await world.floor();
    let hero: physics2d.UseCharacterControllerHandle | undefined;
    let ended = 0;
    await world.advance(1);
    await world.spawn(() => {
      hero = physics2d.useCharacterController();
      physics2d.useBoxCollider({ w: 16, h: 32 });
      onDestroy(() => void (ended += 1));
    });

    world.engine.errors.emit({ level: "fatal", code: "TEST:FATAL", message: "down" });
    await world.close();
    expect([ended, codeOf(() => hero?.teleport(50, 0))]).toEqual([1, "CORE:ENGINE_DISPOSED"]);
  });

  it("teleport refuses a bad position", async () => {
    const world = await open();
    await world.floor();
    const walker = await world.spawnHero();
    expect(typeof walker.hero.teleport, "teleport").toBe("function");
    walker.hero.move(ZERO, DT);
    const [at, node] = [walker.at(), world.node(walker.id)];
    const past = 1e7 + 1;
    for (const [x, y, field] of [
      [Number.NaN, 0, "x"],
      [0, Number.NaN, "y"],
      [Number.POSITIVE_INFINITY, 0, "x"],
      [0, Number.NEGATIVE_INFINITY, "y"],
      [past, 0, "x"],
      [0, -past, "y"],
    ] as const) {
      const where = `${x} ${y}`;
      expect(() => walker.hero.teleport(x, y), where).toThrow(
        expect.objectContaining({
          code: "PHYSICS2D:INVALID_POSITION",
          message: expect.stringContaining(`teleport field ${field} is`),
        }),
      );
      expect([walker.at(), world.node(walker.id)], where).toEqual([at, node]);
      expect(walker.hero.grounded, where).toBe(true);
    }
    expect(codeOf(() => walker.hero.teleport(1e7, -1e7))).toBe("no error");
    expect(walker.at()).toEqual(near(1e7, -1e7));
  });

  it("teleport does not slide", async () => {
    const world = await open();
    const walker = await world.spawnHero(0, -40);
    const reader = world.engine.tryInject("transform:2d");
    if (reader === undefined) throw new Error("no transform:2d");
    const ref = reader.track(walker.id);
    const out: TransformSample2D = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const seen: number[][] = [];
    world.engine.hooks.hook("engine:render", (alpha: number) => {
      const read = reader.read(ref, out);
      seen.push(read ? [alpha, out.x, out.y] : [alpha, Number.NaN, Number.NaN]);
    });
    await world.advance(3);

    teleport(walker.hero, 300, -120);
    seen.length = 0;
    // Half a step a frame: a render before the step, then alpha 0 and 0.5 after it.
    await world.handle.advance(4, DT / 2);
    const row = (...values: number[]) => values.map((value) => expect.closeTo(value, 3));
    expect(seen).toEqual([
      row(0.5, 0, -40),
      row(0, 300, -120),
      row(0.5, 300, -120),
      row(0, 300, -120),
    ]);
  });
});
