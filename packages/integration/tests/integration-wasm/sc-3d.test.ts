/**
 * 3D contacts at the edges of a scene. No gravity, 60 Hz: a ball (radius 0.5) falls at speed 10 from y=4.8 onto a ground (top y=1); the control touches in
 * frame 21. A body sleeps through `setEntityDormant` after the physics step, before its dispatch.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import * as p3 from "@gwenjs/physics3d";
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
    physics3d: p3.Physics3DAPI;
  }
}

afterEach(closeWorlds);

const dim3d: Dim = {
  variant: "physics3d",
  install: (handle) =>
    handle.engine.use(p3.Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 }, maxEntities: 64 })),
  ballBody() {
    p3.useDynamicBody({
      initialPosition: { x: 0, y: 4.8, z: 0 },
      initialLinearVelocity: { x: 0, y: -10, z: 0 },
      gravityScale: 0,
    });
    p3.useSphereCollider({ radius: 0.5 });
  },
  groundBody(far) {
    p3.useStaticBody();
    p3.useBoxCollider({ w: 100, h: 2, d: 100, offsetY: far ? -3000 : 0 });
  },
  onContact: (listener) => p3.onContact(listener),
  moveAway(handle, ball: EntityId) {
    const physics = handle.engine.inject("physics3d");
    const state = physics.getBodyState(ball);
    if (state === undefined) throw new Error("the ball has no body");
    const { x, y, z } = state.position;
    physics.setBodyState(ball, {
      position: { x, y: y + 5, z },
      linearVelocity: { x: 0, y: 0, z: 0 },
    });
  },
};

describe("3D contacts at the edges of a scene", () => {
  it("3d: no sleep gives exactly 1 started", async () => {
    const { world, town } = await sleepRun(dim3d, 55);

    expect({
      atFrame21: tallies(world, town, 21, 21),
      overAll: tallies(world, town, 1, 55),
    }).toEqual({
      atFrame21: { global: ONE, system: ONE, actor: ONE },
      overAll: { global: ONE, system: ONE, actor: ONE },
    });
  });

  it("3d: a contact pending at sleep is dropped, detected once after wake", async () => {
    const { world, town } = await sleepRun(dim3d, 55, { sleep: 21, wake: 25, away: false });

    expect({
      frames21to22: tallies(world, town, 21, 22),
      frames21to55: tallies(world, town, 21, 55),
    }).toEqual({
      frames21to22: { global: NONE, system: NONE, actor: NONE },
      frames21to55: { global: ONE, system: ONE, actor: ONE },
    });
  });

  it("3d: a contact delivered before the sleep ends once, touching or not after the wake", async () => {
    const plan = { sleep: 30, wake: 35 };
    const touching = await sleepRun(dim3d, 60, { ...plan, away: false });
    const away = await sleepRun(dim3d, 60, { ...plan, away: true });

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

  it("3d: a ball moved away at the wake gives 0 events", async () => {
    const { world, town } = await sleepRun(dim3d, 55, { sleep: 21, wake: 25, away: true });

    expect(tallies(world, town, 21, 55)).toEqual({ global: NONE, system: NONE, actor: NONE });
  });

  it("3d: after replace the left scene hears nothing, the next hears nothing of it", async () => {
    expect(await replaceRun(dim3d)).toEqual({
      leftHeardBefore: { global: ONE, system: ONE, actor: ONE },
      leftAfterExit: { system: 0, actor: 0 },
      globalNamingLeftAfterExit: 0,
      nextStarted: { global: ONE, system: ONE, actor: ONE },
      nextNamingLeft: 0,
      engineErrors: 0,
    });
  });

  it("3d: scene system of engine B hears nothing of engine A", async () => {
    expect(await twoEnginesRun(dim3d)).toEqual({
      aSystem: ONE,
      bSystem: NONE,
      bActor: NONE,
      bGlobal: NONE,
    });
  });
});
