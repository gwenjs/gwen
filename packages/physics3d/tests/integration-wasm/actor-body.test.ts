/**
 * The 3D encoder of the actor body on the real WASM: its shapes, their surfaces and the options of
 * the body, through real `defineActor` and `defineActorPool`.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useEntityId } from "#gwen/actor";
import type { Collider3D } from "../../src/plugin/actor-body";
import * as layout from "../../src/plugin/body-record";
import type { BodyKind } from "../../src/types/bodies";
import {
  box,
  capsule,
  convex,
  disposeActorWorlds,
  heightfield,
  mesh,
  openActorWorld,
  type Primitive,
  sphere,
  useBody,
  useRecord,
  useShape,
} from "../support/actor-world";

afterEach(disposeActorWorlds);

/** Keeps each call of a real export, around the export itself. */
function watched<A extends unknown[], R>(seen: R[], real: (...args: A) => R) {
  return (...args: A): R => {
    const result = real(...args);
    seen.push(result);
    return result;
  };
}

/** A heavy body that gravity does not move: a resting ball does not push it away. */
const HEAVY = { gravityScale: 0, mass: 100_000 };

describe("the shapes of an actor body", () => {
  it("every shape holds a ball", async () => {
    // The heightfield spans -1 to 1. The six others stand 4 m apart: five shapes and a box.
    const shapes = [heightfield(), box(4), sphere(8), capsule(12), convex(16), mesh(20), box(24)];
    const kinds: (BodyKind | undefined)[] = [undefined, "fixed", "dynamic", "kinematic"];
    for (const kind of kinds) {
      for (const bodyFirst of kind === undefined ? [false] : [true, false]) {
        for (const pooled of [false, true]) {
          const world = await openActorWorld();
          const setup = () => {
            if (kind && bodyFirst) useBody(kind, HEAVY);
            for (const shape of shapes) useShape(shape);
            if (kind && !bodyFirst) useBody(kind, HEAVY);
          };
          const id = await (pooled ? world.reused(setup) : world.spawn(setup));
          expect(world.physics.getBodyKind(id)).toBe(kind ?? "fixed");
          const balls = shapes.map((_, i) => world.ball(i * 4));
          await world.advance(90);
          expect(world.rests(balls)).toEqual(shapes.map(() => true));
        }
      }
    }

    const world = await openActorWorld();
    const builds: void[] = [];
    const old: boolean[] = [];
    const wasm = world.wasm;
    wasm.physics3d_build_bodies = watched(builds, wasm.physics3d_build_bodies.bind(wasm));
    wasm.physics3d_add_body = watched(old, wasm.physics3d_add_body.bind(wasm));
    await world.spawn(() => {
      useBody("dynamic");
      useShape(box());
      for (const x of [-2, -1, 1, 2]) useShape(sphere(x));
    });
    expect([builds.length, old.length]).toEqual([1, 0]);
  });

  it("enable keeps shapes", async () => {
    const world = await openActorWorld();
    const handles: ReturnType<typeof useShape>[] = [];
    let record: ReturnType<typeof useRecord> | undefined;
    const id = await world.spawn(() => {
      record = useRecord();
      for (const shape of [heightfield(), mesh(4), box(8), box(12), box(16), box(20)]) {
        handles.push(useShape(shape));
      }
    });
    const [, , off, bouncy, removed] = handles;
    if (off) off.enabled = false;
    bouncy?.setMaterial({ restitution: 1 });
    removed?.remove();
    record?.disable();
    expect(world.physics.hasBody(id)).toBe(false);
    record?.enable();
    expect(handles.map((shape) => shape.enabled)).toEqual([true, true, false, true, false, true]);
    const balls = [0, 4, 8, 12, 16, 20].map((x) => world.ball(x));
    const up = await world.rebounds(balls, 90);
    expect(up[3]).toBeGreaterThan(2);
    const held = balls.map((ball) => world.y(ball) > 0);
    expect(held).toEqual([true, true, false, true, false, true]);
  });

  it("sensors name the index", async () => {
    const world = await openActorWorld();
    const id = await world.spawn(() => {
      useShape(convex());
      const shapes = [box(4), sphere(8), capsule(12), convex(16), mesh(20)];
      for (const shape of shapes) useShape({ ...shape, isSensor: true });
    });
    const balls = [4, 8, 12, 16, 20].map((x) => world.ball(x));
    await world.advance(90);
    const named = world.sensed.filter(([owner]) => owner === id).map(([, sensorId]) => sensorId);
    expect([...new Set(named)].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(balls.map((ball) => world.y(ball) > 0)).toEqual(Array(5).fill(false));
  });

  it("surfaces act", async () => {
    // Friction: the speed of a box that slides on a floor of the actor.
    const slide = async (
      floor: Pick<Collider3D, "friction" | "material">,
      late = false,
      change?: object,
    ) => {
      const world = await openActorWorld();
      let shape: ReturnType<typeof useShape> | undefined;
      await world.spawn(() => {
        if (late) useRecord().build();
        shape = useShape({
          shape: { type: "box", halfX: 40, halfY: 0.5, halfZ: 4 },
          offsetY: -0.5,
          ...floor,
        });
      });
      if (change) shape?.setMaterial(change);
      const slider = world.engine.createEntity();
      world.physics.createBody(slider, {
        fixedRotation: true,
        initialPosition: { x: 0, y: 0.5, z: 0 },
        initialLinearVelocity: { x: 5, y: 0, z: 0 },
      });
      world.physics.addCollider(slider, {
        shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
        friction: 0,
      });
      await world.advance(90);
      return Math.round(world.velocity(slider)?.x ?? Number.NaN);
    };
    expect([
      await slide({ friction: 0 }),
      await slide({ friction: 2 }),
      await slide({ friction: 2 }, true),
      await slide({ friction: 0 }, false, { friction: 2 }),
      await slide({ material: "ice" }, false, { restitution: 0 }),
    ]).toEqual([5, 0, 0, 0, 5]);

    // Restitution, on a shape of the build, of `setMaterial` and added late.
    const world = await openActorWorld();
    let changed: ReturnType<typeof useShape> | undefined;
    await world.spawn(() => {
      useShape({ ...box(0), restitution: 1 });
      useShape({ ...box(4), material: "rubber" });
      changed = useShape(box(8));
      useShape(box(12));
      useRecord().build();
      useShape({ ...box(16), restitution: 1 });
      useShape({ ...convex(20), restitution: 1 });
    });
    changed?.setMaterial({ restitution: 1 });
    const balls = [0, 4, 8, 12, 16, 20].map((x) => world.ball(x));
    const up = await world.rebounds(balls, 90);
    expect(up.map((speed) => speed > 1)).toEqual([true, true, true, false, true, true]);

    // One way: a ball goes up through, then rests on top. `late` shapes join a built body.
    const through = await openActorWorld();
    await through.spawn(() => {
      const two = (more: Primitive, x: number) => useShape({ ...more, offsetX: x });
      two({ ...box(), oneWay: true }, 0);
      two({ shape: { type: "sphere", radius: 0.5 }, oneWay: true }, 4);
      two({ ...capsule(), oneWay: true } as const, 8);
      useShape(box(12));
      useRecord().build();
      two({ ...box(), oneWay: true }, 16);
      two({ shape: { type: "sphere", radius: 0.5 }, oneWay: true }, 20);
      two({ shape: { type: "capsule", radius: 0.25, halfHeight: 0.25 }, oneWay: true }, 24);
    });
    const thrownUp = [0, 4, 8, 12, 16, 20, 24].map((x) => through.ball(x, -2, 10));
    await through.advance(120);
    const onTop = thrownUp.map((ball) => through.y(ball) > 0);
    expect(onTop).toEqual([true, true, true, false, true, true, true]);
  });
});

describe("the options of an actor body", () => {
  it("mass is the total", async () => {
    const world = await openActorWorld(0);
    const speed = async (mass: number | undefined, impulse: number) => {
      const id = await world.spawn(() => {
        useBody("dynamic", mass === undefined ? {} : { mass });
        useShape(box());
        useShape(sphere(2));
        useShape(convex(4));
        useRecord().build();
        useShape(box(6));
      });
      world.physics.applyImpulse(id, { y: impulse });
      const up = world.velocity(id)?.y ?? Number.NaN;
      world.engine.destroyEntity(id);
      return Math.round(up * 10) / 10;
    };
    expect([
      await speed(5, 10),
      await speed(0, 0.001),
      await speed(-1, 0.001),
      await speed(undefined, 10),
    ]).toEqual([2, 10, 10, 10]);
  });

  it("body options act", async () => {
    const world = await openActorWorld();
    const tenth = (value: number | undefined) => Math.round((value ?? Number.NaN) * 10) / 10;
    const moving = async (options: object, x: number) => {
      const id = await world.spawn(() => {
        useBody("dynamic", {
          initialLinearVelocity: { x: 3 },
          initialAngularVelocity: { y: 2 },
          pose: () => ({ position: { x, y: 0, z: 0 } }),
          ...options,
        });
        useShape(box());
      });
      await world.advance(30);
      const state = world.physics.getBodyState(id);
      return [tenth(state?.linearVelocity.x), tenth(state?.angularVelocity.y), tenth(world.y(id))];
    };
    expect(await moving({ gravityScale: 0 }, 0)).toEqual([3, 2, 0]);
    const [vx = 9, wy = 9] = await moving(
      { gravityScale: 0, linearDamping: 1, angularDamping: 5 },
      10,
    );
    expect([vx < 2.5, wy < 1]).toEqual([true, true]);
    expect((await moving({}, 20))[2]).toBeLessThan(-1);
    const locked = await world.spawn(() => {
      useBody("dynamic", { gravityScale: 0, fixedRotation: true });
      useShape(box());
    });
    world.physics.applyAngularImpulse(locked, { y: 1 });
    expect(tenth(world.physics.getAngularVelocity(locked)?.y)).toBe(0);

    // CCD in the words of the record, quality through its export.
    const addresses: number[] = [];
    const iterations: unknown[] = [];
    const wasm = world.wasm;
    const reserve = wasm.physics3d_reserve_body_buffer.bind(wasm);
    wasm.physics3d_reserve_body_buffer = watched(addresses, reserve);
    const solver = wasm.physics3d_set_body_solver_iterations.bind(wasm);
    wasm.physics3d_set_body_solver_iterations = (slot, count) => {
      iterations.push(count);
      return solver(slot, count);
    };
    await world.spawn(() => void useBody("dynamic", { ccdEnabled: true, quality: "esport" }));
    const words = new Uint32Array(world.memory.buffer, addresses[0] ?? 0, layout.BODY_WORDS);
    const set = layout.BODY_FLAG_CCD_SET | layout.BODY_FLAG_CCD_ON;
    expect([(words[layout.BODY_FLAGS] ?? 0) & set, iterations]).toEqual([set, [2]]);

    // Layers: a ball of layer 8 that meets layer 2 only. Each word of a shape counts on its own.
    const still = await openActorWorld();
    await still.spawn(() => {
      useBody("fixed");
      useShape({ ...box(0), layer: 4 });
      useShape({ ...box(4), layer: 2 });
      useShape({ ...box(8), layer: 2, mask: 1 });
      useShape({ ...box(12), mask: 8 });
      useRecord().build();
      useShape({ ...convex(16), layer: 2 });
      useShape({ ...convex(20), layer: 4 });
    });
    const balls = [0, 4, 8, 12, 16, 20].map((x) => {
      const id = still.engine.createEntity();
      still.physics.createBody(id, { initialPosition: { x, y: 2, z: 0 } });
      still.physics.addCollider(id, {
        shape: { type: "sphere", radius: 0.25 },
        layer: 8,
        mask: 2,
      });
      return id;
    });
    await still.advance(90);
    const held = balls.map((ball) => still.y(ball) > 0);
    expect(held).toEqual([false, true, false, true, true, false]);

    // The pose is read at each build.
    let at = 1;
    let record: ReturnType<typeof useRecord> | undefined;
    const posed = await still.spawn(() => {
      record = useBody("fixed", { pose: () => ({ position: { x: 0, y: at, z: 30 } }) });
      useShape(box());
      useEntityId();
    });
    const first = still.y(posed);
    at = 7;
    record?.disable();
    record?.enable();
    expect([first, still.y(posed)]).toEqual([1, 7]);
  });
});
