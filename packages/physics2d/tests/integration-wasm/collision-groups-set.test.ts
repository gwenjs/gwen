/**
 * `setGroup` on the handle of a 2D collider. Real plugin and WASM, gravity -10, 60 Hz. The `dev`
 * and `prod` projects of vitest.wasm.config.ts both run this file.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor, defineActorPool, useActorPool } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import type { BodyCollider } from "@gwenjs/physics-core";
import { entityIndex, GwenError, Types, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import {
  defineCollisions,
  useBoxCollider,
  useDynamicBody,
  useSphereCollider,
  useStaticBody,
  type PhysicsGroup,
} from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

/** `ground` holds the balls of `player`, `water` those of `ghost`. */
const Groups = defineCollisions({ player: ["ground"], ground: [], ghost: ["water"], water: [] });

const Marker = defineComponent({
  name: "SetGroup2dMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

afterEach(disposeWorlds);

/** `?.`: with no `setGroup`, a test fails on what it asserts, not on a TypeError. */
const regroup = (collider: BodyCollider, group: PhysicsGroup): void => collider.setGroup?.(group);

const codeOf = (error: unknown) => (error instanceof GwenError ? error.code : error);

function kept<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("the factory kept nothing");
  return value;
}

async function openWorld() {
  const warnings: string[] = [];
  const { handle, wasm } = await openEngine(64, {
    minLevel: "warn",
    providers: [{ handle: (entry) => void warnings.push(entry.message) }],
  });
  const { engine } = handle;
  const gravity = { x: 0, y: -10 };
  await engine.use(Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity }));
  const physics = engine.inject("physics2d");
  const advance = (frames: number) => handle.advance(frames, 1 / 60);
  const y = (id: EntityId) => physics.getPosition(id)?.y ?? Number.NaN;
  const define = async (setup: () => void) => {
    const def = defineActor(Prefab, () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    return def;
  };
  const spawn = (def: Awaited<ReturnType<typeof define>>, x: number, at = 0) =>
    engine.run(() => useActor(def).spawn({ at: [x, at] }));
  const ball = (x: number, group: PhysicsGroup) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "dynamic", x, 1, { fixedRotation: true });
    physics.addBallCollider(id, 0.5, { group });
    return id;
  };
  /** Which of a fresh ball of `player` and one of `ghost` rest on the top at y = 0 around `x`. */
  const holds = async (x = 0) => {
    const balls = { player: ball(x - 0.7, Groups.player), ghost: ball(x + 0.7, Groups.ghost) };
    await advance(60);
    const held = Object.entries(balls).flatMap(([name, id]) =>
      Math.abs(y(id) - 0.5) < 0.1 ? [name] : [],
    );
    for (const id of Object.values(balls)) {
      physics.removeBody(id);
      engine.destroyEntity(id);
    }
    return held;
  };
  const asleep = (id: EntityId) => wasm.physics_is_body_sleeping(entityIndex(id));
  return { engine, physics, advance, y, define, spawn, holds, asleep, warnings };
}

/** A box 4 units wide around `offsetX`, its top at the height of its actor. */
const useGround = (
  options: { group?: PhysicsGroup; layer?: unknown; mask?: unknown },
  offsetX = 0,
) => useBoxCollider({ w: 4, h: 1, offsetX, offsetY: -0.5, ...options });

describe("setGroup on a 2D collider", () => {
  it("set touches", async () => {
    const world = await openWorld();
    const grounds: BodyCollider[] = [];
    const balls: BodyCollider[] = [];
    const ground = await world.define(() => {
      useStaticBody();
      grounds.push(useGround({ group: Groups.ground }));
    });
    const ball = await world.define(() => {
      useDynamicBody({ fixedRotation: true });
      balls.push(useSphereCollider({ radius: 0.5, group: Groups.player }));
    });
    world.spawn(ground, 0);
    world.spawn(ground, 10);
    const first = world.spawn(ball, 0, 0.5);
    const second = world.spawn(ball, 10, 0.5);
    const [floor, other] = [kept(grounds[0]), kept(grounds[1])];
    const own = kept(balls[1]);
    const exits: EntityId[] = [];
    const ownExits: EntityId[] = [];
    floor.onExit((id) => void exits.push(id));
    other.onExit((id) => void ownExits.push(id));
    const rests = (id: EntityId) => Math.abs(world.y(id) - 0.5) < 0.1;
    await world.advance(240);
    const asleep = [world.asleep(first), world.asleep(second)];

    // The ground changes under a sleeping ball.
    regroup(floor, Groups.water);
    await world.advance(60);
    const unlinked = [world.y(first) < -1, rests(second), floor.touching, other.touching];
    const heard = exits.map((id) => id === first);

    regroup(floor, Groups.ground);
    world.physics.teleportBody(first, 0, 1);
    world.physics.setLinearVelocity(first, 0, 0);
    await world.advance(90);
    const relinked = [rests(first), floor.touching];

    // The ball's own collider changes: the other ball of the definition keeps its group.
    const stillAsleep = world.asleep(second);
    regroup(own, Groups.ghost);
    await world.advance(60);
    const fell = [world.y(second) < -1, rests(first), own.touching, ownExits.length];

    expect({ asleep, unlinked, heard, relinked, stillAsleep, fell }).toEqual({
      asleep: [true, true],
      unlinked: [true, true, 0, 1],
      heard: [true],
      relinked: [true, 1],
      stillAsleep: true,
      fell: [true, true, 0, 1],
    });
  });

  it("set over lives", async () => {
    const world = await openWorld();
    let body: ReturnType<typeof useStaticBody> | undefined;
    let collider: BodyCollider | undefined;
    const def = await world.define(() => {
      body = useStaticBody();
      collider = useGround({ group: Groups.ground });
      regroup(collider, Groups.water);
    });
    world.spawn(def, 0);
    const [floor, off] = [kept(collider), kept(body)];
    const found: Record<string, string[]> = { factory: await world.holds() };
    const toggle = (between?: () => void) => {
      floor.enabled = false;
      between?.();
      floor.enabled = true;
    };
    const rebuild = (between?: () => void) => {
      world.engine.run(() => off.disable());
      between?.();
      world.engine.run(() => off.enable());
    };
    regroup(floor, Groups.ground);
    toggle();
    found["enabled off and on"] = await world.holds();
    toggle(() => regroup(floor, Groups.water));
    found["set while disabled"] = await world.holds();
    regroup(floor, Groups.ground);
    rebuild();
    found["body off and on"] = await world.holds();
    rebuild(() => regroup(floor, Groups.water));
    found["set while the body is off"] = await world.holds();

    const pooledWorld = await openWorld();
    let pooled: BodyCollider | undefined;
    const pooledDef = await pooledWorld.define(() => {
      useStaticBody();
      pooled = useGround({ group: Groups.ground });
    });
    const poolDef = defineActorPool(pooledDef, { size: 1 });
    await pooledWorld.engine.use(poolDef.plugin);
    const pool = pooledWorld.engine.run(() => useActorPool(poolDef));
    let id = pooledWorld.engine.run(() => pool.acquire());
    const reuse = async (between?: () => void) => {
      pool.release(id);
      await pooledWorld.advance(1);
      between?.();
      id = pooledWorld.engine.run(() => pool.acquire());
    };
    regroup(kept(pooled), Groups.water);
    await reuse();
    found["pool reuse"] = await pooledWorld.holds();
    await reuse(() => regroup(kept(pooled), Groups.ground));
    found["set while released"] = await pooledWorld.holds();

    expect(found).toEqual({
      factory: ["ghost"],
      "enabled off and on": ["player"],
      "set while disabled": ["ghost"],
      "body off and on": ["player"],
      "set while the body is off": ["ghost"],
      "pool reuse": ["ghost"],
      "set while released": ["player"],
    });
  });

  it("set when gone", async () => {
    const world = await openWorld();
    const made: [left: BodyCollider, right: BodyCollider][] = [];
    const def = await world.define(() => {
      useStaticBody();
      made.push([useGround({ group: Groups.ground }, -3), useGround({ group: Groups.ground }, 3)]);
    });
    const first = world.spawn(def, 0);
    const [left, right] = kept(made[0]);
    left.remove();
    regroup(left, Groups.water);
    const removed = [await world.holds(-3), await world.holds(3)];
    regroup(right, Groups.water);
    const live = await world.holds(3);
    regroup(right, Groups.ground);

    world.engine.destroyEntity(first);
    const next = world.spawn(def, 0);
    const [, heir] = kept(made[1]);
    const same = [entityIndex(next) === entityIndex(first), heir.colliderId === right.colliderId];
    regroup(right, Groups.water);
    const old = await world.holds(3);
    regroup(heir, Groups.water);
    const own = await world.holds(3);

    expect({ removed, live, same, old, own }).toEqual({
      removed: [[], ["player"]],
      live: ["ghost"],
      same: [true, true],
      old: ["player"],
      own: ["ghost"],
    });
  });

  it("set warns for a removed mask only", async () => {
    const found = [];
    // A `mask` is what plain JS can still leave: the types have none.
    for (const options of [{}, { layer: undefined, mask: undefined }, { mask: 0 }]) {
      const world = await openWorld();
      let body: ReturnType<typeof useStaticBody> | undefined;
      let collider: BodyCollider | undefined;
      const def = await world.define(() => {
        body = useStaticBody();
        collider = useGround(options);
      });
      world.spawn(def, 0);
      const before = await world.holds();
      regroup(kept(collider), Groups.water);
      const set = await world.holds();
      world.engine.run(() => kept(body).disable());
      world.engine.run(() => kept(body).enable());
      const later = await world.holds();
      const warned = world.warnings.filter((text) => text.includes("PHYSICS:LAYER_OPTION_REMOVED"));
      found.push({ before, set, later, warned });
    }

    const quiet = { before: ["player", "ghost"], set: ["ghost"], later: ["ghost"], warned: [] };
    const once = __GWEN_DEV__ ? [expect.stringContaining("`group` of `defineCollisions`")] : [];
    expect(found).toEqual([quiet, quiet, { ...quiet, warned: once }]);
  });

  it("set to another table", async () => {
    // A second table, linked by value: its `wet` holds the balls of `ghost`.
    const made: PhysicsGroup[] = [];
    const link = () => void made.push(defineCollisions({ wet: [Groups.ghost] }).wet);
    expect(thrown(link)).toBeUndefined();
    const wet = kept(made[0]);
    const world = await openWorld();
    let body: ReturnType<typeof useStaticBody> | undefined;
    let collider: BodyCollider | undefined;
    const def = await world.define(() => {
      body = useStaticBody();
      collider = useGround({ group: Groups.ground });
    });
    world.spawn(def, 0);
    const [floor, off] = [kept(collider), kept(body)];
    const refused = () => codeOf(thrown(() => regroup(floor, wet)));
    const inWorld = [refused(), await world.holds()];
    regroup(floor, Groups.ground);
    world.engine.run(() => off.disable());
    const code = refused();
    world.engine.run(() => off.enable());
    const whileOff = [code, await world.holds()];

    // A world takes the groups of any table.
    const expected = [undefined, ["ghost"]];
    expect({ inWorld, whileOff }).toEqual({ inWorld: expected, whileOff: expected });
  });
});
