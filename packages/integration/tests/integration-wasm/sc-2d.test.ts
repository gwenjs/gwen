/**
 * 2D contacts at the edges of a scene. No gravity, 60 Hz: a ball falls at speed 10 onto a ground at y=30; the control touches in
 * frame 21. A body sleeps through `setEntityDormant` after the physics step, before its dispatch.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { useTransform } from "#gwen/actor";
import * as p2 from "@gwenjs/physics2d";
import {
  closeWorlds,
  NONE,
  ONE,
  replaceRun,
  sleepRun,
  tallies,
  twoEnginesRun,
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
    p2.useDynamicBody({ gravityScale: 0 }).setVelocity(0, 10);
    p2.useSphereCollider({ radius: 25 });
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
    const { world, town } = await sleepRun(dim2d, 55);

    expect({
      atFrame21: tallies(world, town, 21, 21),
      overAll: tallies(world, town, 1, 55),
    }).toEqual({
      atFrame21: { global: ONE, system: ONE, actor: ONE },
      overAll: { global: ONE, system: ONE, actor: ONE },
    });
  });

  it("2d: a contact pending at sleep is dropped, detected once after wake", async () => {
    const { world, town } = await sleepRun(dim2d, 55, { sleep: 21, wake: 25, away: false });

    expect({
      frames21to22: tallies(world, town, 21, 22),
      frames21to55: tallies(world, town, 21, 55),
    }).toEqual({
      frames21to22: { global: NONE, system: NONE, actor: NONE },
      frames21to55: { global: ONE, system: ONE, actor: ONE },
    });
  });

  it("2d: a contact delivered before the sleep ends once, touching or not after the wake", async () => {
    const plan = { sleep: 30, wake: 35 };
    const touching = await sleepRun(dim2d, 60, { ...plan, away: false });
    const away = await sleepRun(dim2d, 60, { ...plan, away: true });

    const twice = { started: 2, stopped: 1 };
    const once = { started: 1, stopped: 1 };
    expect({
      touching: tallies(touching.world, touching.town, 1, 60),
      away: tallies(away.world, away.town, 1, 60),
    }).toEqual({
      touching: { global: twice, system: twice, actor: twice },
      away: { global: once, system: once, actor: once },
    });
  });

  it("2d: a ball moved away at the wake gives 0 events", async () => {
    const { world, town } = await sleepRun(dim2d, 55, { sleep: 21, wake: 25, away: true });

    expect(tallies(world, town, 21, 55)).toEqual({ global: NONE, system: NONE, actor: NONE });
  });

  it("2d: after replace the left scene hears nothing, the next hears nothing of it", async () => {
    expect(await replaceRun(dim2d)).toEqual({
      leftHeardBefore: { global: ONE, system: ONE, actor: ONE },
      leftAfterExit: { system: 0, actor: 0 },
      globalNamingLeftAfterExit: 0,
      nextStarted: { global: ONE, system: ONE, actor: ONE },
      nextNamingLeft: 0,
      engineErrors: 0,
    });
  });

  it("2d: scene system of engine B hears nothing of engine A", async () => {
    expect(await twoEnginesRun(dim2d)).toEqual({
      aSystem: ONE,
      bSystem: NONE,
      bActor: NONE,
      bGlobal: NONE,
    });
  });
});
