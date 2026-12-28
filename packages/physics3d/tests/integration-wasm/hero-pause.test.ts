/**
 * A pause and the 3D hero: `move(v, 0)` does nothing. Real WASM, real `defineActor`, dev and
 * production. The hero is a capsule of radius 0.3 and height 1: its centre rests 0.82 over a floor.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useEntityId, useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import type { EntityId } from "@gwenjs/schema";
import {
  useBoxCollider,
  useCapsuleCollider,
  useCharacterController,
  useKinematicBody,
  useStaticBody,
  type UseCharacterControllerHandle,
} from "../../src/index";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

afterEach(disposeActorWorlds);

const DT = 1 / 60;
const REST = 0.82;
const ZERO = { x: 0, y: 0, z: 0 };
const AIR = [false, null, null];
/** The two ways a game stops its time for a while. Each returns what ends it. */
const PAUSES = ["hold", "scale"] as const;
type Pause = (typeof PAUSES)[number];

const reads = (hero: UseCharacterControllerHandle) => [
  hero.grounded,
  hero.groundNormal,
  hero.groundEntity,
];

async function open() {
  const world = await openActorWorld(-20);
  const { engine, physics } = world;
  /** A box, static unless a body composable is given. */
  const box = (
    y: number,
    size: { w: number; h: number; d: number },
    body = () => useStaticBody(),
  ) =>
    world.spawn(() => {
      useTransform3D().setPosition(0, y, 0);
      body();
      useBoxCollider(size);
    });
  /** Its top is at y 0. */
  const floor = () => box(-0.5, { w: 40, h: 1, d: 40 });
  /** A hero whose game loop is the one of the guide, while `drive.on`. */
  const hero = async (y = REST) => {
    await world.advance(1);
    const drive = { on: false, jump: false };
    let made: UseCharacterControllerHandle | undefined;
    let own: EntityId | undefined;
    await world.spawn(() => {
      useTransform3D().setPosition(0, y, 0);
      own = useEntityId();
      const character = useCharacterController();
      useCapsuleCollider({ radius: 0.3, height: 1 });
      made = character;
      const velocity = { x: 0, y: 0, z: 0 };
      onUpdate((dt) => {
        if (!drive.on) return;
        const jumped = drive.jump ? 6 : 0;
        drive.jump = false;
        velocity.y = character.grounded ? jumped : velocity.y - 20 * dt;
        character.move(velocity, dt);
      });
    });
    if (made === undefined || own === undefined) throw new Error("no hero");
    const id = own;
    const at = () => physics.getBodyState(id)?.position ?? { x: Number.NaN, y: Number.NaN };
    return { hero: made, id, drive, at };
  };
  /** A second of pause, as the game makes it. */
  const pause = async (kind: Pause) => {
    let release = () => {
      engine.time.timeScale = 1;
    };
    if (kind === "hold") release = engine.time.holdSimulation("pause");
    else engine.time.timeScale = 0;
    await world.advance(60);
    release();
  };
  /** A character of the service, with no actor, resting at `(0, REST)`. */
  const service = async () => {
    await world.advance(1);
    const id = engine.createEntity();
    physics.createBody(id, { kind: "kinematic", initialPosition: { x: 0, y: REST, z: 0 } });
    physics.addCollider(id, { shape: { type: "capsule", radius: 0.3, halfHeight: 0.5 } });
    return { id, handle: physics.addCharacterController(id) };
  };
  return { ...world, box, floor, hero, service, pause };
}

/** The top of a jump over the rest height, with a pause after its frame `at`. */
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
    top = Math.max(top, player.at().y - REST);
    if (kind !== undefined && frame === at) await world.pause(kind);
  }
  return top;
}

/** Where a hero is after a ride on a platform, with a pause in the middle of it. */
async function ride(kind?: Pause): Promise<number> {
  const world = await open();
  let lift: ReturnType<typeof useKinematicBody> | undefined;
  await world.box(0, { w: 4, h: 0.5, d: 4 }, () => (lift = useKinematicBody()));
  const player = await world.hero(0.25 + REST);
  player.drive.on = true;
  await world.advance(30);
  lift?.setVelocity(1.5, 0, 0);
  await world.advance(20);
  if (kind !== undefined) await world.pause(kind);
  await world.advance(20);
  expect(player.hero.grounded, `on the platform ${kind}`).toBe(true);
  return player.at().x;
}

describe("a pause and the 3D hero", () => {
  it("a pause keeps the height of a 3D jump", async () => {
    const free = await jumpTop();
    expect(free).toBeGreaterThan(0.9);
    for (const kind of PAUSES) {
      for (const at of [0, 5]) {
        expect(await jumpTop(kind, at), `${kind}, frame ${at}`).toBeCloseTo(free, 4);
      }
    }
  });

  it("dt 0 keeps the waiting move and the 3D reads", async () => {
    const world = await open();
    const floor = await world.floor();
    const player = await world.hero();
    player.hero.move(ZERO, DT);
    await world.advance(1);
    // Two frames of 1 m/s to the right, waiting for the next step.
    player.hero.move({ x: 2, y: 0, z: 0 }, DT);
    const normal = player.hero.groundNormal;
    expect(reads(player.hero)).toEqual([true, expect.anything(), floor]);
    player.hero.move({ x: -5, y: 5, z: 0 }, 0);
    expect(player.hero.groundNormal).toBe(normal);
    expect([player.hero.grounded, player.hero.groundEntity]).toEqual([true, floor]);
    await world.advance(1);
    expect(player.at().x).toBeCloseTo(2 * DT, 4);
  });

  it("dt 0 keeps the reads of the service handle", async () => {
    const world = await open();
    const floor = await world.floor();
    const { id, handle } = await world.service();
    handle.move(ZERO, DT);
    await world.advance(1);
    handle.move({ x: 2, y: 0, z: 0 }, DT);
    const [normal, translation] = [handle.groundNormal, handle.lastTranslation];
    handle.move({ x: -5, y: 5, z: 0 }, 0);
    expect(handle.groundNormal).toBe(normal);
    expect([handle.isGrounded, handle.groundEntity]).toEqual([true, floor]);
    expect(handle.lastTranslation).toBe(translation);
    expect(translation).toEqual({ x: 2 * DT, y: 0, z: 0 });
    await world.advance(1);
    expect(world.physics.getBodyState(id)?.position.x).toBeCloseTo(2 * DT, 4);
  });

  it("a first 3D move with dt 0 reads nothing", async () => {
    const world = await open();
    await world.floor();
    const player = await world.hero();
    player.hero.move(ZERO, 0);
    expect(reads(player.hero), "before the first move").toEqual(AIR);
    player.hero.move(ZERO, DT);
    expect(player.hero.grounded).toBe(true);
    player.hero.teleport(0, REST, 0);
    player.hero.move(ZERO, 0);
    expect(reads(player.hero), "after a teleport").toEqual(AIR);
    const { handle } = await world.service();
    handle.move(ZERO, 0);
    const said = [handle.isGrounded, handle.groundNormal, handle.groundEntity];
    expect(said, "the service handle").toEqual(AIR);
    expect(handle.lastTranslation).toEqual(ZERO);
    await world.close();
    expect(codeOf(thrown(() => player.hero.move(ZERO, 0)))).toBe("PHYSICS3D:NOT_INITIALIZED");
  });

  it("a pause keeps a 3D hero on its platform", async () => {
    const free = await ride();
    expect(free).toBeGreaterThan(0.8);
    for (const kind of PAUSES) expect(await ride(kind), kind).toBeCloseTo(free, 4);
  });
});
