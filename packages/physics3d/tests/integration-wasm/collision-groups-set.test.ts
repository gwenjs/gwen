/**
 * `setGroup` on the handle of a 3D collider. Real plugin and WASM, 60 Hz. The `dev` and `prod`
 * projects of vitest.wasm.config.ts both run this file.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { useActor } from "#gwen/actor";
import type { BodyCollider } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import {
  defineCollisions,
  useBoxCollider,
  useCompoundCollider,
  useDynamicBody,
  useHeightfieldCollider,
  useMeshCollider,
  useSphereCollider,
  useStaticBody,
  type PhysicsGroup,
} from "../../src/index";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** `ground` holds the balls of `player`, `water` those of `ghost`. */
const Groups = defineCollisions({ player: ["ground"], ground: [], ghost: ["water"], water: [] });
/** A second table, the same names: its `wet` holds the balls of `ghost`. */
const OtherTable = defineCollisions({ player: [], ground: [], ghost: [], wet: ["ghost"] });
/** A `layer` and a `mask` that hold the balls of `player`. */
const LISTS = { layer: 2, mask: 1 };

beforeAll(() => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
});

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
});

/** `?.`: with no `setGroup`, a test fails on what it asserts, not on a TypeError. */
const regroup = (collider: BodyCollider, group: PhysicsGroup): void => collider.setGroup?.(group);

function kept<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("the factory kept nothing");
  return value;
}

/** A square 4 m wide at y = 0.5. */
const plane = () => ({
  vertices: new Float32Array([-2, 0.5, -2, 2, 0.5, -2, 2, 0.5, 2, -2, 0.5, 2]),
  indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
});
/** A flat heightfield 4 m wide at y = 0.5. */
const field = () => ({
  heights: new Float32Array(4).fill(0.5),
  rows: 2,
  cols: 2,
  scaleX: 4,
  scaleZ: 4,
});
/** A box 4 m wide around `offsetX`, its top 0.5 above its actor. */
const useGround = (options: { group?: PhysicsGroup; layer?: number; mask?: number }, offsetX = 0) =>
  useBoxCollider({ w: 4, h: 0.5, d: 4, offsetX, offsetY: 0.25, ...options });

/** Loads of a baked mesh that answer only when the test says so. */
function gatedLoads(): () => void {
  const waiting: (() => void)[] = [];
  vi.stubGlobal(
    "fetch",
    () =>
      new Promise<Response>((resolve) => {
        const { vertices, indices } = plane();
        const baked = () => new Uint8Array(build_bvh_buffer(vertices, indices));
        waiting.push(() => resolve(new Response(baked())));
      }),
  );
  return () => {
    for (const end of waiting.splice(0)) end();
  };
}

function helpersOf(world: World) {
  const define = async (setup: () => void) => {
    const def = world.define(setup);
    await world.engine.use(def._plugin);
    return def;
  };
  /** Read by the factories: where the next actor puts what it makes, along x. */
  const place = { x: 0 };
  const spawn = (def: ReturnType<World["define"]>, x: number) => {
    place.x = x;
    return world.engine.run(() => useActor(def).spawn());
  };
  const ball = (x: number, y: number, group: PhysicsGroup) => {
    const id = world.engine.createEntity();
    world.physics.createBody(id, { initialPosition: { x, y, z: 0 } });
    world.physics.addCollider(id, { shape: { type: "sphere", radius: 0.25 }, group });
    return id;
  };
  const remove = (ids: readonly EntityId[]) => {
    for (const id of ids) {
      world.physics.removeBody(id);
      world.engine.destroyEntity(id);
    }
  };
  /** Which of a fresh ball of `player` and one of `ghost` rest on the top at 0.5 around `x`. */
  const holds = async (x = 0) => {
    const balls = [ball(x - 0.4, 1.5, Groups.player), ball(x + 0.4, 1.5, Groups.ghost)];
    await world.advance(60);
    const rests = world.rests(balls);
    remove(balls);
    return ["player", "ghost"].filter((_, i) => rests[i]);
  };
  const heard = new Set<EntityId>();
  world.engine.hooks.hook("physics:collision", (list) => {
    for (const { entityA, entityB } of list) heard.add(entityA).add(entityB);
  });
  /**
   * Which of a ball of `player` and one of `ghost`, both across the top at 0.5 around `x`, touch
   * something over the next steps. Call with no gravity: the balls wait where they are put.
   */
  const touchers = (xs: readonly number[]) => {
    const pairs = xs.map((x) => [
      ball(x - 0.4, 0.6, Groups.player),
      ball(x + 0.4, 0.6, Groups.ghost),
    ]);
    return async () => {
      await world.advance(5);
      const found = pairs.map((pair) =>
        ["player", "ghost"].filter((_, i) => heard.has(kept(pair[i]))),
      );
      remove(pairs.flat());
      return found;
    };
  };
  const warned = () => world.messages("warn").filter((m) => m.includes("PHYSICS:GROUP_AND_LAYER"));
  return { define, place, spawn, holds, touchers, warned };
}

describe("setGroup on a 3D collider", () => {
  it("set touches", async () => {
    const world = await openActorWorld();
    const { define, place, spawn } = helpersOf(world);
    const grounds: BodyCollider[] = [];
    const balls: BodyCollider[] = [];
    const ground = await define(() => {
      useStaticBody();
      grounds.push(useGround({ group: Groups.ground }, place.x));
    });
    const ball = await define(() => {
      useDynamicBody({ initialPosition: { x: place.x, y: 0.75, z: 0 } });
      balls.push(useSphereCollider({ radius: 0.25, group: Groups.player }));
    });
    spawn(ground, 0);
    spawn(ground, 10);
    const first = spawn(ball, 0);
    const second = spawn(ball, 10);
    const [floor, other] = [kept(grounds[0]), kept(grounds[1])];
    const own = kept(balls[1]);
    const exits: EntityId[] = [];
    const ownExits: EntityId[] = [];
    floor.onExit((id) => void exits.push(id));
    other.onExit((id) => void ownExits.push(id));
    const [restsFirst, restsSecond] = [
      () => world.rests([first])[0],
      () => world.rests([second])[0],
    ];
    await world.advance(300);
    const asleep = [first, second].map((id) => world.physics.isBodySleeping(id));

    // The ground changes under a sleeping ball.
    regroup(floor, Groups.water);
    await world.advance(60);
    const unlinked = [world.y(first) < -1, restsSecond(), floor.touching, other.touching];
    const heard = exits.map((id) => id === first);

    regroup(floor, Groups.ground);
    world.physics.setBodyState(first, { position: { x: 0, y: 1, z: 0 } });
    world.physics.setLinearVelocity(first, { x: 0, y: 0, z: 0 });
    await world.advance(90);
    const relinked = [restsFirst(), floor.touching];

    // The ball's own collider changes: the other ball of the definition keeps its group.
    const stillAsleep = world.physics.isBodySleeping(second);
    regroup(own, Groups.ghost);
    await world.advance(60);
    const fell = [world.y(second) < -1, restsFirst(), own.touching, ownExits.length];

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
    const world = await openActorWorld();
    const { define, spawn, holds } = helpersOf(world);
    let body: ReturnType<typeof useStaticBody> | undefined;
    let collider: BodyCollider | undefined;
    const def = await define(() => {
      body = useStaticBody();
      collider = useGround({ group: Groups.ground });
      regroup(collider, Groups.water);
    });
    spawn(def, 0);
    const [floor, off] = [kept(collider), kept(body)];
    const found: Record<string, string[]> = { factory: await holds() };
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
    found["enabled off and on"] = await holds();
    toggle(() => regroup(floor, Groups.water));
    found["set while disabled"] = await holds();
    regroup(floor, Groups.ground);
    rebuild();
    found["body off and on"] = await holds();
    rebuild(() => regroup(floor, Groups.water));
    found["set while the body is off"] = await holds();

    const pooledWorld = await openActorWorld();
    const inPool = helpersOf(pooledWorld);
    let pooled: BodyCollider | undefined;
    const pool = await pooledWorld.pooled(() => {
      useStaticBody();
      pooled = useGround({ group: Groups.ground });
    });
    let id = pool.acquire();
    const reuse = async (between?: () => void) => {
      pool.release(id);
      await pooledWorld.advance(1);
      between?.();
      id = pool.acquire();
    };
    regroup(kept(pooled), Groups.water);
    await reuse();
    found["pool reuse"] = await inPool.holds();
    await reuse(() => regroup(kept(pooled), Groups.ground));
    found["set while released"] = await inPool.holds();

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
    const world = await openActorWorld();
    const { define, spawn, holds } = helpersOf(world);
    const made: [left: BodyCollider, right: BodyCollider][] = [];
    const def = await define(() => {
      useStaticBody();
      made.push([useGround({ group: Groups.ground }, -3), useGround({ group: Groups.ground }, 3)]);
    });
    const first = spawn(def, 0);
    const [left, right] = kept(made[0]);
    left.remove();
    regroup(left, Groups.water);
    const removed = [await holds(-3), await holds(3)];
    regroup(right, Groups.water);
    const live = await holds(3);
    regroup(right, Groups.ground);

    world.engine.destroyEntity(first);
    const next = spawn(def, 0);
    const [, heir] = kept(made[1]);
    const same = [entityIndex(next) === entityIndex(first), heir.colliderId === right.colliderId];
    regroup(right, Groups.water);
    const old = await holds(3);
    regroup(heir, Groups.water);
    const own = await holds(3);

    expect({ removed, live, same, old, own }).toEqual({
      removed: [[], ["player"]],
      live: ["ghost"],
      same: [true, true],
      old: ["player"],
      own: ["ghost"],
    });
  });

  it("set over layer", async () => {
    const world = await openActorWorld();
    const { define, place, spawn, holds, warned } = helpersOf(world);
    const made: { body: ReturnType<typeof useStaticBody>; collider: BodyCollider }[] = [];
    const onCollider = await define(() => {
      made.push({ body: useStaticBody(), collider: useGround(LISTS, place.x) });
    });
    const onBody = await define(() => {
      made.push({ body: useStaticBody(LISTS), collider: useGround({}, place.x) });
    });
    spawn(onCollider, 0);
    spawn(onBody, 10);
    const each = async () => [await holds(0), await holds(10)];
    const before = await each();
    for (const { collider } of made) regroup(collider, Groups.water);
    const set = await each();
    for (const { body } of made) {
      world.engine.run(() => body.disable());
      world.engine.run(() => body.enable());
    }
    const later = await each();

    expect({ before, set, later, warned: warned() }).toEqual({
      before: [["player"], ["player"]],
      set: [["ghost"], ["ghost"]],
      later: [["ghost"], ["ghost"]],
      warned: [],
    });
  });

  it("set 2nd table", async () => {
    const world = await openActorWorld();
    const { define, place, spawn, holds } = helpersOf(world);
    let body: ReturnType<typeof useStaticBody> | undefined;
    let collider: BodyCollider | undefined;
    const def = await define(() => {
      body = useStaticBody();
      collider = useGround({ group: Groups.ground });
    });
    spawn(def, 0);
    const [floor, off] = [kept(collider), kept(body)];
    const refused = (of: BodyCollider) => {
      const error = thrown(() => regroup(of, OtherTable.wet));
      return error === undefined ? undefined : codeOf(error);
    };
    const inWorld = [refused(floor), await holds()];
    regroup(floor, Groups.ground);
    world.engine.run(() => off.disable());
    const code = refused(floor);
    world.engine.run(() => off.enable());
    const whileOff = [code, await holds()];

    // A mesh still loading has no collider in the world: the call throws all the same.
    const answer = gatedLoads();
    let mesh: ReturnType<typeof useMeshCollider> | undefined;
    const loading = await define(() => {
      mesh = useMeshCollider({
        __bvhUrl: "/bvh/second-table.bin",
        offsetX: place.x,
        group: Groups.ground,
      });
    });
    spawn(loading, 10);
    const late = kept(mesh);
    const duringLoad = [late.status, refused(late)];
    answer();
    await late.ready;
    const landed = await holds(10);

    // Production has no check: the bits of the group are used.
    const code2 = __GWEN_DEV__ ? "PHYSICS:SECOND_COLLISION_TABLE" : undefined;
    const held = __GWEN_DEV__ ? ["player"] : ["ghost"];
    expect({ inWorld, whileOff, duringLoad, landed }).toEqual({
      inWorld: [code2, held],
      whileOff: [code2, held],
      duringLoad: ["loading", code2],
      landed: held,
    });
  });

  it("set on mesh", async () => {
    const answer = gatedLoads();
    const world = await openActorWorld(0);
    const { define, place, spawn, touchers, warned } = helpersOf(world);
    const meshes: ReturnType<typeof useMeshCollider>[] = [];
    const onCollider = await define(() => {
      useStaticBody();
      meshes.push(useMeshCollider({ __bvhUrl: "/bvh/own.bin", offsetX: place.x, ...LISTS }));
    });
    const onBody = await define(() => {
      useStaticBody(LISTS);
      meshes.push(useMeshCollider({ __bvhUrl: "/bvh/body.bin", offsetX: place.x }));
    });
    spawn(onCollider, 0);
    spawn(onBody, 10);
    const status = meshes.map((mesh) => mesh.status);
    for (const mesh of meshes) regroup(mesh, Groups.water);
    // The balls are across the mesh when it lands: a step under the old group would touch them.
    const atLanding = touchers([0, 10]);
    answer();
    await Promise.all(meshes.map((mesh) => mesh.ready));
    const loaded = await atLanding();
    const atRebuild = touchers([0, 10]);
    const { vertices, indices } = plane();
    await Promise.all(meshes.map((mesh) => mesh.rebuild(vertices, indices)));
    const rebuilt = await atRebuild();

    expect({ status, loaded, rebuilt, warned: warned() }).toEqual({
      status: ["loading", "loading"],
      loaded: [["ghost"], ["ghost"]],
      rebuilt: [["ghost"], ["ghost"]],
      warned: [],
    });
  });

  it("set on heightfield", async () => {
    // A heightfield takes no offset, and a static body no start pose: one world for each.
    const bodies = { "its own layer and mask": [{}, LISTS], "those of its body": [LISTS, {}] };
    const found: Record<string, unknown> = {};
    for (const [name, [onBody, onCollider]] of Object.entries(bodies)) {
      const world = await openActorWorld(0);
      const { define, spawn, touchers, warned } = helpersOf(world);
      let terrain: ReturnType<typeof useHeightfieldCollider> | undefined;
      const def = await define(() => {
        useStaticBody(onBody);
        terrain = useHeightfieldCollider({ ...field(), ...onCollider });
      });
      spawn(def, 0);
      regroup(kept(terrain), Groups.water);
      const set = await touchers([0])();
      const atUpdate = touchers([0]);
      world.engine.run(() => kept(terrain).update(field().heights));
      found[name] = { set, updated: await atUpdate(), warned: warned() };
    }

    const expected = { set: [["ghost"]], updated: [["ghost"]], warned: [] };
    expect(found).toEqual({ "its own layer and mask": expected, "those of its body": expected });
  });

  it("set on compound", async () => {
    const world = await openActorWorld();
    const { define, spawn, holds } = helpersOf(world);
    let compound: ReturnType<typeof useCompoundCollider> | undefined;
    const def = await define(() => {
      const half = { type: "box", halfX: 1, halfY: 0.25, halfZ: 2, offsetY: 0.25 } as const;
      compound = useCompoundCollider({
        shapes: [
          { ...half, offsetX: -1 },
          { ...half, offsetX: 1 },
        ],
        group: Groups.ground,
      });
    });
    spawn(def, 0);
    regroup(kept(kept(compound).colliders[0]), Groups.water);
    const found = [await holds(-1), await holds(1)];

    expect(found).toEqual([["ghost"], ["player"]]);
  });
});
