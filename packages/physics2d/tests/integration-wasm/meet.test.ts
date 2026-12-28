/**
 * `hero.onMeet` in 2D: real WASM, real `defineActor`, public entry, dev and production.
 * A hero is a 16 by 32 box, +Y down: at y 0 it rests on a floor, with its gap of 0.32 under it.
 * A step is one `move` of so many pixels, then the frame that takes the body there.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { defineCollisions, type Contact2D } from "@gwenjs/physics-core";
import { entityIndex, Types, type EntityId } from "@gwenjs/schema";
import {
  defineActor,
  defineActorPool,
  definePrefab,
  onDisable,
  useActor,
  useActorPool,
  useEntityId,
  useSelf,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { hotReplaceActor } from "@gwenjs/core/testing";
import { useActorBody2D } from "../../src/plugin/actor-body";
import { disposeWorlds, openEngine } from "../support/build-world";

const DT = 1 / 60;
const TOP = 16.3;
const HERO = { w: 16, h: 32 };
// A pool marks only an actor with a component dormant: without one, its body stays in the world.
const Marker = defineComponent({
  name: "MeetMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Pooled = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

afterEach(disposeWorlds);

type Hero = physics2d.UseCharacterControllerHandle;
type Met = [other: EntityId | undefined, contact: Contact2D];

async function open(config: physics2d.Physics2DConfig = {}) {
  const { handle, wasm, memory } = await openEngine(64);
  const { engine } = handle;
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64, ...config }));
  const physics = engine.inject("physics2d");
  /** The side gravity pulls to: every place is mirrored with it. */
  const down = Math.sign(config.gravity?.y ?? 1);
  const advance = (frames = 1) => handle.advance(frames, DT);
  const define = (factory: () => void, name?: string) => {
    const prefab = definePrefab([]);
    const made = () => {
      factory();
      return {};
    };
    return name === undefined ? defineActor(prefab, made) : defineActor(name, prefab, made);
  };
  const put = (def: ReturnType<typeof define>, x: number, y: number) =>
    engine.run(() => useActor(def).spawn({ at: [x, y * down] }));
  const spawn = async (factory: () => void, x = 0, y = 0) => {
    const def = define(factory);
    await engine.use(def._plugin);
    return put(def, x, y);
  };
  /** A box of `w` by `h` at `(x, y)`, static unless a body composable is given. */
  const box = (
    x: number,
    y: number,
    w = 16,
    h = 16,
    body: () => unknown = () => physics2d.useStaticBody(),
    options: Partial<physics2d.BoxColliderOptions<"2d">> = {},
  ) =>
    spawn(
      () => {
        body();
        physics2d.useBoxCollider({ w, h, ...options });
      },
      x,
      y,
    );
  const floor = () => box(0, TOP + 20, 1800, 40);
  /** A kinematic or dynamic enemy as tall as the hero, too tall to climb, and what drives it. */
  const foe = async (kind: "kinematic" | "dynamic", x: number, y = TOP - 16) => {
    let drive: { setVelocity(vx: number, vy: number): void } | undefined;
    const group = Groups.enemy;
    const id = await box(
      x,
      y,
      16,
      32,
      () => {
        drive = kind === "kinematic" ? physics2d.useKinematicBody() : physics2d.useDynamicBody();
      },
      { group },
    );
    return { id, setVelocity: (vx: number) => drive?.setVelocity(vx, 0) };
  };
  /** A hero and what it was told. `onMeet` is asserted before its first use. */
  const hero = async (x: number, y = 0, more: (id: EntityId) => void = () => {}) => {
    let made: Hero | undefined;
    let own: EntityId | undefined;
    let record: ReturnType<typeof useActorBody2D> | undefined;
    await spawn(
      () => {
        own = useEntityId();
        made = physics2d.useCharacterController();
        physics2d.useBoxCollider(HERO);
        record = useActorBody2D(physics2d.usePhysics2D());
        more(own);
      },
      x,
      y,
    );
    if (made === undefined || own === undefined || record === undefined) throw new Error("no hero");
    const handleOf = made;
    expect(typeof handleOf.onMeet, "onMeet").toBe("function");
    const met: Met[] = [];
    handleOf.onMeet((other, contact) => met.push([other, contact]));
    let speed = 0;
    /** One move of `(dx, dy)` pixels and its frame, `frames` times. */
    const step = async (dx = 0, frames = 1, dy = 0) => {
      for (let frame = 0; frame < frames; frame += 1) {
        handleOf.move({ x: dx / DT, y: (dy * down) / DT }, DT);
        await advance();
      }
    };
    /** `frames` of a game loop with gravity, `dx` pixels per frame. */
    const walk = async (frames: number, dx = 0, each: () => void = () => {}) => {
      for (let frame = 0; frame < frames; frame += 1) {
        each();
        speed = handleOf.grounded ? 0 : speed + 900 * down * DT;
        handleOf.move({ x: dx / DT, y: speed }, DT);
        await advance();
      }
    };
    const told = () => met.map(([other]) => other);
    return { hero: handleOf, id: own, record, met, told, step, walk };
  };
  return {
    handle,
    wasm,
    memory,
    engine,
    physics,
    down,
    advance,
    define,
    put,
    spawn,
    box,
    floor,
    foe,
    hero,
  };
}

const Groups = defineCollisions({ hero: ["enemy"], enemy: [], ghost: [] });
const near = (value: number) => expect.closeTo(value, 3);

describe("hero.onMeet 2D", () => {
  it("lands", async () => {
    for (const gravity of [undefined, { x: 0, y: -490.5 }]) {
      for (const kind of ["kinematic", "dynamic"] as const) {
        const world = await open(gravity === undefined ? {} : { gravity });
        const { down } = world;
        await world.floor();
        const enemy = await world.foe(kind, 0);
        const player = await world.hero(0, -60);
        await world.advance();
        await player.walk(90);
        const what = `${kind} ${down}`;
        expect(player.told(), what).toEqual([enemy.id]);
        const [, contact] = player.met[0] ?? [];
        const read = () => ({ ...contact });
        const first = read();
        expect(first, what).toEqual({
          self: 0,
          otherCollider: 0,
          normalX: near(0),
          normalY: near(-down),
          otherGroup: Groups.enemy,
        });
        await player.walk(5);
        expect(read(), `kept ${what}`).toEqual(first);
        // Kept past the enemy, then past the engine: no expired-contact error.
        world.engine.destroyEntity(enemy.id);
        await world.advance();
        expect(read(), `destroyed ${what}`).toEqual(first);
        await disposeWorlds();
        expect(read(), `disposed ${what}`).toEqual(first);
      }
    }
  });

  it("side, back", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      const still = await open();
      const ground = await still.floor();
      const wall = await still.foe(kind, 10);
      const walker = await still.hero(-20);
      await still.advance();
      await walker.step(1, 40);
      // The floor under the hero is met too.
      expect(walker.told(), kind).toEqual([ground, wall.id]);
      const [, side] = walker.met[1] ?? [];
      expect([side?.normalX, side?.normalY], kind).toEqual([near(-1), near(0)]);

      for (const speed of [6, 30, 100]) {
        const world = await open();
        const floor = await world.floor();
        const enemy = await world.foe(kind, 10);
        const chaser = await world.hero(-20);
        await world.advance();
        for (let frame = 0; frame < 90; frame += 1) {
          enemy.setVelocity(speed);
          await chaser.step((speed + 60) * DT);
        }
        expect(chaser.told(), `${kind} ${speed}`).toEqual([floor, enemy.id]);
      }
    }
  });

  it("walked into", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      const world = await open();
      const floor = await world.floor();
      const enemy = await world.foe(kind, 30);
      const player = await world.hero(0);
      await world.advance();
      for (let frame = 0; frame < 30; frame += 1) {
        enemy.setVelocity(-60);
        await player.step();
      }
      expect(player.told(), kind).toEqual([floor, enemy.id]);
      expect(player.met[1]?.[1].normalX, kind).toBeLessThan(-0.9);
    }
  });

  it("lasting", async () => {
    const flat = await open();
    const floor = await flat.floor();
    const onFlat = await flat.hero(-200);
    await flat.advance();
    await onFlat.walk(300, 0.5);
    expect(onFlat.told(), "flat").toEqual([floor]);

    const hill = await open();
    let slope: EntityId | undefined;
    await hill.spawn(() => {
      slope = useEntityId();
      physics2d.useStaticBody();
      const rise = 500 * Math.tan(Math.PI / 9);
      physics2d.usePolygonCollider({
        points: [
          { x: 0, y: TOP },
          { x: 500, y: TOP },
          { x: 500, y: TOP - rise },
        ],
      });
    });
    const climber = await hill.hero(60, -50);
    await hill.advance();
    await climber.walk(300, 0.5);
    expect(climber.told(), "slope").toEqual([slope]);

    const lift = await open();
    let platform: physics2d.KinematicBodyHandle | undefined;
    const deck = await lift.box(0, TOP + 10, 200, 20, () => {
      platform = physics2d.useKinematicBody();
    });
    const rider = await lift.hero(0);
    await lift.advance();
    for (const vy of [-30, 30]) {
      platform?.setVelocity(0, vy);
      await rider.walk(150);
      expect(rider.hero.grounded, `platform ${vy}`).toBe(true);
    }
    expect(rider.told(), "platform").toEqual([deck]);
  });

  it("parting", async () => {
    const world = await open();
    const floor = await world.floor();
    const twoBoxes = await world.spawn(
      () => {
        physics2d.useKinematicBody();
        physics2d.useBoxCollider({ w: 16, h: 16, offsetY: -8 });
        physics2d.useBoxCollider({ w: 16, h: 16, offsetY: 8 });
      },
      10,
      TOP - 16,
    );
    const player = await world.hero(-20);
    await world.advance();
    await player.step(1, 20);
    expect(player.told()).toEqual([floor, twoBoxes]);
    // 2 px off: listed `touched` 0, which tells nothing and keeps the memory.
    await player.step(-2);
    await player.step(0, 3);
    await player.step(2);
    expect(player.told(), "kept").toEqual([floor, twoBoxes]);
    await player.step(-10);
    await player.step(0, 3);
    await player.step(10);
    expect(player.told(), "parted").toEqual([floor, twoBoxes, twoBoxes]);

    // Never nearer than 2 px: nothing is told.
    const far = await open();
    await far.box(18, 0);
    const stranger = await far.hero(0);
    await far.advance();
    await stranger.step(0, 3);
    expect(stranger.told()).toEqual([]);
  });

  it("grounds", async () => {
    const world = await open();
    const first = await world.box(-120, TOP + 20, 160, 40);
    const second = await world.box(10, TOP + 20, 100, 40);
    const map = physics2d.buildTilemapPhysicsChunks({
      tiles: [1, 1, 1, 1, 1, 1, 1, 1],
      mapWidthTiles: 8,
      mapHeightTiles: 1,
      chunkSizeTiles: 8,
      tileSizePx: 16,
    });
    const [chunk] = map.chunks;
    if (chunk === undefined) throw new Error("no chunk");
    world.physics.loadTilemapPhysicsChunk(chunk, 60, TOP);
    const player = await world.hero(-80);
    await world.advance();
    await player.walk(30, 1);
    // Across the joint and back, never far enough to part from one of the two.
    for (let turn = 0; turn < 3; turn += 1) {
      await player.walk(20, 0.5);
      await player.walk(20, -0.5);
    }
    expect(player.told()).toEqual([first, second]);
    await player.walk(160, 1);
    expect(player.hero.grounded, "on the chunk").toBe(true);
    expect(player.told()).toEqual([first, second]);
  });

  it("order", async () => {
    const world = await open();
    const ahead = await world.box(20, 0);
    const behind = await world.box(-16.2, 0);
    const player = await world.hero(0);
    await world.advance();
    await player.step(10);
    // Those at the start by slot, then what the move hits.
    expect(player.told()).toEqual([behind, ahead]);

    const crowd = await open();
    const over: (EntityId | undefined)[] = [];
    // 17 boxes, 0.15 px over the head.
    for (let index = 0; index < 17; index += 1) {
      over.push(await crowd.box(-7.2 + index * 0.9, -16.4, 0.5, 0.5));
    }
    const crowded = await crowd.hero(0);
    const alone = await crowd.hero(500, -500);
    await crowd.advance();
    await crowded.step(0, 3);
    await alone.step(0, 3);
    expect(crowded.told()).toEqual(over.slice(0, 16));
    expect(alone.told()).toEqual([]);
  });

  it("callbacks", async () => {
    const world = await open();
    const floor = await world.floor();
    await world.advance();
    const heroes: Hero[] = [];
    const def = world.define(() => {
      heroes.push(physics2d.useCharacterController());
      physics2d.useBoxCollider(HERO);
    });
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    let id = world.engine.run(() => pool.acquire({ at: [0, 0] }));
    const [hero] = heroes;
    if (hero === undefined) throw new Error("no hero");
    expect(typeof hero.onMeet, "onMeet").toBe("function");
    const heard: unknown[] = [];
    for (const name of ["a", "b"]) {
      hero.onMeet((other) =>
        heard.push([name, other === floor, hero.grounded, hero.groundEntity === floor]),
      );
    }
    const life = [
      ["a", true, true, true],
      ["b", true, true, true],
    ];
    for (let turn = 0; turn < 3; turn += 1) {
      heard.length = 0;
      expect(hero.grounded).toBe(false);
      hero.move({ x: 0, y: 0 }, DT);
      expect(heard, `life ${turn}`).toEqual(life);
      pool.release(id);
      await world.advance();
      id = world.engine.run(() => pool.acquire({ at: [0, 0] }));
    }

    // Only a dev build swaps.
    if (!__GWEN_DEV__) return;
    const log: string[] = [];
    const swapped: Hero[] = [];
    const version = (name: string) =>
      world.define(() => {
        const made = physics2d.useCharacterController();
        physics2d.useBoxCollider(HERO);
        made.onMeet(() => log.push(name));
        swapped.push(made);
      }, "MeetingHero");
    const [old, next] = [version("old"), version("new")];
    await world.engine.use(old._plugin);
    world.put(old, 200, 0);
    await world.advance();
    swapped[0]?.move({ x: 0, y: 0 }, DT);
    await hotReplaceActor(old, next);
    await world.advance();
    swapped[1]?.move({ x: 0, y: 0 }, DT);
    swapped[0]?.move({ x: 0, y: 0 }, DT);
    expect(log).toEqual(["old", "new"]);
  });

  it("dt 0 tells nothing and forgets nobody", async () => {
    const world = await open();
    const floor = await world.floor();
    const wall = await world.box(22, 0);
    let made: Hero | undefined;
    await world.spawn(() => {
      made = physics2d.useCharacterController();
      physics2d.useBoxCollider(HERO);
    });
    if (made === undefined) throw new Error("no hero");
    await world.advance();
    // A move with no callback: the hero stands on the floor, and nobody was told of it.
    made.move({ x: 0, y: 0 }, DT);
    await world.advance();
    const told: EntityId[] = [];
    made.onMeet((other) => told.push(other));
    made.move({ x: 0, y: 0 }, 0);
    expect(told, "in the pause").toEqual([]);
    // The move hits the wall. It waits for the step: the hero is not on the wall yet.
    made.move({ x: 10 / DT, y: 0 }, DT);
    made.move({ x: 0, y: 0 }, 0);
    made.move({ x: 10 / DT, y: 0 }, DT);
    expect(told, "after the pause").toEqual([floor, wall]);
  });

  it("groups", async () => {
    const world = await open();
    const linked = await world.box(16.2, 0, 16, 16, undefined, { group: Groups.enemy });
    await world.box(-16.2, 0, 16, 16, undefined, { group: Groups.ghost });
    let made: Hero | undefined;
    await world.spawn(() => {
      made = physics2d.useCharacterController();
      physics2d.useBoxCollider({ ...HERO, group: Groups.hero });
    });
    expect(typeof made?.onMeet, "onMeet").toBe("function");
    const told: EntityId[] = [];
    made?.onMeet((other) => told.push(other));
    await world.advance();
    made?.move({ x: 0, y: 0 }, DT);
    expect(told).toEqual([linked]);
  });

  it("hero ends", async () => {
    for (const how of ["despawn", "release", "disable", "removeBody", "teleport"] as const) {
      const world = await open();
      const right = await world.box(16.2, 0);
      const left = await world.box(-16.2, 0);
      let release = (): void => {};
      let act = (): void => {};
      const heard: unknown[] = [];
      const player = await world.hero(0, 0, () => {
        release = useSelf().release;
      });
      player.hero.onMeet((other) => {
        act();
        heard.push(["first", other]);
      });
      player.hero.onMeet((other) => heard.push(["second", other]));
      const acts = {
        despawn: () => world.engine.destroyEntity(player.id),
        release: () => release(),
        disable: () => player.record.disable(),
        removeBody: () => world.physics.removeBody(player.id),
        teleport: () => player.hero.teleport(0, 0),
      };
      act = () => {
        act = () => {};
        acts[how]();
      };
      await world.advance();
      player.hero.move({ x: 0, y: 0 }, DT);
      const cut = [["first", right]];
      if (how === "teleport") cut.push(["second", right]);
      expect(heard, how).toEqual(cut);
      // The callback of the helper is the first one.
      expect(player.told(), how).toEqual([right]);
      // A new body, or the same one: nothing is remembered.
      if (how === "despawn" || how === "release") continue;
      if (how === "disable") player.record.enable();
      if (how === "removeBody") {
        world.physics.addRigidBody(player.id, "kinematic");
        world.physics.addBoxCollider(player.id, 8, 16);
      }
      heard.length = 0;
      await world.advance();
      player.hero.move({ x: 0, y: 0 }, DT);
      expect(heard, `again after ${how}`).toEqual([
        ["first", right],
        ["second", right],
        ["first", left],
        ["second", left],
      ]);
    }
  });

  it("pooled hero released", async () => {
    const world = await open();
    const right = await world.box(16.2, 0);
    const left = await world.box(-16.2, 0);
    await world.advance();
    const errors: unknown[] = [];
    world.engine.hooks.hook("engine:error", (error) => void errors.push(error));
    const heroes: Hero[] = [];
    let disabled = 0;
    const def = defineActor(Pooled, () => {
      heroes.push(physics2d.useCharacterController());
      physics2d.useBoxCollider(HERO);
      onDisable(() => void (disabled += 1));
      return {};
    });
    await world.engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    let id = world.engine.run(() => pool.acquire({ at: [0, 0] }));
    const [hero] = heroes;
    if (hero === undefined) throw new Error("no hero");
    expect(typeof hero.onMeet, "onMeet").toBe("function");
    const told: EntityId[] = [];
    // Released at both meetings: the release waits for the end of the frame.
    hero.onMeet((other) => {
      told.push(other);
      pool.release(id);
    });
    for (let life = 1; life <= 2; life += 1) {
      hero.move({ x: 0, y: 0 }, DT);
      expect(told.splice(0), `life ${life}`).toEqual([right, left]);
      await world.advance();
      expect([disabled, pool.stats().active], `one release, life ${life}`).toEqual([life, 0]);
      id = world.engine.run(() => pool.acquire({ at: [0, 0] }));
    }
    expect(errors).toEqual([]);
  });

  it("killed", async () => {
    const world = await open();
    const first = await world.box(16.2, 0);
    const actor = await world.box(-16.2, 0);
    const loose = world.engine.createEntity();
    world.physics.addRigidBody(loose, "fixed", 0, 24.2);
    world.physics.addBoxCollider(loose, 8, 8);
    const player = await world.hero(0);
    const heard: unknown[] = [];
    player.hero.onMeet((other) => {
      heard.push(["first", other]);
      if (other !== first) return;
      for (const dead of [first, actor, loose]) if (dead) world.engine.destroyEntity(dead);
    });
    player.hero.onMeet((other) => heard.push(["second", other]));
    await world.advance();
    player.hero.move({ x: 0, y: 0 }, DT);
    expect(heard).toEqual([
      ["first", first],
      ["second", first],
    ]);
  });

  it("pooled enemy released", async () => {
    const world = await open();
    const first = await world.box(16.2, 0);
    const shelf = defineActor(Pooled, () => {
      physics2d.useStaticBody();
      physics2d.useBoxCollider({ w: 16, h: 16 });
      return {};
    });
    await world.engine.use(shelf._plugin);
    const poolDef = defineActorPool(shelf, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    const pooled = world.engine.run(() => pool.acquire({ at: [0, -24.2] }));
    const player = await world.hero(0);
    const heard: EntityId[] = [];
    let again = true;
    // Released in the call of another, then in its own: it is there until the end of the frame.
    player.hero.onMeet((other) => {
      heard.push(other);
      pool.release(pooled);
      if (other !== pooled || !again) return;
      again = false;
      player.hero.move({ x: 0, y: 0 }, DT);
    });
    await world.advance();
    player.hero.move({ x: 0, y: 0 }, DT);
    expect(heard, "that move").toEqual([first, pooled]);
    await world.advance();
    // A teleport empties the memory: one still there would stop the hero and be told again.
    player.hero.teleport(0, 0);
    player.hero.move({ x: 0, y: -8 / DT }, DT);
    await world.advance();
    expect(world.physics.getPosition(player.id)?.y, "no body").toBeCloseTo(-8, 1);
    expect(heard, "no call").toEqual([first, pooled, first]);
  });

  it("slot", async () => {
    const world = await open();
    const first = await world.box(16.2, 0);
    const enemy = world.define(() => {
      physics2d.useStaticBody();
      physics2d.useBoxCollider({ w: 16, h: 16 });
    });
    await world.engine.use(enemy._plugin);
    const doomed = world.put(enemy, -16.2, 0);
    const player = await world.hero(0);
    let next: EntityId | undefined;
    player.hero.onMeet(() => {
      if (next !== undefined) return;
      world.engine.destroyEntity(doomed);
      next = world.put(enemy, -16.2, 0);
    });
    await world.advance();
    player.hero.move({ x: 0, y: 0 }, DT);
    expect(next === undefined ? undefined : entityIndex(next)).toBe(entityIndex(doomed));
    expect(player.told()).toEqual([first]);
    await world.advance();
    player.hero.move({ x: 0, y: 0 }, DT);
    expect(player.told()).toEqual([first, next]);
  });

  it("re-entry", async () => {
    for (const how of ["cast and growth", "move"] as const) {
      const world = await open();
      const right = await world.box(16.2, 0);
      const left = await world.box(-16.2, 0);
      const player = await world.hero(0);
      const heard: unknown[] = [];
      player.hero.onMeet((other) => {
        heard.push(other);
        if (other !== right) return;
        physics2d.castRay(world.physics, { origin: { x: -100, y: 0 }, direction: { x: 1, y: 0 } });
        world.memory.grow(1);
        const spawned = world.engine.createEntity();
        world.physics.addRigidBody(spawned, "fixed", 900, 0);
        world.physics.addBoxCollider(spawned, 8, 8);
        if (how === "move") player.hero.move({ x: 0, y: 0 }, DT);
        heard.push("done");
      });
      await world.advance();
      player.hero.move({ x: 0, y: 0 }, DT);
      expect(heard, how).toEqual(how === "move" ? [right, left, "done"] : [right, "done", left]);
      expect(player.told(), how).toEqual([right, left]);
      const normals = new Map(player.met.map(([other, { normalX }]) => [other, normalX]));
      expect([normals.get(right), normals.get(left)], how).toEqual([near(-1), near(1)]);
      player.hero.move({ x: 0, y: 0 }, DT);
      expect(player.met, `no more ${how}`).toHaveLength(2);
    }

    // A bounce between two walls, 8 px free on each side: each is told once, and the calls end.
    const world = await open();
    const right = await world.box(24, 0);
    const left = await world.box(-24, 0);
    const player = await world.hero(0);
    let bouncing = true;
    player.hero.onMeet((_, contact) => {
      // The bound ends the test where the calls would not end.
      if (!bouncing || player.met.length >= 9) return;
      // Away, back and away again: after the calls of the first move, the others forget nobody too.
      for (const way of [20, -20, 20]) {
        player.hero.move({ x: (contact.normalX * way) / DT, y: 0 }, DT);
      }
    });
    await world.advance();
    player.hero.move({ x: 20 / DT, y: 0 }, DT);
    expect(player.told(), "bounce").toEqual([right, left]);
    bouncing = false;
    // The parting of those calls is seen by the next `move()` outside them.
    await world.advance();
    player.hero.move({ x: 0, y: 0 }, DT);
    await world.advance();
    player.hero.move({ x: 20 / DT, y: 0 }, DT);
    expect(player.told(), "after").toEqual([right, left, right]);
  });

  it("throws", async () => {
    const world = await open();
    const right = await world.box(16.2, 0);
    const left = await world.box(-16.2, 0);
    let made: Hero | undefined;
    await world.spawn(() => {
      made = physics2d.useCharacterController();
      physics2d.useBoxCollider(HERO);
    });
    expect(typeof made?.onMeet, "onMeet").toBe("function");
    const heard: EntityId[] = [];
    made?.onMeet((other) => {
      heard.push(other);
      if (other === right) throw new Error("boom");
    });
    await world.advance();
    expect(() => made?.move({ x: 0, y: 0 }, DT)).toThrow("boom");
    expect(heard).toEqual([right]);
    for (let frame = 0; frame < 2; frame += 1) {
      await world.advance();
      made?.move({ x: 0, y: 0 }, DT);
    }
    expect(heard).toEqual([right, left]);
    // A call that threw does not stop the forgetting: what parts is told again.
    const thrown: unknown[] = [];
    for (const dy of [-40, 0, 40, 0, 0]) {
      try {
        made?.move({ x: 0, y: dy / DT }, DT);
      } catch (error) {
        thrown.push(error);
      }
      await world.advance();
    }
    expect([heard.length, thrown.length]).toEqual([4, 1]);
  });

  it("two heroes", async () => {
    const world = await open();
    await world.floor();
    const walker = await world.hero(-20);
    const still = await world.hero(10);
    await world.advance();
    for (let frame = 0; frame < 30; frame += 1) {
      walker.hero.move({ x: 60, y: 0 }, DT);
      still.hero.move({ x: 0, y: 0 }, DT);
      await world.advance();
    }
    expect(walker.told().filter((id) => id === still.id)).toHaveLength(1);
    expect(still.told().filter((id) => id === walker.id)).toHaveLength(1);
  });

  it("engines", async () => {
    const make = async () => {
      const world = await open();
      const wall = await world.box(16.2, 0);
      const player = await world.hero(0);
      await world.advance();
      return { world, wall, player };
    };
    const [one, two] = [await make(), await make()];
    // The same slots in both.
    expect([one.wall, one.player.id]).toEqual([two.wall, two.player.id]);
    await one.player.step();
    await two.player.step();
    expect(one.player.told()).toEqual([one.wall]);
    expect(two.player.told()).toEqual([two.wall]);
    one.player.hero.teleport(0, 0);
    await one.player.step();
    await two.player.step();
    expect([one.player.met.length, two.player.met.length]).toEqual([2, 1]);
    await one.world.handle.dispose();
    await two.player.step();
    expect(two.player.met).toHaveLength(1);
  });

  it("bit 2", async () => {
    const world = await open();
    await world.floor();
    /** Query word 6 of each move Rust ran. */
    const words: (number | undefined)[] = [];
    const run = world.wasm.physics_move_character.bind(world.wasm);
    world.wasm.physics_move_character = (slot) => {
      const at = world.wasm.physics_get_query_buffer_ptr() >>> 0;
      words.push(new Float32Array(world.memory.buffer, at, 7)[6]);
      return run(slot);
    };
    let silent: Hero | undefined;
    await world.spawn(() => {
      silent = physics2d.useCharacterController();
      physics2d.useBoxCollider(HERO);
    }, -200);
    const listening = await world.hero(200);
    await world.advance();
    for (const hero of [silent, listening.hero]) {
      for (let frame = 0; frame < 2; frame += 1) hero?.move({ x: 0, y: 0 }, DT);
    }
    expect(words).toEqual([0, 1, 2, 3]);
  });
});
