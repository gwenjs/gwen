/**
 * The rules of a 3D actor body on the real WASM: the service in the factory, the ids, the errors,
 * the failures and a mesh that is still loading.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { useEntityId } from "#gwen/actor";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCompoundCollider } from "../../src/composables/use-compound-collider";
import type { Collider3D } from "../../src/plugin/actor-body";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import {
  box,
  disposeActorWorlds,
  openActorWorld,
  sphere,
  square,
  thrown,
  useBody,
  useRecord,
  useShape,
} from "../support/actor-world";

const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const EXISTS = "PHYSICS3D:BODY_ALREADY_EXISTS";
let baked = "";

beforeAll(() => {
  const url = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(url) });
  const { vertices, indices } = square();
  const bytes = Buffer.from(build_bvh_buffer(vertices, indices)).toString("base64");
  baked = `data:application/octet-stream;base64,${bytes}`;
});
afterEach(disposeActorWorlds);

/** A mesh whose BVH is loaded after the factory. */
const loading = (url: string, x = 0): Collider3D => ({
  shape: { type: "mesh", vertices: new Float32Array(0), indices: new Uint32Array(0) },
  __bvhUrl: url,
  offsetX: x,
});

/** Macrotasks enough for a `data:` url to be read and its handlers to run. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setTimeout(done, 1));
}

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
      await world.engine.use(def._plugin);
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
    await world.spawn(ghost, "Ghost");
    await world.spawn(ghost, "Ghost");
    await world.spawn(() => void useShape(box()), "Solid");
    const other = await openActorWorld(0);
    await other.spawn(ghost, "Ghost");
    const once = __GWEN_DEV__ ? [expect.stringContaining('actor "Ghost"')] : [];
    expect([warned(world), warned(other)]).toEqual([once, once]);
  });

  it("collider ids never meet", async () => {
    const world = await openActorWorld(0);
    const { physics } = world;
    const ids: number[] = [];
    const id = await world.spawn(() => {
      const self = useEntityId();
      useShape(box());
      useShape(sphere(2));
      physics.addCollider(self, { shape: BOX, offsetX: 4 });
      physics.addCollider(self, { shape: BOX, offsetX: 6 });
      // The index 2 of the actor, then the composables.
      useShape(box(8));
      ids.push(useBoxCollider({ w: 1, h: 1, d: 1 }).colliderId);
      ids.push(...useCompoundCollider({ shapes: [BOX, BOX] }).colliderIds);
      useShape(box(10));
    });
    expect(ids.every((colliderId) => colliderId >= 65_536)).toBe(true);
    expect(physics.removeCollider(id, 65_536)).toBe(true);
    expect(physics.addCollider(id, { shape: BOX })).toBe(true);
    const taken = thrown(() => void physics.addCollider(id, { shape: BOX, colliderId: 0 }));
    expect(taken).toMatchObject({ code: "PHYSICS3D:COLLIDER_ALREADY_EXISTS" });

    // No actor body: the service ids are the count, as before.
    const plain = world.engine.createEntity();
    physics.createBody(plain);
    physics.addCollider(plain, { shape: BOX });
    physics.addCollider(plain, { shape: BOX });
    expect([physics.removeCollider(plain, 0), physics.removeCollider(plain, 1)]).toEqual([
      true,
      true,
    ]);
  });

  it("failures leak nothing", async () => {
    const world = await openActorWorld();
    const bad: Collider3D = { shape: { type: "convex", vertices: new Float32Array(3) } };
    const fails = async (setup: () => void) => {
      const def = world.define(setup);
      await world.engine.use(def._plugin);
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

    // A load that fails: an error is logged and the other shape stays.
    const broken = await openActorWorld();
    await broken.spawn(() => {
      useShape(box());
      useShape(loading("data:application/octet-stream;base64,AAAA", 4));
    });
    await settle();
    const balls = [0, 4].map((x) => broken.ball(x));
    await broken.advance(90);
    expect(broken.messages("error")).toHaveLength(1);
    expect(balls.map((ball) => broken.y(ball) > 0)).toEqual([true, false]);

    // Disposed while loading, and two engines apart.
    const lost: unknown[] = [];
    const keep = (reason: unknown) => void lost.push(reason);
    process.on("unhandledRejection", keep);
    try {
      const gone = await openActorWorld();
      const stays = await openActorWorld();
      let shape: ReturnType<typeof useShape> | undefined;
      await gone.spawn(() => void (shape = useShape(loading(baked))));
      await stays.spawn(() => void useShape(loading(baked)));
      if (shape) shape.enabled = false;
      await gone.close();
      await settle();
      const ball = stays.ball(0);
      await stays.advance(90);
      expect([lost, gone.messages("error"), stays.rests([ball])]).toEqual([[], [], [true]]);
    } finally {
      process.off("unhandledRejection", keep);
    }
  });

  it("a loading mesh obeys", async () => {
    const world = await openActorWorld();
    let loads = 0;
    const load = world.wasm.physics3d_load_bvh_collider.bind(world.wasm);
    world.wasm.physics3d_load_bvh_collider = (...args) => {
      loads += 1;
      return load(...args);
    };
    const handles: ReturnType<typeof useShape>[] = [];
    let record: ReturnType<typeof useRecord> | undefined;
    const mine = (x: number) => () => {
      record ??= useRecord();
      handles.push(useShape(loading(baked, x)));
    };
    for (const x of [0, 4, 8]) await world.spawn(mine(x));
    const [first, , third] = handles;
    const held = thrown(() => {
      if (first) first.enabled = false;
      first?.setMaterial({ restitution: 1 });
      record?.disable();
      record?.enable();
      third?.remove();
    });
    expect(held).toBeUndefined();
    await settle();
    expect([world.messages("error"), loads]).toEqual([[], 2]);
    const off = [0, 4, 8].map((x) => world.ball(x));
    await world.advance(90);
    expect(off.map((ball) => world.y(ball) > 0)).toEqual([false, true, false]);
    if (first) first.enabled = true;
    const [bounce = 0] = await world.rebounds([world.ball(0)], 90);
    expect(bounce).toBeGreaterThan(2);
  });
});
