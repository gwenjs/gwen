/** `hero.onMeet` in 3D: real WASM, dev and production. At y 0 a hero rests on a floor, +Y up. */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActorPool,
  onDisable,
  useActor,
  useActorPool,
  useEntityId,
  useSelf,
  useTransform3D,
} from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { hotReplaceActor } from "@gwenjs/core/testing";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import {
  defineCollisions,
  useBoxCollider,
  useCapsuleCollider,
  useCharacterController,
  useDynamicBody,
  useKinematicBody,
  useSphereCollider,
  useStaticBody,
  type Contact3D,
  type PhysicsGroup,
  type UseCharacterControllerHandle,
} from "../../src/index";
import { disposeActorWorlds, openActorWorld, thrown, useRecord } from "../support/actor-world";

declare const __GWEN_DEV__: boolean;

const DT = 1 / 60;
/** From a hero to what it touches: over its skin, under 1.25 of it. */
const GAP = 0.022;
const TOP = -0.8 - GAP;
/** From the centre of a hero to the centre of a box 0.6 wide that it touches. */
const SIDE = 0.6 + GAP;
const RADIUS = 0.3;
const CAPSULE = { radius: RADIUS, height: 1 };
const SMALL = { w: 0.6, h: 0.6, d: 0.6 };

afterEach(disposeActorWorlds);

type Hero = UseCharacterControllerHandle;
type Met = [other: EntityId | undefined, contact: Contact3D];
type At = readonly [x: number, y: number, z?: number];

const Groups = defineCollisions({ hero: ["enemy"], enemy: [], ghost: [] });
const SIDES = [
  ["x", -1],
  ["z", -1],
  ["z", 1],
] as const;
const near = (value: number) => expect.closeTo(value, 3);
const place = ([x, y, z = 0]: At) => useTransform3D().setPosition(x, y, z);

async function open() {
  const world = await openActorWorld(-20);
  const { engine } = world;
  const at = (position: At, factory: () => void, name?: string) =>
    world.define(() => {
      place(position);
      factory();
    }, name);
  const put = (def: ReturnType<typeof at>) => engine.run(() => useActor(def).spawn());
  /** A box of `size` at `position`, static unless a body composable is given. */
  const box = (
    position: At,
    size: { w: number; h: number; d: number } = SMALL,
    body: () => unknown = () => useStaticBody(),
    group?: PhysicsGroup,
  ) =>
    world.spawn(() => {
      place(position);
      body();
      useBoxCollider({ ...size, ...(group === undefined ? {} : { group }) });
    });
  const floor = () => box([0, TOP - 0.5], { w: 40, h: 1, d: 40 });
  /** A kinematic or dynamic enemy as tall as the hero, too tall to climb, and what drives it. */
  const foe = async (kind: "kinematic" | "dynamic", x: number, z = 0, more = () => {}) => {
    let drive: { setVelocity(vx: number, vy: number, vz: number): void } | undefined;
    const id = await box(
      [x, TOP + 0.8, z],
      { w: 0.6, h: 1.6, d: 0.6 },
      () => {
        drive = kind === "kinematic" ? useKinematicBody() : useDynamicBody();
        more();
      },
      Groups.enemy,
    );
    return { id, setVelocity: (vx: number) => drive?.setVelocity(vx, 0, 0) };
  };
  /** A hero and what it was told. `onMeet` is asserted before its first use. */
  const hero = async (x: number, y = 0, z = 0, more: () => void = () => {}) => {
    let made: Hero | undefined;
    let own: EntityId | undefined;
    let record: ReturnType<typeof useRecord> | undefined;
    await world.spawn(() => {
      place([x, y, z]);
      own = useEntityId();
      made = useCharacterController();
      more();
      useCapsuleCollider(CAPSULE);
      record = useRecord();
    });
    if (made === undefined || own === undefined || record === undefined) throw new Error("no hero");
    const handleOf = made;
    expect(typeof handleOf.onMeet, "onMeet").toBe("function");
    const met: Met[] = [];
    handleOf.onMeet((other, contact) => met.push([other, contact]));
    let speed = 0;
    /** One move of `(dx, dy, dz)` metres and its frame, `frames` times. */
    const step = async (dx = 0, frames = 1, dy = 0, dz = 0) => {
      for (let frame = 0; frame < frames; frame += 1) {
        handleOf.move({ x: dx / DT, y: dy / DT, z: dz / DT }, DT);
        await world.advance(1);
      }
    };
    const walk = async (frames: number, dx = 0) => {
      for (let frame = 0; frame < frames; frame += 1) {
        speed = handleOf.grounded ? 0 : speed - 20 * DT;
        handleOf.move({ x: dx / DT, y: speed, z: 0 }, DT);
        await world.advance(1);
      }
    };
    const told = () => met.map(([other]) => other);
    return { hero: handleOf, id: own, record, met, told, step, walk };
  };
  const walls = async () => [await box([SIDE, 0]), await box([-SIDE, 0])] as const;
  /** A hero with no callback yet, after `more` in its factory. */
  const bare = async (x = 0, group?: PhysicsGroup, more: (made: Hero) => void = () => {}) => {
    let made: Hero | undefined;
    await world.spawn(() => {
      place([x, 0]);
      made = useCharacterController();
      useCapsuleCollider({ ...CAPSULE, ...(group === undefined ? {} : { group }) });
      more(made);
    });
    expect(typeof made?.onMeet, "onMeet").toBe("function");
    if (made === undefined) throw new Error("no hero");
    return made;
  };
  const pool = async (def: ReturnType<typeof at>) => {
    await engine.use(def._plugin);
    const poolDef = defineActorPool(def, { size: 1 });
    await engine.use(poolDef.plugin);
    return engine.run(() => useActorPool(poolDef));
  };
  const pooledHero = async (more: () => void = () => {}) => {
    const heroes: Hero[] = [];
    const heroPool = await pool(
      world.define(() => {
        heroes.push(useCharacterController());
        useCapsuleCollider(CAPSULE);
        more();
      }),
    );
    const acquire = () => engine.run(() => heroPool.acquire());
    const id = acquire();
    const [hero] = heroes;
    if (hero === undefined) throw new Error("no hero");
    expect(typeof hero.onMeet, "onMeet").toBe("function");
    return { hero, id, acquire, pool: heroPool };
  };
  /** A fixed box of the service, with no actor. */
  const loose = (x: number, y: number, half: number) => {
    const id = engine.createEntity();
    world.physics.createBody(id, { kind: "fixed", initialPosition: { x, y, z: 0 } });
    const shape = { type: "box", halfX: half, halfY: half, halfZ: half } as const;
    world.physics.addCollider(id, { shape });
    return id;
  };
  return { ...world, at, put, box, floor, foe, hero, walls, bare, pool, pooledHero, loose };
}

const still = (hero: Hero) => hero.move({ x: 0, y: 0, z: 0 }, DT);

describe("hero.onMeet 3D", () => {
  it("dt 0 tells nothing and forgets nobody", async () => {
    const world = await open();
    const floor = await world.floor();
    const wall = await world.box([SIDE + 0.1, 0]);
    const hero = await world.bare();
    await world.advance(1);
    // A move with no callback: the hero stands on the floor, and nobody was told of it.
    still(hero);
    await world.advance(1);
    const told: EntityId[] = [];
    hero.onMeet((other) => told.push(other));
    hero.move({ x: 0, y: 0, z: 0 }, 0);
    expect(told, "in the pause").toEqual([]);
    // The move hits the wall. It waits for the step: the hero is not on the wall yet.
    hero.move({ x: 0.2 / DT, y: 0, z: 0 }, DT);
    hero.move({ x: 0, y: 0, z: 0 }, 0);
    hero.move({ x: 0.2 / DT, y: 0, z: 0 }, DT);
    expect(told, "after the pause").toEqual([floor, wall]);
  });

  it("two heroes in a pause are told nothing", async () => {
    const world = await open();
    const floor = await world.floor();
    const mine = await world.box([SIDE, 0]);
    const theirs = await world.box([8 + SIDE, 0]);
    const guide = (made: Hero) => onUpdate((dt) => made.move({ x: 0, y: 0, z: 0 }, dt));
    const first = await world.bare(0, undefined, guide);
    const second = await world.bare(8, undefined, guide);
    // Moves with no callback: nobody is told.
    await world.advance(2);
    const told = [first, second].map((hero) => {
      const list: EntityId[] = [];
      hero.onMeet((other) => list.push(other));
      return list;
    });
    const release = world.engine.time.holdSimulation("pause");
    await world.advance(3);
    expect(told, "in the pause").toEqual([[], []]);
    release();
    await world.advance(1);
    const own = [
      [floor, mine],
      [floor, theirs],
    ];
    expect(told, "after it").toEqual(own);
    // The list written last is the one of the second hero: the first one must not read it.
    const again = world.engine.time.holdSimulation("pause");
    await world.advance(3);
    again();
    expect(told, "in a second pause").toEqual(own);
  });

  it("lands", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      const world = await open();
      await world.floor();
      // A collider id is its place in the actor: the hero touches with 1, the enemy with 2.
      const sensor = () => useSphereCollider({ radius: 0.02, sensor: true });
      const enemy = await world.foe(kind, 0, 0, () => [sensor(), sensor()]);
      const player = await world.hero(0, 2.6, 0, sensor);
      await world.advance(1);
      await player.walk(90);
      expect(player.told(), kind).toEqual([enemy.id]);
      const [, contact] = player.met[0] ?? [];
      const read = () => ({ ...contact });
      const first = read();
      expect(first, kind).toEqual({
        self: 1,
        otherCollider: 2,
        normalX: near(0),
        normalY: near(1),
        normalZ: near(0),
        otherGroup: Groups.enemy,
      });
      await player.walk(5);
      expect(read(), `kept ${kind}`).toEqual(first);
      world.engine.destroyEntity(enemy.id);
      await world.advance(1);
      expect(read(), `destroyed ${kind}`).toEqual(first);
      await world.close();
      expect(read(), `disposed ${kind}`).toEqual(first);
    }
  });

  it("side, back", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      for (const [axis, from] of SIDES) {
        const world = await open();
        const ground = await world.floor();
        const wall = await world.foe(kind, 0);
        const x = axis === "x" ? 1.2 * from : 0;
        const z = axis === "z" ? 1.2 * from : 0;
        const walker = await world.hero(x, 0, z);
        await world.advance(1);
        const way = -0.03 * from;
        await walker.step(axis === "x" ? way : 0, 40, 0, axis === "z" ? way : 0);
        const what = `${kind} ${axis} ${from}`;
        expect(walker.told(), what).toEqual([ground, wall.id]);
        const [, side] = walker.met[1] ?? [];
        expect([side?.normalX, side?.normalY, side?.normalZ], what).toEqual([
          near(axis === "x" ? from : 0),
          near(0),
          near(axis === "z" ? from : 0),
        ]);
      }

      for (const speed of [0.1, 0.5, 2]) {
        const world = await open();
        const floor = await world.floor();
        const enemy = await world.foe(kind, 0);
        const chaser = await world.hero(-1.2);
        await world.advance(1);
        for (let frame = 0; frame < 90; frame += 1) {
          enemy.setVelocity(speed);
          await chaser.step((speed + 1) * DT);
        }
        expect(chaser.told(), `${kind} ${speed}`).toEqual([floor, enemy.id]);
      }
    }
  });

  it("walked into", async () => {
    for (const kind of ["kinematic", "dynamic"] as const) {
      const world = await open();
      const floor = await world.floor();
      const enemy = await world.foe(kind, 1.2);
      const player = await world.hero(0);
      await world.advance(1);
      for (let frame = 0; frame < 30; frame += 1) {
        enemy.setVelocity(-1.5);
        await player.step();
      }
      expect(player.told(), kind).toEqual([floor, enemy.id]);
      expect(player.met[1]?.[1].normalX, kind).toBeLessThan(-0.9);
    }
  });

  it("lasting", async () => {
    const flat = await open();
    const floor = await flat.floor();
    const onFlat = await flat.hero(-2);
    await flat.advance(1);
    await onFlat.walk(300, 0.01);
    expect(onFlat.told(), "flat").toEqual([floor]);

    const hill = await open();
    const tilt = Math.PI / 9;
    const slope = await hill.box([0, 0], { w: 20, h: 1, d: 4 }, () => {
      useStaticBody();
      useTransform3D().setRotation(0, 0, Math.sin(tilt / 2), Math.cos(tilt / 2));
    });
    const climber = await hill.hero(-2, 1);
    await hill.advance(1);
    await climber.walk(300, 0.01);
    expect(climber.told(), "slope").toEqual([slope]);
    const heightOf = (world: typeof hill, id: EntityId) =>
      world.physics.getBodyState(id)?.position.y ?? Number.NaN;
    expect(heightOf(hill, climber.id), "climbed").toBeGreaterThan(1.4);

    const lift = await open();
    let platform: ReturnType<typeof useKinematicBody> | undefined;
    const deck = await lift.box([0, TOP - 0.25], { w: 6, h: 0.5, d: 6 }, () => {
      platform = useKinematicBody();
    });
    const rider = await lift.hero(0);
    await lift.advance(1);
    for (const vy of [-0.5, 0.5]) {
      platform?.setVelocity(0, vy, 0);
      await rider.walk(150);
      expect(rider.hero.grounded, `platform ${vy}`).toBe(true);
      expect(heightOf(lift, rider.id), `height ${vy}`).toBeCloseTo(vy < 0 ? -1.25 : 0, 0);
    }
    expect(rider.told(), "platform").toEqual([deck]);
  });

  it("parting", async () => {
    const world = await open();
    const floor = await world.floor();
    const twoBoxes = await world.spawn(() => {
      place([0, TOP + 0.8]);
      // Static: a hero on a floor misses its first move away from a kinematic body.
      useStaticBody();
      useBoxCollider({ w: 0.6, h: 0.8, d: 0.6, offsetY: -0.4 });
      useBoxCollider({ w: 0.6, h: 0.8, d: 0.6, offsetY: 0.4 });
    });
    const player = await world.hero(-1.2);
    await world.advance(1);
    await player.step(0.03, 30);
    expect(player.told()).toEqual([floor, twoBoxes]);
    // 4 cm off: listed `touched` 0, which tells nothing and keeps the memory.
    await player.step(-0.04);
    await player.step(0, 3);
    await player.step(0.04);
    expect(player.told(), "kept").toEqual([floor, twoBoxes]);
    await player.step(-0.3);
    await player.step(0, 3);
    // A little past the wall, so the cast hits it.
    await player.step(0.32);
    expect(player.told(), "parted").toEqual([floor, twoBoxes, twoBoxes]);

    // Never nearer than 5 cm: nothing is told.
    const far = await open();
    await far.box([0.65, 0]);
    const stranger = await far.hero(0);
    await far.advance(1);
    await stranger.step(0, 3);
    expect(stranger.told()).toEqual([]);
  });

  it("grounds", async () => {
    const world = await open();
    const half = { w: 6, h: 1, d: 6 };
    const first = await world.box([-3, TOP - 0.5], half);
    const second = await world.box([3, TOP - 0.5], half);
    const player = await world.hero(-0.8);
    await world.advance(1);
    await player.walk(30, 0.03);
    // Across the joint and back, never far enough to part from one of the two.
    for (let turn = 0; turn < 3; turn += 1) {
      await player.walk(20, -0.01);
      await player.walk(20, 0.01);
    }
    expect(player.told()).toEqual([first, second]);
    await player.walk(100, 0.02);
    expect(player.hero.grounded, "on the second").toBe(true);
    expect(player.told()).toEqual([first, second]);
  });

  it("order", async () => {
    const world = await open();
    const ahead = await world.box([SIDE + 0.5, 0]);
    const behind = await world.box([-SIDE, 0]);
    const player = await world.hero(0);
    await world.advance(1);
    await player.step(0.8);
    expect(player.told()).toEqual([behind, ahead]);

    const crowd = await open();
    const around: EntityId[] = [];
    for (let index = 0; index < 17; index += 1) {
      const angle = (index * 2 * Math.PI) / 17;
      const away = RADIUS + GAP + 0.02;
      around.push(
        await crowd.spawn(() => {
          place([away * Math.cos(angle), 0, away * Math.sin(angle)]);
          useSphereCollider({ radius: 0.02 });
        }),
      );
    }
    const crowded = await crowd.hero(0);
    const alone = await crowd.hero(20);
    await crowd.advance(1);
    await crowded.step(0, 3);
    await alone.step(0, 3);
    expect(crowded.told()).toEqual(around.slice(0, 16));
    expect(alone.told()).toEqual([]);
  });

  it("callbacks", async () => {
    const world = await open();
    const floor = await world.floor();
    await world.advance(1);
    const pooled = await world.pooledHero();
    const { hero } = pooled;
    let { id } = pooled;
    const heard: unknown[] = [];
    for (const name of ["a", "b"]) {
      hero.onMeet((other) =>
        heard.push([name, other === floor, hero.grounded, hero.groundEntity === floor]),
      );
    }
    const life = ["a", "b"].map((name) => [name, true, true, true]);
    for (let turn = 0; turn < 3; turn += 1) {
      heard.length = 0;
      expect(hero.grounded).toBe(false);
      still(hero);
      expect(heard, `life ${turn}`).toEqual(life);
      pooled.pool.release(id);
      await world.advance(1);
      id = pooled.acquire();
    }

    if (!__GWEN_DEV__) return;
    const log: string[] = [];
    const swapped: Hero[] = [];
    const version = (name: string) =>
      world.at(
        [4, 0],
        () => {
          const made = useCharacterController();
          useCapsuleCollider(CAPSULE);
          made.onMeet(() => log.push(name));
          swapped.push(made);
        },
        "MeetingHero",
      );
    const [old, next] = [version("old"), version("new")];
    await world.engine.use(old._plugin);
    world.put(old);
    await world.advance(1);
    for (const made of swapped) still(made);
    await hotReplaceActor(old, next);
    await world.advance(1);
    for (const made of [...swapped].reverse()) still(made);
    expect(log).toEqual(["old", "new"]);
  });

  it("groups", async () => {
    const world = await open();
    const linked = await world.box([SIDE, 0], SMALL, undefined, Groups.enemy);
    await world.box([-SIDE, 0], SMALL, undefined, Groups.ghost);
    const made = await world.bare(0, Groups.hero);
    const told: EntityId[] = [];
    made.onMeet((other) => told.push(other));
    await world.advance(1);
    made.move({ x: 0, y: 0, z: 0 }, DT);
    expect(told).toEqual([linked]);
  });

  it("hero ends", async () => {
    for (const how of ["despawn", "release", "disable", "removeBody", "teleport"] as const) {
      const world = await open();
      const [right, left] = await world.walls();
      let release = (): void => {};
      let act = (): void => {};
      const heard: unknown[] = [];
      const player = await world.hero(0, 0, 0, () => {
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
        teleport: () => player.hero.teleport(0, 0, 0),
      };
      act = () => {
        act = () => {};
        acts[how]();
      };
      await world.advance(1);
      still(player.hero);
      const cut = [["first", right]];
      if (how === "teleport") cut.push(["second", right]);
      expect(heard, how).toEqual(cut);
      expect(player.told(), how).toEqual([right]);
      // A new body, or the same one: nothing is remembered.
      if (how === "despawn" || how === "release") continue;
      // The body of a `removeBody` comes back with the record, off then on.
      if (how === "removeBody") player.record.disable();
      if (how !== "teleport") player.record.enable();
      heard.length = 0;
      await world.advance(1);
      still(player.hero);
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
    const [right, left] = await world.walls();
    await world.advance(1);
    const errors: unknown[] = [];
    world.engine.hooks.hook("engine:error", (error) => void errors.push(error));
    let disabled = 0;
    const pooled = await world.pooledHero(() => onDisable(() => void (disabled += 1)));
    const { hero, pool } = pooled;
    let { id } = pooled;
    const told: EntityId[] = [];
    // Released at both meetings: the release waits for the end of the frame.
    hero.onMeet((other) => {
      told.push(other);
      pool.release(id);
    });
    for (let life = 1; life <= 2; life += 1) {
      still(hero);
      expect(told.splice(0), `life ${life}`).toEqual([right, left]);
      await world.advance(1);
      expect([disabled, pool.stats().active], `one release, life ${life}`).toEqual([life, 0]);
      id = pooled.acquire();
    }
    expect(errors).toEqual([]);
  });

  it("killed", async () => {
    const world = await open();
    const first = await world.box([SIDE, 0]);
    const actor = await world.box([-SIDE, 0]);
    const loose = world.loose(0, TOP - 0.2, 0.2);
    const player = await world.hero(0);
    const heard: unknown[] = [];
    player.hero.onMeet((other) => {
      heard.push(["first", other]);
      if (other !== first) return;
      for (const dead of [first, actor, loose]) world.engine.destroyEntity(dead);
    });
    player.hero.onMeet((other) => heard.push(["second", other]));
    await world.advance(1);
    still(player.hero);
    expect(heard).toEqual([
      ["first", first],
      ["second", first],
    ]);
  });

  it("pooled enemy released", async () => {
    const world = await open();
    const first = await world.box([SIDE, 0]);
    const shelf = world.at([0, 0.8 + GAP + 0.2], () => {
      useStaticBody();
      useBoxCollider({ w: 0.6, h: 0.4, d: 0.6 });
    });
    const pool = await world.pool(shelf);
    const pooled = world.engine.run(() => pool.acquire());
    const player = await world.hero(0);
    const heard: EntityId[] = [];
    let again = true;
    // Released in the call of another, then in its own: it is there until the end of the frame.
    player.hero.onMeet((other) => {
      heard.push(other);
      pool.release(pooled);
      if (other !== pooled || !again) return;
      again = false;
      still(player.hero);
    });
    await world.advance(1);
    still(player.hero);
    expect(heard, "that move").toEqual([first, pooled]);
    // The step that follows the release takes its body out of what a move hits.
    await world.advance(2);
    // A teleport empties the memory: one still there would stop the hero and be told again.
    player.hero.teleport(0, 0, 0);
    player.hero.move({ x: 0, y: 0.5 / DT, z: 0 }, DT);
    await world.advance(1);
    expect(world.physics.getBodyState(player.id)?.position.y, "no body").toBeCloseTo(0.5, 1);
    expect(heard, "no call").toEqual([first, pooled, first]);
  });

  it("slot", async () => {
    const world = await open();
    const first = await world.box([SIDE, 0]);
    const enemy = world.at([-SIDE, 0], () => {
      useStaticBody();
      useBoxCollider(SMALL);
    });
    await world.engine.use(enemy._plugin);
    const doomed = world.put(enemy);
    const player = await world.hero(0);
    let next: EntityId | undefined;
    player.hero.onMeet(() => {
      if (next !== undefined) return;
      world.engine.destroyEntity(doomed);
      next = world.put(enemy);
    });
    await world.advance(1);
    still(player.hero);
    expect(next === undefined ? undefined : entityIndex(next)).toBe(entityIndex(doomed));
    expect(player.told()).toEqual([first]);
    await world.advance(1);
    still(player.hero);
    expect(player.told()).toEqual([first, next]);
  });

  it("re-entry", async () => {
    for (const how of ["cast and growth", "move"] as const) {
      const world = await open();
      const [right, left] = await world.walls();
      const player = await world.hero(0);
      const heard: unknown[] = [];
      player.hero.onMeet((other) => {
        heard.push(other);
        if (other !== right) return;
        world.physics.castRay({ x: -100, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 200);
        world.memory.grow(1);
        world.loose(30, 0, 0.1);
        if (how === "move") still(player.hero);
        heard.push("done");
      });
      await world.advance(1);
      still(player.hero);
      expect(heard, how).toEqual(how === "move" ? [right, left, "done"] : [right, "done", left]);
      expect(player.told(), how).toEqual([right, left]);
      const normals = new Map(player.met.map(([other, { normalX }]) => [other, normalX]));
      expect([normals.get(right), normals.get(left)], how).toEqual([near(-1), near(1)]);
      still(player.hero);
      expect(player.met, `no more ${how}`).toHaveLength(2);
    }

    // A bounce between two walls, 0.25 m free on each side: each is told once, the calls end.
    const world = await open();
    const right = await world.box([0.85, 0]);
    const left = await world.box([-0.85, 0]);
    const player = await world.hero(0);
    let bouncing = true;
    player.hero.onMeet((_, contact) => {
      if (!bouncing || player.met.length >= 9) return;
      // Away, back and away again: after the calls of the first move, the others forget nobody too.
      for (const way of [0.6, -0.6, 0.6]) {
        player.hero.move({ x: (contact.normalX * way) / DT, y: 0, z: 0 }, DT);
      }
    });
    await world.advance(1);
    player.hero.move({ x: 0.6 / DT, y: 0, z: 0 }, DT);
    expect(player.told(), "bounce").toEqual([right, left]);
    bouncing = false;
    // The parting of those calls is seen by the next `move()` outside them.
    await world.advance(1);
    still(player.hero);
    await world.advance(1);
    player.hero.move({ x: 0.6 / DT, y: 0, z: 0 }, DT);
    expect(player.told(), "after").toEqual([right, left, right]);
  });

  it("throws", async () => {
    const world = await open();
    const [right, left] = await world.walls();
    const made = await world.bare();
    const heard: EntityId[] = [];
    made.onMeet((other) => {
      heard.push(other);
      if (other === right) throw new Error("boom");
    });
    await world.advance(1);
    expect(() => made.move({ x: 0, y: 0, z: 0 }, DT)).toThrow("boom");
    expect(heard).toEqual([right]);
    for (let frame = 0; frame < 2; frame += 1) {
      await world.advance(1);
      made.move({ x: 0, y: 0, z: 0 }, DT);
    }
    expect(heard).toEqual([right, left]);
    // A call that threw does not stop the forgetting: what parts is told again.
    const failures: unknown[] = [];
    for (const dy of [1.5, 0, -1.5, 0, 0]) {
      failures.push(thrown(() => made.move({ x: 0, y: dy / DT, z: 0 }, DT)));
      await world.advance(1);
    }
    expect([heard.length, failures.filter(Boolean).length]).toEqual([4, 1]);
  });

  it("two heroes", async () => {
    const world = await open();
    await world.floor();
    const walker = await world.hero(-1);
    const waiter = await world.hero(0);
    await world.advance(1);
    for (let frame = 0; frame < 30; frame += 1) {
      walker.hero.move({ x: 1.2, y: 0, z: 0 }, DT);
      still(waiter.hero);
      await world.advance(1);
    }
    expect(walker.told().filter((id) => id === waiter.id)).toHaveLength(1);
    expect(waiter.told().filter((id) => id === walker.id)).toHaveLength(1);
  });

  it("engines", async () => {
    const make = async () => {
      const world = await open();
      const wall = await world.box([SIDE, 0]);
      const player = await world.hero(0);
      await world.advance(1);
      return { world, wall, player };
    };
    const [one, two] = [await make(), await make()];
    expect([one.wall, one.player.id]).toEqual([two.wall, two.player.id]);
    await one.player.step();
    await two.player.step();
    expect(one.player.told()).toEqual([one.wall]);
    expect(two.player.told()).toEqual([two.wall]);
    one.player.hero.teleport(0, 0, 0);
    await one.player.step();
    await two.player.step();
    expect([one.player.met.length, two.player.met.length]).toEqual([2, 1]);
    await one.world.close();
    await two.player.step();
    expect(two.player.met).toHaveLength(1);
  });

  it("removed controller", async () => {
    const world = await open();
    const wall = await world.box([SIDE, 0]);
    await world.box([10 + SIDE, 0]);
    const player = await world.hero(0);
    const other = await world.hero(10);
    const bare = await world.box([20, 0], SMALL, () => useKinematicBody());
    await world.advance(1);
    /** The other hero moves, its list is the last one written, then this one moves. */
    const afterTheOther = async () => {
      await other.step();
      await player.step();
    };
    await player.step();
    expect(player.told()).toEqual([wall]);
    player.hero.teleport(0, 0, 0);
    world.physics.removeCharacterController(player.id);
    await afterTheOther();
    expect(player.told(), "removed").toEqual([wall]);
    world.physics.addCharacterController(player.id);
    await afterTheOther();
    expect(player.told(), "added again").toEqual([wall, wall]);
    // Its slot serves another body: the handle of the hero moves no more.
    player.hero.teleport(0, 0, 0);
    world.physics.removeCharacterController(player.id);
    world.physics.addCharacterController(bare);
    world.physics.addCharacterController(player.id);
    await afterTheOther();
    expect(player.told(), "another slot").toEqual([wall, wall]);
  });

  it("listen", async () => {
    const world = await open();
    const asked: [slot: number, on: boolean][] = [];
    const listen = world.wasm.physics3d_character_listen.bind(world.wasm);
    world.wasm.physics3d_character_listen = (slot, on) => {
      asked.push([slot, on]);
      listen(slot, on);
    };
    const wall = await world.box([SIDE, 0]);
    const wallOfOther = await world.box([10 + SIDE, 0]);
    const silent = await world.bare(-10);
    const player = await world.hero(0);
    const other = await world.hero(10);
    await world.advance(1);
    const slot = entityIndex(player.id);
    for (let frame = 0; frame < 2; frame += 1) {
      still(silent);
      still(player.hero);
    }
    // Only the hero with a callback, and once.
    expect(asked).toEqual([[slot, true]]);
    player.record.disable();
    player.record.enable();
    await world.advance(1);
    still(player.hero);
    expect(asked, "a new body").toEqual(Array(2).fill([slot, true]));

    // The service replaces the controller on the same body: its own meetings, not the other's.
    player.hero.teleport(0, 0, 0);
    await other.step();
    world.physics.addCharacterController(player.id);
    player.met.length = 0;
    await player.step();
    expect(player.told(), "replaced").toEqual([wall]);
    expect(other.told()).toEqual([wallOfOther]);

    // `onMeet` in the factory, then where no controller is there to ask: nothing is thrown.
    const heard: EntityId[] = [];
    const early = await world.bare(0, undefined, (made) => made.onMeet((met) => heard.push(met)));
    await world.advance(1);
    still(early);
    expect(heard).toContain(wall);
    const nothing = () => {};
    player.record.disable();
    expect(() => player.hero.onMeet(nothing), "disabled").not.toThrow();
    player.record.enable();
    world.physics.removeCharacterController(player.id);
    expect(() => player.hero.onMeet(nothing), "controller removed").not.toThrow();
    world.physics.removeBody(player.id);
    expect(() => player.hero.onMeet(nothing), "body removed").not.toThrow();
    await world.close();
    expect(() => player.hero.onMeet(nothing), "after teardown").not.toThrow();
  });
});
