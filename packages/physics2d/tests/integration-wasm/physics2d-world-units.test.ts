/**
 * physics2d takes and returns world units (the pixel at zoom 1). Each world has a
 * `pixelsPerMeter` option, default 50, passed to Rapier as the length unit.
 * Every case runs on the real `gwen-core` WASM through `createRealEngine`, at 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { GwenError, type GwenLogEntry } from "@gwenjs/schema";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { GwenPluginOptionsError } from "#gwen/core";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { createTilemapChunkOrchestrator } from "../../src/helpers/orchestration";
import { buildTilemapPhysicsChunks } from "../../src/helpers/tilemap";
import { Physics2DPlugin } from "../../src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../src/systems";
import type { Physics2DAPI, Physics2DConfig } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
/** One second of fall at 9.81 m/s² and 50 world units per metre, measured on the real WASM. */
const FALL_1S_AT_50 = 246.27;
const SUSPECT_COLLIDER = "PHYSICS2D:SUSPECT_COLLIDER_SIZE";
const SUSPECT_GRAVITY = "PHYSICS2D:SUSPECT_GRAVITY";

const Marker = defineComponent({
  name: "PhysicsWorldUnitsMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

const Position2D = defineComponent({
  name: "PhysicsWorldUnitsPosition",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  readonly entries: readonly GwenLogEntry[];
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  for (const handle of handles) await handle.dispose();
});

/** A real physics2d engine whose logger entries are captured. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 64,
    physicsHz: 60,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics2d"), entries };
  } finally {
    if (!installed) await handle.dispose();
  }
}

function position(world: World, id: EntityId): { x: number; y: number } {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return found;
}

/** A dynamic body with one box collider of half-extents `hw` x `hh`. */
function dropBox(world: World, x: number, y: number, hw: number, hh: number): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", x, y);
  world.physics.addBoxCollider(id, hw, hh);
  return id;
}

/** A fixed body with one box collider of half-extents `hw` x `hh`, centred at `x`, `y`. */
function fixedBox(world: World, x: number, y: number, hw: number, hh: number): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "fixed", x, y);
  world.physics.addBoxCollider(id, hw, hh);
  return id;
}

/** A body that never moves, with a box of full size `w` x `h`. */
function sizedBox(world: World, w: number, h: number): void {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", 0, 0, { gravityScale: 0 });
  world.physics.addBoxCollider(id, w / 2, h / 2);
}

/** A body that never moves, with a ball of diameter `diameter`. */
function sizedBall(world: World, diameter: number): void {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", 0, 0, { gravityScale: 0 });
  world.physics.addBallCollider(id, diameter / 2);
}

function suspect(world: World, code: string): string[] {
  return world.entries
    .filter((entry) => entry.level === "warn" && entry.message.startsWith(`[${code}]`))
    .map((entry) => entry.message);
}

async function rejection(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function codeOf(error: unknown): string | undefined {
  return error instanceof GwenError ? error.code : undefined;
}

/** How far a free-falling body has dropped after `frames` steps. Screen down is +y. */
async function fallAfter(world: World, frames: number): Promise<number> {
  const id = world.handle.engine.createEntity();
  const startY = -1e5;
  world.physics.addRigidBody(id, "dynamic", 0, startY);
  world.physics.addBoxCollider(id, 25, 25);
  await world.handle.advance(frames, STEP);
  return position(world, id).y - startY;
}

describe("physics2d world units through the real WASM", () => {
  it("a body in free fall for 1 s under the default gravity ends 246 world units lower", async () => {
    const world = await openWorld();
    const fall = await fallAfter(world, 60);
    expect(fall).toBeCloseTo(FALL_1S_AT_50, 0);
  });

  it("the default gravity is 490.5 world units per second squared", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    world.physics.addRigidBody(id, "dynamic", 0, -1e5);
    world.physics.addBoxCollider(id, 25, 25);
    await world.handle.advance(60, STEP);
    const velocity = world.physics.getLinearVelocity(id);
    expect(velocity?.y).toBeCloseTo(490.5, 0);
  });

  it("a 50-unit box rests on a 50-unit floor with its centre 50 units above the floor centre", async () => {
    const world = await openWorld();
    fixedBox(world, 0, 0, 500, 25);
    const box = dropBox(world, 0, -300, 25, 25);
    await world.handle.advance(180, STEP);
    expect(position(world, box).y).toBeCloseTo(-50, 0);
  });

  it("a 50 x 50 box is one square metre of default density: an impulse of 1 gives it a speed of 1", async () => {
    const world = await openWorld({ gravity: { x: 0, y: 0 } });
    const box = dropBox(world, 0, 0, 25, 25);
    world.physics.applyImpulse(box, 0, 1);
    await world.handle.advance(1, STEP);
    // The world length unit is 50, so the box weighs 1 kg. At length unit 1 it would weigh 2500 kg: 0.0004.
    expect(world.physics.getLinearVelocity(box)?.y).toBeCloseTo(1, 3);
  });

  it("pixelsPerMeter 100 doubles the default gravity: a 1 s fall is 492.5 units", async () => {
    const world = await openWorld({ pixelsPerMeter: 100 });
    const fall = await fallAfter(world, 60);
    expect(fall).toBeCloseTo(2 * FALL_1S_AT_50, 0);
  });

  it("pixelsPerMeter 1 gives the numbers of the metre API: the service reads 1 and a 1 s fall is 4.9", async () => {
    const world = await openWorld({ pixelsPerMeter: 1 });
    expect(world.physics.pixelsPerMeter).toBe(1);
    const fall = await fallAfter(world, 60);
    expect(fall).toBeCloseTo(FALL_1S_AT_50 / 50, 0);
  });

  it("the service reads the configured pixelsPerMeter, and 50 by default", async () => {
    const byDefault = await openWorld();
    expect(byDefault.physics.pixelsPerMeter).toBe(50);
    const configured = await openWorld({ pixelsPerMeter: 100 });
    expect(configured.physics.pixelsPerMeter).toBe(100);
  });

  it("two engines with pixelsPerMeter 1 and 50 keep their own scale", async () => {
    const metres = await openWorld({ pixelsPerMeter: 1 });
    const pixels = await openWorld({ pixelsPerMeter: 50 });
    const metresFall = await fallAfter(metres, 60);
    const pixelsFall = await fallAfter(pixels, 60);
    expect(pixelsFall).toBeCloseTo(FALL_1S_AT_50, 0);
    expect(metresFall).toBeCloseTo(FALL_1S_AT_50 / 50, 0);
  });

  it("installing the plugin again with another pixelsPerMeter reads the new value", async () => {
    const first = await openWorld({ pixelsPerMeter: 50 });
    expect(first.physics.pixelsPerMeter).toBe(50);
    await first.handle.dispose();
    const second = await openWorld({ pixelsPerMeter: 100 });
    expect(second.physics.pixelsPerMeter).toBe(100);
    const fall = await fallAfter(second, 60);
    expect(fall).toBeCloseTo(2 * FALL_1S_AT_50, 0);
  });

  it("gravity 0 holds a body still at any pixelsPerMeter", async () => {
    for (const pixelsPerMeter of [1, 50, 100]) {
      const world = await openWorld({ pixelsPerMeter, gravity: { x: 0, y: 0 } });
      expect(world.physics.pixelsPerMeter).toBe(pixelsPerMeter);
      const id = dropBox(world, 0, 50, 25, 25);
      await world.handle.advance(60, STEP);
      // Guard: a body with no gravity stays where it is, also before the change.
      expect(position(world, id).y).toBeCloseTo(50, 3);
    }
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "pixelsPerMeter %s is refused with CORE:PLUGIN_OPTIONS_INVALID on the path pixelsPerMeter",
    async (value) => {
      const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
      try {
        const caught = await rejection(() =>
          handle.engine.use(Physics2DPlugin({ pixelsPerMeter: value })),
        );
        expect(caught).toBeInstanceOf(GwenPluginOptionsError);
        if (!(caught instanceof GwenPluginOptionsError)) return;
        expect(caught.code).toBe("CORE:PLUGIN_OPTIONS_INVALID");
        expect(caught.issues.map((issue) => issue.path)).toEqual(["pixelsPerMeter"]);
        expect(caught.issues[0]?.expected).toBe("a finite number greater than 0");
      } finally {
        await handle.dispose();
      }
    },
  );

  it("pixelsPerMeter 1e39 is finite but refused by the world with PHYSICS2D:INVALID_LENGTH_UNIT", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
    try {
      const caught = await rejection(() =>
        handle.engine.use(Physics2DPlugin({ pixelsPerMeter: 1e39 })),
      );
      expect(codeOf(caught)).toBe("PHYSICS2D:INVALID_LENGTH_UNIT");
      expect(caught instanceof Error ? caught.message : "").toContain(
        "physics2d length unit is inf; it must be finite and greater than 0",
      );
    } finally {
      await handle.dispose();
    }
  });

  it("the default maxLinearVelocity is 20000 world units per second", async () => {
    const world = await openWorld({ gravity: { x: 0, y: 0 } });
    const id = dropBox(world, 0, 0, 25, 25);
    world.physics.setLinearVelocity(id, 30000, 0);
    await world.handle.advance(2, STEP);
    expect(world.physics.getLinearVelocity(id)?.x).toBeCloseTo(20000, 0);
  });

  it("an initialVelocity of 100 moves the body 100 units in 1 s without gravity", async () => {
    const world = await openWorld();
    const id = world.handle.engine.createEntity();
    world.physics.addRigidBody(id, "dynamic", undefined, undefined, {
      gravityScale: 0,
      initialVelocity: { vx: 100, vy: 0 },
    });
    world.physics.addBallCollider(id, 25, { friction: 0 });
    await world.handle.advance(60, STEP);
    expect(position(world, id).x).toBeCloseTo(100, 0);
  });

  it("a prefab box of hw 25 and hh 25 rests with its centre 25 units above a floor top", async () => {
    const world = await openWorld();
    fixedBox(world, 0, 100, 500, 25);
    const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
      extensions: {
        physics2d: {
          bodyType: "dynamic",
          colliders: [{ shape: "box", hw: 25, hh: 25 }],
        },
      },
    });
    const Crate = defineActor(prefab, () => ({}));
    await world.handle.engine.use(Crate._plugin);
    const id = world.handle.engine.run(() => useActor(Crate).spawn());
    await world.handle.advance(120, STEP);
    expect(position(world, id).y).toBeCloseTo(50, 0);
  });

  it("a prefab initialLinearVelocity of 100 moves the body 100 units in 1 s without gravity", async () => {
    const world = await openWorld();
    const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
      extensions: {
        physics2d: {
          bodyType: "dynamic",
          gravityScale: 0,
          initialLinearVelocity: { x: 100, y: 0 },
          colliders: [{ shape: "ball", radius: 25 }],
        },
      },
    });
    const Bullet = defineActor(prefab, () => ({}));
    await world.handle.engine.use(Bullet._plugin);
    const id = world.handle.engine.run(() => useActor(Bullet).spawn());
    await world.handle.advance(60, STEP);
    expect(position(world, id).x).toBeCloseTo(100, 0);
  });

  it("useDynamicBody with no shape is a one-metre box: it rests 25 units above a floor top", async () => {
    const world = await openWorld();
    fixedBox(world, 0, 100, 500, 25);
    const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
    const Crate = defineActor(prefab, () => {
      useDynamicBody();
      return {};
    });
    await world.handle.engine.use(Crate._plugin);
    const id = world.handle.engine.run(() => useActor(Crate).spawn());
    await world.handle.advance(120, STEP);
    expect(position(world, id).y).toBeCloseTo(50, 0);
  });

  it("useBoxCollider of w 100 and h 20 holds a 50-unit box with its centre 35 units above", async () => {
    const world = await openWorld();
    const prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);
    const Floor = defineActor(prefab, () => {
      useBoxCollider({ w: 100, h: 20 });
      return {};
    });
    await world.handle.engine.use(Floor._plugin);
    world.handle.engine.run(() => useActor(Floor).spawn());
    const box = dropBox(world, 0, -200, 25, 25);
    await world.handle.advance(180, STEP);
    expect(position(world, box).y).toBeCloseTo(-35, 0);
  });

  it("createPhysicsKinematicSyncSystem moves the body to the Position value: 300 for 300", async () => {
    const world = await openWorld({ gravity: { x: 0, y: 0 } });
    await world.handle.engine.use(
      createPhysicsKinematicSyncSystem({ positionComponent: Position2D }),
    );
    const body = world.handle.engine.createEntity();
    world.handle.engine.addComponent(body, Position2D, { x: 0, y: 0 });
    world.physics.addRigidBody(body, "kinematic", 0, 0);
    world.handle.engine.addComponent(body, Position2D, { x: 300, y: 0 });
    await world.handle.advance(2, STEP);
    expect(position(world, body).x).toBeCloseTo(300, 0);
  });

  it("createPhysicsKinematicSyncSystem refuses a pixelsPerMeter option with PHYSICS2D:INVALID_OPTION", () => {
    let caught: unknown;
    try {
      // The option no longer exists in the type: it reaches the system as plain data.
      createPhysicsKinematicSyncSystem({
        ...JSON.parse(`{"pixelsPerMeter":50}`),
        positionComponent: Position2D,
      });
    } catch (error: unknown) {
      caught = error;
    }
    expect(codeOf(caught)).toBe("PHYSICS2D:INVALID_OPTION");
    expect(caught instanceof Error ? caught.message : "").toContain(
      "pixelsPerMeter is set on Physics2DPlugin, not here.",
    );
  });

  it("a tilemap chunk of 16-unit tiles holds a falling box on the tile top, in world units", async () => {
    const world = await openWorld();
    const map = buildTilemapPhysicsChunks({
      tiles: [1, 1, 1, 1, 0, 0, 0, 0],
      mapWidthTiles: 4,
      mapHeightTiles: 2,
      chunkSizeTiles: 4,
      tileSizePx: 16,
    });
    const chunk = map.chunks[0];
    if (chunk === undefined) throw new Error("expected one chunk");
    world.physics.loadTilemapPhysicsChunk(chunk, 0, 0);
    const probe = dropBox(world, 32, -200, 8, 8);
    await world.handle.advance(180, STEP);
    expect(position(world, probe).y).toBeCloseTo(-8, 0);
  });

  it("a tilemap chunk next to the origin chunk is placed one chunk of world units away", async () => {
    const world = await openWorld();
    const orchestrator = createTilemapChunkOrchestrator(world.physics, {
      source: {
        tiles: [1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0],
        mapWidthTiles: 8,
        mapHeightTiles: 2,
        chunkSizeTiles: 4,
        tileSizePx: 16,
      },
    });
    orchestrator.syncVisibleChunks([{ chunkX: 1, chunkY: 0 }]);
    const over = dropBox(world, 96, -200, 8, 8);
    const beside = dropBox(world, 32, -200, 8, 8);
    await world.handle.advance(180, STEP);
    expect(position(world, over).y).toBeCloseTo(-8, 0);
    expect(position(world, over).x).toBeCloseTo(96, 0);
    // Only chunk (1, 0) is loaded: a box over chunk (0, 0) is not held.
    expect(position(world, beside).y).toBeGreaterThan(0);
    orchestrator.dispose();
  });
});

describe("physics2d dev warnings", () => {
  it.runIf(__GWEN_DEV__)(
    "gravity 9.81 at pixelsPerMeter 50 logs PHYSICS2D:SUSPECT_GRAVITY once, gravity 0 and 490.5 log nothing",
    async () => {
      const earthLike = await openWorld({ gravity: { x: 0, y: 9.81 } });
      expect(suspect(earthLike, SUSPECT_GRAVITY)).toHaveLength(1);
      await earthLike.handle.advance(10, STEP);
      expect(suspect(earthLike, SUSPECT_GRAVITY)).toHaveLength(1);
      const zero = await openWorld({ gravity: { x: 0, y: 0 } });
      expect(suspect(zero, SUSPECT_GRAVITY)).toEqual([]);
      const earth = await openWorld({ gravity: { x: 0, y: -490.5 } });
      expect(suspect(earth, SUSPECT_GRAVITY)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a collider of 0.5 world units logs PHYSICS2D:SUSPECT_COLLIDER_SIZE once per engine, one of 2 does not",
    async () => {
      const small = await openWorld();
      sizedBox(small, 0.5, 0.5);
      expect(suspect(small, SUSPECT_COLLIDER)).toHaveLength(1);
      sizedBox(small, 0.5, 0.5);
      expect(suspect(small, SUSPECT_COLLIDER)).toHaveLength(1);
      const fits = await openWorld();
      sizedBox(fits, 2, 2);
      expect(suspect(fits, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "collider lower bound at pixelsPerMeter 50: a 1.99 x 1.99 box warns and a 2 x 2 box does not",
    async () => {
      const under = await openWorld();
      sizedBox(under, 1.99, 1.99);
      expect(suspect(under, SUSPECT_COLLIDER)).toHaveLength(1);
      const at = await openWorld();
      sizedBox(at, 2, 2);
      expect(suspect(at, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "collider lower bound uses the smallest dimension: a 100 x 0.5 box warns and a 100 x 2 box does not",
    async () => {
      const thin = await openWorld();
      sizedBox(thin, 100, 0.5);
      expect(suspect(thin, SUSPECT_COLLIDER)).toHaveLength(1);
      const wide = await openWorld();
      sizedBox(wide, 100, 2);
      expect(suspect(wide, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "collider lower bound on a ball is its diameter: 1.98 warns and 2 does not",
    async () => {
      const under = await openWorld();
      sizedBall(under, 1.98);
      expect(suspect(under, SUSPECT_COLLIDER)).toHaveLength(1);
      const at = await openWorld();
      sizedBall(at, 2);
      expect(suspect(at, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "the collider lower bound follows pixelsPerMeter: 0.03 warns at 1 and 0.5 does not",
    async () => {
      const under = await openWorld({ pixelsPerMeter: 1 });
      sizedBox(under, 0.03, 0.03);
      expect(suspect(under, SUSPECT_COLLIDER)).toHaveLength(1);
      const over = await openWorld({ pixelsPerMeter: 1 });
      sizedBox(over, 0.5, 0.5);
      expect(suspect(over, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "collider upper bound on the smallest dimension: 10001 x 10001 warns, 10000 x 10000 and a 50000 x 10 floor do not",
    async () => {
      const over = await openWorld();
      sizedBox(over, 10001, 10001);
      expect(suspect(over, SUSPECT_COLLIDER)).toHaveLength(1);
      const at = await openWorld();
      sizedBox(at, 10000, 10000);
      expect(suspect(at, SUSPECT_COLLIDER)).toEqual([]);
      const floor = await openWorld();
      sizedBox(floor, 50000, 10);
      expect(suspect(floor, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "collider upper bound on a ball is its diameter: 10001 warns and 10000 does not",
    async () => {
      const over = await openWorld();
      sizedBall(over, 10001);
      expect(suspect(over, SUSPECT_COLLIDER)).toHaveLength(1);
      const at = await openWorld();
      sizedBall(at, 10000);
      expect(suspect(at, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "two undersized colliders on one engine log one SUSPECT_COLLIDER_SIZE line, two engines log one each",
    async () => {
      const first = await openWorld();
      sizedBox(first, 0.5, 0.5);
      sizedBall(first, 0.5);
      sizedBox(first, 1, 1);
      const second = await openWorld();
      sizedBox(second, 0.5, 0.5);
      expect(suspect(first, SUSPECT_COLLIDER)).toHaveLength(1);
      expect(suspect(second, SUSPECT_COLLIDER)).toHaveLength(1);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "gravity warns under 2 * pixelsPerMeter in magnitude: 99.99 warns, 100 does not",
    async () => {
      const under = await openWorld({ gravity: { x: 0, y: -99.99 } });
      expect(suspect(under, SUSPECT_GRAVITY)).toHaveLength(1);
      const at = await openWorld({ gravity: { x: 0, y: -100 } });
      expect(suspect(at, SUSPECT_GRAVITY)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "gravity is measured in magnitude with any sign: a positive y-down 30 warns, 9.81 at pixelsPerMeter 1 does not",
    async () => {
      const yDown = await openWorld({ gravity: { x: 0, y: 30 } });
      expect(suspect(yDown, SUSPECT_GRAVITY)).toHaveLength(1);
      const metres = await openWorld({ pixelsPerMeter: 1, gravity: { x: 0, y: -9.81 } });
      expect(suspect(metres, SUSPECT_GRAVITY)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "the collider warning names the size, the metre value, the bound and the fix",
    async () => {
      const world = await openWorld({ pixelsPerMeter: 100 });
      sizedBox(world, 1.5, 1.5);
      const [line] = suspect(world, SUSPECT_COLLIDER);
      expect(line).toBeDefined();
      expect(line).toContain("1.5");
      expect(line).toContain("0.015");
      expect(line).toContain("4");
      expect(line).toContain("pixelsPerMeter 100");
      expect(line).toContain("world units");
      expect(line).toContain("not metres");
      expect(line).toContain("multiply by pixelsPerMeter");
      expect(line).toContain("pixelsPerMeter: 1");
    },
  );

  it.runIf(__GWEN_DEV__)(
    "the collider warning over the upper bound names the size and the bound, and does not tell to multiply",
    async () => {
      const world = await openWorld();
      sizedBox(world, 10001, 10001);
      const [line] = suspect(world, SUSPECT_COLLIDER);
      expect(line).toBeDefined();
      expect(line).toContain("10001");
      expect(line).toContain("over 10000");
      expect(line).toContain("pixelsPerMeter 50");
      expect(line).toContain("raise pixelsPerMeter");
      expect(line).toContain("suspectWarnings: false");
      expect(line).not.toContain("multiply");
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a plugin installed again on the same engine logs no suspect warning a second time",
    async () => {
      const world = await openWorld({ gravity: { x: 0, y: -9.81 } });
      sizedBox(world, 0.5, 0.5);
      expect(suspect(world, SUSPECT_GRAVITY)).toHaveLength(1);
      expect(suspect(world, SUSPECT_COLLIDER)).toHaveLength(1);
      await world.handle.engine.unuse("physics2d");
      await world.handle.engine.use(
        Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: -9.81 } }),
      );
      sizedBox({ ...world, physics: world.handle.engine.inject("physics2d") }, 0.5, 0.5);
      expect(suspect(world, SUSPECT_GRAVITY)).toHaveLength(1);
      expect(suspect(world, SUSPECT_COLLIDER)).toHaveLength(1);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "the gravity warning names the value, the metre value, the Earth value and the unit",
    async () => {
      const world = await openWorld({ gravity: { x: 0, y: -9.81 } });
      const [line] = suspect(world, SUSPECT_GRAVITY);
      expect(line).toBeDefined();
      expect(line).toContain("9.81");
      expect(line).toContain("0.1962");
      expect(line).toContain("490.5");
      expect(line).toContain("pixelsPerMeter 50");
      expect(line).toContain("world units per second squared");
    },
  );

  it.runIf(__GWEN_DEV__)(
    "suspectWarnings false silences the collider and the gravity warnings of that world only",
    async () => {
      const loud = await openWorld({ gravity: { x: 0, y: -9.81 } });
      sizedBox(loud, 0.5, 0.5);
      expect(suspect(loud, SUSPECT_GRAVITY)).toHaveLength(1);
      expect(suspect(loud, SUSPECT_COLLIDER)).toHaveLength(1);
      const quiet = await openWorld({ gravity: { x: 0, y: -9.81 }, suspectWarnings: false });
      sizedBox(quiet, 0.5, 0.5);
      expect(suspect(quiet, SUSPECT_GRAVITY)).toEqual([]);
      expect(suspect(quiet, SUSPECT_COLLIDER)).toEqual([]);
    },
  );

  it.runIf(__GWEN_DEV__).each([
    ["a string", `"yes"`],
    ["0", "0"],
    ["null", "null"],
  ])(
    "suspectWarnings of %s is refused with CORE:PLUGIN_OPTIONS_INVALID on the path suspectWarnings",
    async (_label, json) => {
      const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
      try {
        const caught = await rejection(() =>
          handle.engine.use(Physics2DPlugin(JSON.parse(`{"suspectWarnings":${json}}`))),
        );
        expect(caught).toBeInstanceOf(GwenPluginOptionsError);
        if (!(caught instanceof GwenPluginOptionsError)) return;
        expect(caught.code).toBe("CORE:PLUGIN_OPTIONS_INVALID");
        expect(caught.issues.map((issue) => issue.path)).toEqual(["suspectWarnings"]);
        expect(caught.issues[0]?.expected).toBe("a boolean");
      } finally {
        await handle.dispose();
      }
    },
  );

  it.runIf(!__GWEN_DEV__)(
    "a production build logs neither suspect warning and still reads pixelsPerMeter",
    async () => {
      const world = await openWorld({ gravity: { x: 0, y: -9.81 } });
      expect(world.physics.pixelsPerMeter).toBe(50);
      sizedBox(world, 0.5, 0.5);
      await world.handle.advance(2, STEP);
      // Guard: production pays nothing and logs nothing, also before the change.
      expect(suspect(world, SUSPECT_GRAVITY)).toEqual([]);
      expect(suspect(world, SUSPECT_COLLIDER)).toEqual([]);
    },
  );
});
