/**
 * 2D contacts at the edges of a scene: a contact pending when a body sleeps is dropped, the pair
 * is found again after the wake, nothing reaches a scene that left or another engine. Real WASM,
 * 60 Hz, no gravity: the ball falls at speed 10 onto a ground at y=30; the first contact starts in frame 21 (the control test pins it).
 * A body sleeps through `setEntityDormant` from a hook that runs after the physics step and before
 * its dispatch: a navigation holds the simulation first, so it never lands there.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { useTransform } from "#gwen/actor";
import * as p2 from "@gwenjs/physics2d";
import {
  afterStep,
  closeWorlds,
  enter,
  makeTown,
  NONE,
  ONE,
  openWorld,
  runTo,
  setDormant,
  sleepAfterContact,
  tallies,
  tally,
  type Count,
  type Dim,
} from "./support/scene-contacts";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: p2.Physics2DAPI;
  }
}

afterEach(closeWorlds);

const dim2d: Dim = {
  variant: "physics2d",
  install: (handle) => handle.engine.use(p2.Physics2DPlugin({ gravity: { x: 0, y: 0 } })),
  ballBody() {
    useTransform().setPosition(0, 0);
    p2.useDynamicBody({ gravityScale: 0, shape: "ball" }).setVelocity(0, 10);
  },
  groundBody(far) {
    useTransform().setPosition(0, far ? 3000 : 30);
    p2.useBoxCollider({ w: 100, h: 2 });
  },
  onContact: (listener) => p2.onContact(listener),
  moveAway(handle, ball: EntityId) {
    const physics = handle.engine.inject("physics2d");
    const at = physics.getPosition(ball);
    if (at === null) throw new Error("the ball has no body");
    physics.teleportBody(ball, at.x, at.y - 5);
    physics.setLinearVelocity(ball, 0, 0);
  },
};

describe("2D contacts at the edges of a scene", () => {
  it("2d: no sleep gives exactly 1 started", async () => {
    const world = await openWorld(dim2d);
    const town = await makeTown(world, "Town", { keepAlive: true, far: false });
    await enter(world, town);
    await runTo(world, 55);

    expect({
      atFrame21: tallies(world, town, 21, 21),
      overAll: tallies(world, town, 1, 55),
    }).toEqual({
      atFrame21: { global: ONE, system: ONE, actor: ONE },
      overAll: { global: ONE, system: ONE, actor: ONE },
    });
  });

  it("2d: a contact pending at sleep is dropped, detected once after wake", async () => {
    const world = await openWorld(dim2d);
    const town = await makeTown(world, "Town", { keepAlive: true, far: false });
    await enter(world, town);
    const [ball] = town.ids;
    if (ball === undefined) throw new Error("the ball was not spawned");
    afterStep(world, 21, () => setDormant(world, ball, true));
    afterStep(world, 25, () => setDormant(world, ball, false));
    await runTo(world, 55);

    expect({
      frames21to22: tallies(world, town, 21, 22),
      frames21to55: tallies(world, town, 21, 55),
    }).toEqual({
      frames21to22: { global: NONE, system: NONE, actor: NONE },
      frames21to55: { global: ONE, system: ONE, actor: ONE },
    });
  });

  it("2d: a contact delivered before the sleep ends once, touching or not after the wake", async () => {
    const seen: Record<string, Record<"global" | "system" | "actor", Count>> = {};
    for (const away of [false, true]) {
      const { world, town } = await sleepAfterContact(dim2d, away);
      seen[away ? "moved away" : "still touching"] = tallies(world, town, 1, 60);
    }

    const twice = { started: 2, stopped: 1 };
    const once = { started: 1, stopped: 1 };
    expect(seen).toEqual({
      "still touching": { global: twice, system: twice, actor: twice },
      "moved away": { global: once, system: once, actor: once },
    });
  });

  it("2d: a ball moved away at the wake gives 0 events", async () => {
    const world = await openWorld(dim2d);
    const town = await makeTown(world, "Town", { keepAlive: true, far: false });
    await enter(world, town);
    const [ball] = town.ids;
    if (ball === undefined) throw new Error("the ball was not spawned");
    afterStep(world, 21, () => setDormant(world, ball, true));
    afterStep(world, 25, () => {
      setDormant(world, ball, false);
      dim2d.moveAway(world.handle, ball);
    });
    await runTo(world, 55);

    expect(tallies(world, town, 21, 55)).toEqual({ global: NONE, system: NONE, actor: NONE });
  });

  it("2d: after replace the left scene hears nothing, the next hears nothing of it", async () => {
    const world = await openWorld(dim2d);
    const left = await makeTown(world, "Left", { keepAlive: true, far: false });
    const next = await makeTown(world, "Next", { keepAlive: false, far: false });
    await enter(world, left, next);
    await runTo(world, 30);
    const before = tallies(world, left, 1, 30);
    const navigator = world.engine.inject("scenes");
    await navigator.replace("Next");
    await runTo(world, 90);

    const leftIds = new Set<EntityId>(left.ids);
    const names = (list: readonly { a: EntityId; b: EntityId }[]) =>
      list.filter((item) => leftIds.has(item.a) || leftIds.has(item.b)).length;
    const afterExit = (list: readonly { afterExit: boolean }[]) =>
      list.filter((item) => item.afterExit).length;
    expect({
      leftHeardBefore: before,
      leftAfterExit: { system: afterExit(left.system), actor: afterExit(left.actor) },
      globalNamingLeftAfterExit: names(world.global.filter((item) => item.frame > 30)),
      nextStarted: tallies(world, next, 31, 90),
      nextNamingLeft: names(next.system) + names(next.actor),
      engineErrors: world.errors.length,
    }).toEqual({
      leftHeardBefore: { global: ONE, system: ONE, actor: ONE },
      leftAfterExit: { system: 0, actor: 0 },
      globalNamingLeftAfterExit: 0,
      nextStarted: { global: ONE, system: ONE, actor: ONE },
      nextNamingLeft: 0,
      engineErrors: 0,
    });
  });

  it("2d: scene system of engine B hears nothing of engine A", async () => {
    const a = await openWorld(dim2d);
    const b = await openWorld(dim2d);
    const townA = await makeTown(a, "Town", { keepAlive: true, far: false });
    const townB = await makeTown(b, "Town", { keepAlive: true, far: true });
    await enter(a, townA);
    await enter(b, townB);
    await Promise.all([runTo(a, 55), runTo(b, 55)]);

    expect({
      aSystem: tally(townA.system, 1, 55),
      bSystem: tally(townB.system, 1, 55),
      bActor: tally(townB.actor, 1, 55),
      bGlobal: tally(b.global, 1, 55),
    }).toEqual({ aSystem: ONE, bSystem: NONE, bActor: NONE, bGlobal: NONE });
  });
});
