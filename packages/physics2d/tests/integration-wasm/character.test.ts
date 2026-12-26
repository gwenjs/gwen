/**
 * `useCharacterController` in 2D: real WASM, real `defineActor`, public entry, dev and production.
 * Each hero is a 16 by 32 box at 50 world units per metre, +Y down: at y 0 it rests on a floor.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { entityIndex, GwenError, Types, type EntityId } from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useEntityId,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { onUpdate } from "#gwen/system";
import { createRealEngine, hotReplaceActor, type RealEngineHandle } from "@gwenjs/core/testing";
import { useActorBody2D } from "../../src/plugin/actor-body";
import type { Physics2DWasmBridge } from "../../src/plugin/wasm-surface";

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
const opened: RealEngineHandle[] = [];

afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

const isPhysics2d = (engine: object): engine is Physics2DWasmBridge => "physics_step" in engine;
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
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  opened.push(handle);
  const { engine } = handle;
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64, ...config }));
  const physics = engine.inject("physics2d");
  const wasm = handle.bridge.engine();
  const memory = handle.bridge.getLinearMemory();
  if (!isPhysics2d(wasm) || !(memory instanceof WebAssembly.Memory)) throw new Error("no 2D");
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
  const close = async () => {
    opened.splice(opened.indexOf(handle), 1);
    await handle.dispose();
  };
  return {
    ...{ engine, physics, memory, ran, down, define, spawnDef, spawn, advance, close },
    ...{ solid, box, floor, ramp, heroSetup, spawnHero },
  };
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
    // A refused move leaves the last answer, and `dt` 0 is a move.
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
});
