/**
 * A pause and the 2D hero: `move(v, 0)` does nothing. Real WASM, real `defineActor`, public entry,
 * dev and production. The hero is a 16 by 32 box, +Y down: at y 0 it rests on a floor.
 */
import { afterEach, describe, expect, it } from "vitest";

import * as physics2d from "@gwenjs/physics2d";
import { GwenError, type EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { disposeWorlds, openEngine } from "../support/build-world";

const DT = 1 / 60;
const TOP = 16.3;
const ZERO = { x: 0, y: 0 };
const AIR = [false, null, null];
/** The two ways a game stops its time for a while. Each returns what ends it. */
const PAUSES = ["hold", "scale"] as const;
type Pause = (typeof PAUSES)[number];

afterEach(disposeWorlds);

const reads = (hero: physics2d.UseCharacterControllerHandle) => [
  hero.grounded,
  hero.groundNormal,
  hero.groundEntity,
];

function codeOf(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error instanceof GwenError ? error.code : String(error);
  }
  return "no error";
}

async function open() {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  await engine.use(physics2d.Physics2DPlugin({ maxEntities: 64 }));
  const physics = engine.inject("physics2d");
  const advance = (frames: number) => handle.advance(frames, DT);
  const spawn = async (setup: () => void, x: number, y: number) => {
    const def = defineActor(definePrefab([]), () => {
      setup();
      return {};
    });
    await engine.use(def._plugin);
    engine.run(() => useActor(def).spawn({ at: [x, y] }));
  };
  const floor = async () => {
    let made: EntityId | undefined;
    await spawn(
      () => {
        made = useEntityId();
        physics2d.useStaticBody();
        physics2d.useBoxCollider({ w: 1800, h: 40 });
      },
      0,
      TOP + 20,
    );
    return made;
  };
  /** A hero whose game loop is the one of the guide, while `drive.on`. */
  const hero = async () => {
    await advance(1);
    const drive = { on: false, jump: false };
    let made: physics2d.UseCharacterControllerHandle | undefined;
    let own: EntityId | undefined;
    await spawn(
      () => {
        own = useEntityId();
        const character = physics2d.useCharacterController();
        physics2d.useBoxCollider({ w: 16, h: 32 });
        made = character;
        const velocity = { x: 0, y: 0 };
        onUpdate((dt) => {
          if (!drive.on) return;
          const jumped = drive.jump ? -300 : 0;
          drive.jump = false;
          velocity.y = character.grounded ? jumped : velocity.y + 900 * dt;
          character.move(velocity, dt);
        });
      },
      0,
      0,
    );
    if (made === undefined || own === undefined) throw new Error("no hero");
    const id = own;
    const at = () => physics.getPosition(id) ?? { x: Number.NaN, y: Number.NaN };
    return { hero: made, id, drive, at };
  };
  /** A second of pause, as the game makes it. */
  const pause = async (kind: Pause) => {
    let release = () => {
      engine.time.timeScale = 1;
    };
    if (kind === "hold") release = engine.time.holdSimulation("pause");
    else engine.time.timeScale = 0;
    await advance(60);
    release();
  };
  return { handle, engine, advance, spawn, floor, hero, pause };
}

/** The top of a jump, in world units, with a pause after its frame `at`. */
async function jumpTop(kind?: Pause, at = 0): Promise<number> {
  const world = await open();
  await world.floor();
  const player = await world.hero();
  player.drive.on = true;
  await world.advance(30);
  expect(player.hero.grounded, "before the jump").toBe(true);
  player.drive.jump = true;
  let top = 0;
  for (let frame = 0; frame < 60; frame += 1) {
    await world.advance(1);
    top = Math.max(top, -player.at().y);
    if (kind !== undefined && frame === at) await world.pause(kind);
  }
  return top;
}

/** Where a hero is after a ride on a platform, with a pause in the middle of it. */
async function ride(kind?: Pause): Promise<number> {
  const world = await open();
  let lift: physics2d.KinematicBodyHandle | undefined;
  await world.spawn(
    () => {
      lift = physics2d.useKinematicBody();
      physics2d.useBoxCollider({ w: 200, h: 16 });
    },
    0,
    TOP + 8,
  );
  const player = await world.hero();
  player.drive.on = true;
  await world.advance(30);
  lift?.setVelocity(60, 0);
  await world.advance(20);
  if (kind !== undefined) await world.pause(kind);
  await world.advance(20);
  expect(player.hero.grounded, `on the platform ${kind}`).toBe(true);
  return player.at().x;
}

describe("a pause and the 2D hero", () => {
  it("a pause keeps the height of a 2D jump", async () => {
    const free = await jumpTop();
    expect(free).toBeGreaterThan(50);
    for (const kind of PAUSES) {
      for (const at of [0, 5]) {
        expect(await jumpTop(kind, at), `${kind}, frame ${at}`).toBeCloseTo(free, 3);
      }
    }
  });

  it("dt 0 keeps the waiting move and the 2D reads", async () => {
    const world = await open();
    const floor = await world.floor();
    const player = await world.hero();
    player.hero.move(ZERO, DT);
    await world.advance(1);
    // 2 units to the right, waiting for the next step.
    player.hero.move({ x: 120, y: 0 }, DT);
    const normal = player.hero.groundNormal;
    expect(reads(player.hero)).toEqual([true, { x: 0, y: -1 }, floor]);
    player.hero.move({ x: -600, y: -600 }, 0);
    expect(player.hero.groundNormal).toBe(normal);
    expect([player.hero.grounded, player.hero.groundEntity]).toEqual([true, floor]);
    await world.advance(1);
    expect(player.at().x).toBeCloseTo(2, 3);
  });

  it("a first 2D move with dt 0 reads nothing", async () => {
    const world = await open();
    await world.floor();
    const player = await world.hero();
    player.hero.move(ZERO, 0);
    expect(reads(player.hero), "before the first move").toEqual(AIR);
    player.hero.move(ZERO, DT);
    expect(player.hero.grounded).toBe(true);
    player.hero.teleport(0, 0);
    player.hero.move(ZERO, 0);
    expect(reads(player.hero), "after a teleport").toEqual(AIR);
    await world.handle.dispose();
    expect(codeOf(() => player.hero.move(ZERO, 0))).toBe("PHYSICS2D:NOT_INITIALIZED");
  });

  it("a pause keeps a 2D hero on its platform", async () => {
    const free = await ride();
    expect(free).toBeGreaterThan(30);
    for (const kind of PAUSES) expect(await ride(kind), kind).toBeCloseTo(free, 3);
  });
});
