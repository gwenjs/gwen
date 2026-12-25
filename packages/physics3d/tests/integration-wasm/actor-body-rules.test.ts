/**
 * The rules of a 3D actor body on the real WASM: the service in the factory, the errors and the
 * failures.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useActor, useEntityId } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import type { Collider3D } from "../../src/plugin/actor-body";
import {
  box,
  disposeActorWorlds,
  openActorWorld,
  thrown,
  useBody,
  useRecord,
  useShape,
} from "../support/actor-world";

const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const EXISTS = "PHYSICS3D:BODY_ALREADY_EXISTS";

afterEach(disposeActorWorlds);

describe("the rules of a 3D actor body", () => {
  it("the service sees the body", async () => {
    const world = await openActorWorld(0);
    const { physics } = world;
    const anchor = world.engine.createEntity();
    physics.createBody(anchor, { kind: "fixed" });
    let controllers = 0;
    const add = world.wasm.physics3d_add_character_controller.bind(world.wasm);
    world.wasm.physics3d_add_character_controller = (...args) => {
      controllers += 1;
      return add(...args);
    };
    const seen: unknown[] = [];
    const id = await world.spawn(() => {
      const self = useEntityId();
      useBody("kinematic");
      useShape(box());
      seen.push(physics.addFixedJoint({ bodyA: self, bodyB: anchor }) !== 0xffffffff);
      physics.addCharacterController(self);
      seen.push(controllers, physics.hasBody(self));
    });
    expect(seen).toEqual([true, 1, true]);
    expect(physics.addCollider(id, { shape: BOX, colliderId: 9 })).toBe(true);
    expect([physics.removeCollider(id, 9), physics.getBodyState(id) !== undefined]).toEqual([
      true,
      true,
    ]);

    // A declared shape leaves the live body: no rebuild follows.
    const live = await openActorWorld();
    const shapes: ReturnType<typeof useShape>[] = [];
    const car = await live.spawn(() => {
      shapes.push(useShape(box()), useShape(box(4)), useShape(box(8)));
    });
    shapes[0]?.remove();
    const answered = live.physics.removeCollider(car, 1);
    const dropped = [0, 4, 8].map((x) => live.ball(x));
    await live.advance(90);
    expect([answered, live.rests(dropped)]).toEqual([true, [false, false, true]]);

    // Without a body again: the next shape builds one, with that shape alone.
    const falling = await openActorWorld();
    const rebuilt = await falling.spawn(() => {
      const self = useEntityId();
      useShape(box());
      falling.physics.removeBody(self);
      useShape(box(4));
    });
    const balls = [0, 4].map((x) => falling.ball(x));
    await falling.advance(90);
    expect(falling.physics.hasBody(rebuilt)).toBe(true);
    expect(balls.map((ball) => falling.y(ball) > 0)).toEqual([false, true]);
  });

  it("body rules hold", async () => {
    const world = await openActorWorld(0);
    const refused = async (setup: (self: EntityId) => void) => {
      const def = world.define(() => setup(useEntityId()));
      let error: unknown;
      await world.spawnDef(def).catch((caught: unknown) => void (error = caught));
      return error;
    };
    const two = await refused(() => {
      useBody("dynamic", {}, "useDynamicBody");
      useShape(box());
      useBody("fixed", {}, "useStaticBody");
    });
    expect(two).toMatchObject({
      code: EXISTS,
      message: expect.stringContaining("useDynamicBody() and useStaticBody()"),
    });
    const declared = await refused((self) => {
      useBody("dynamic");
      world.physics.createBody(self);
    });
    const shaped = await refused((self) => {
      useShape(box());
      world.physics.createBody(self);
    });
    const built = await refused((self) => {
      useShape(box());
      useRecord().build();
      world.physics.createBody(self);
    });
    expect([declared, shaped, built]).toMatchObject([
      { code: EXISTS },
      { code: EXISTS },
      { code: EXISTS },
    ]);
    expect(world.physics.getBodyCount()).toBe(0);

    const warned = (of: typeof world) =>
      of.messages("warn").filter((text) => text.includes("PHYSICS3D:BODY_WITHOUT_COLLIDER"));
    const ghost = () => void useBody("dynamic");
    const twice = world.define(ghost, "Ghost");
    await world.spawnDef(twice);
    await world.engine.run(() => useActor(twice).spawn());
    await world.spawn(() => void useShape(box()), "Solid");
    const other = await openActorWorld(0);
    await other.spawn(ghost, "Ghost");
    const once = __GWEN_DEV__ ? [expect.stringContaining('actor "Ghost"')] : [];
    expect([warned(world), warned(other)]).toEqual([once, once]);
  });

  it("failures leak nothing", async () => {
    const world = await openActorWorld();
    const bad: Collider3D = { shape: { type: "convex", vertices: new Float32Array(3) } };
    const fails = async (setup: () => void) => {
      const def = world.define(setup);
      let failed = false;
      await world.spawnDef(def).catch(() => void (failed = true));
      return [failed, world.physics.getBodyCount()];
    };
    const factory = await fails(() => {
      useShape(box());
      useRecord().build();
      throw new Error("the factory fails");
    });
    const atEnd = await fails(() => {
      useShape(box());
      useShape(bad);
    });
    const onUse = await fails(() => {
      useShape(box());
      useShape(bad);
      useRecord().build();
    });
    expect([factory, atEnd, onUse]).toEqual([
      [true, 0],
      [true, 0],
      [true, 0],
    ]);

    // A factory that catches the late add finds no body left behind.
    let left = -1;
    await fails(() => {
      useShape(box());
      useShape(bad);
      thrown(() => useRecord().build());
      left = world.physics.getBodyCount();
    });
    expect(left).toBe(0);

    // Two engines stay apart: the same actor, one of them changed.
    const one = await openActorWorld();
    const two = await openActorWorld();
    const shapes: ReturnType<typeof useShape>[] = [];
    const ids = [
      await one.spawn(() => void shapes.push(useShape(box()))),
      await two.spawn(() => void shapes.push(useShape(box()))),
    ];
    if (shapes[0]) shapes[0].enabled = false;
    const balls = [one.ball(0), two.ball(0)];
    await one.advance(90);
    await two.advance(90);
    expect([ids[0] === ids[1], shapes[1]?.enabled]).toEqual([true, true]);
    expect([one.rests(balls.slice(0, 1)), two.rests(balls.slice(1))]).toEqual([[false], [true]]);
  });
});
