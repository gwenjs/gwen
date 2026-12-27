/**
 * A 3D joint declared in an actor factory is made when the factory ends, wherever `useJoint` is
 * written. Real plugin, real `defineActor`, real WASM, 60 Hz.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActorPool, onStart, useActorPool, useEntityId, useStates } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { hotReplaceActor } from "@gwenjs/core/testing";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useJoint, type UseJointHandle, type UseJointOpts } from "../../src/composables/use-joint";
import type { DynamicBodyHandle } from "../../src/types/bodies";
import { codeOf, disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

const NO_JOINT = 0xffffffff;
type World = Awaited<ReturnType<typeof openActorWorld>>;

/** A fixed body at the origin, made by the service. */
function anchorIn(world: World): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed" });
  return id;
}

/** Welds the current actor 2 m right of `anchor`: held, it rests at (2, 0). */
const weld = (anchor: EntityId): UseJointOpts => ({
  type: "fixed",
  bodyA: anchor,
  bodyB: useEntityId(),
  anchorA: { x: 2 },
});

const box = () => useBoxCollider({ w: 1, h: 1 });

/** A joint above the body: the order that needs the end of the factory. */
function hung(joint: () => unknown): void {
  joint();
  useDynamicBody();
  box();
}

const tenth = (value: number | undefined) => Math.round((value ?? Number.NaN) * 10) / 10 + 0;

/** `"x y"` of the body, to a tenth. */
function pose(world: World, id: EntityId): string {
  const at = world.physics.getBodyState(id)?.position;
  return `${tenth(at?.x)} ${tenth(at?.y)}`;
}

/** The pose after `frames`. */
async function after(world: World, id: EntityId, frames = 90): Promise<string> {
  await world.advance(frames);
  return pose(world, id);
}

const noBody = (world: World) =>
  world.messages("warn").filter((text) => text.includes("no body")).length;

/** Pushes each load along x, y and z at once: the world axes each one moved on. */
async function freeAxes(world: World, loads: readonly EntityId[]): Promise<string[]> {
  for (const load of loads) world.physics.setLinearVelocity(load, { x: 1, y: 1, z: 1 });
  await world.advance(30);
  return loads.map((load) => {
    const at = world.physics.getBodyState(load)?.position;
    return (["x", "y", "z"] as const).filter((k) => Math.abs(at?.[k] ?? 0) > 0.1).join("");
  });
}

const ORDERS = [
  ["joint", "body", "collider"],
  ["body", "joint", "collider"],
  ["collider", "joint", "body"],
] as const;

/** The factory of a welded box, its three composables in `order`. */
function inOrder(order: (typeof ORDERS)[number], anchor: EntityId) {
  const steps = {
    joint: () => void useJoint(weld(anchor)),
    body: () => void useDynamicBody(),
    collider: () => void box(),
  };
  return () => order.forEach((step) => steps[step]());
}

/** A pool of one actor that a hot swap reaches. */
async function swappable(world: World, setup: () => void) {
  const version = () => world.define(setup, "Swapped");
  const [first, next] = [version(), version()];
  await world.engine.use(first._plugin);
  const poolDef = defineActorPool(first, { size: 1 });
  await world.engine.use(poolDef.plugin);
  const pool = world.engine.run(() => useActorPool(poolDef));
  return {
    first,
    next,
    acquire: () => world.engine.run(() => pool.acquire()),
    release: (id: EntityId) => void pool.release(id),
  };
}

describe("a 3D joint in an actor factory", () => {
  it("any order holds", async () => {
    const seen: string[] = [];
    for (const order of ORDERS) {
      const world = await openActorWorld();
      const id = await world.spawn(inOrder(order, anchorIn(world)));
      const kept = await after(world, id);
      seen.push(`${order.join(" ")}: ${world.physics.getBodyKind(id)} ${kept}`);
    }
    expect(seen).toEqual(ORDERS.map((order) => `${order.join(" ")}: dynamic 2 0`));

    // Two joints on one actor, and the same in a second engine.
    const worlds = [await openActorWorld(), await openActorWorld()];
    const two: { world: World; id: EntityId; joints: UseJointHandle[] }[] = [];
    for (const world of worlds) {
      const anchors = [anchorIn(world), anchorIn(world)];
      const joints: UseJointHandle[] = [];
      const id = await world.spawn(() =>
        hung(() => anchors.forEach((anchor) => joints.push(useJoint(weld(anchor))))),
      );
      two.push({ world, id, joints });
    }
    for (const { world, id, joints } of two) {
      expect(await after(world, id)).toBe("2 0");
      const ids = joints.map((joint) => joint.id);
      expect([new Set(ids).size, ids.includes(NO_JOINT)]).toEqual([2, false]);
    }
  });

  it("joint timing", async () => {
    const world = await openActorWorld();
    const anchor = anchorIn(world);
    let handle: UseJointHandle | undefined;
    const ids: Record<string, number> = {};
    const id = await world.spawn(() => {
      useDynamicBody();
      box();
      handle = useJoint(weld(anchor));
      ids.factory = handle.id;
      const self = useEntityId();
      const join = () => useJoint({ type: "ball", bodyA: anchor, bodyB: self }).id;
      onStart(() => void (ids.onStart = join()));
      onUpdate(() => void (ids.onUpdate ??= join()));
    });
    ids.after = handle?.id ?? NO_JOINT;
    await world.advance(1);
    ids.run = world.engine.run(() => useJoint({ type: "ball", bodyA: anchor, bodyB: id }).id);
    const made = Object.fromEntries(Object.entries(ids).map(([at, n]) => [at, n !== NO_JOINT]));
    expect(made).toEqual({
      factory: false,
      onStart: true,
      onUpdate: true,
      after: true,
      run: true,
    });
  });

  it("options at the call", async () => {
    /** An `x` read through the prototype, as of a vector class. */
    class Live {
      constructor(public at: number) {}
      get x(): number {
        return this.at;
      }
    }
    const world = await openActorWorld(0);
    const [anchor, other] = [anchorIn(world), anchorIn(world)];
    world.physics.setBodyState(other, { position: { x: 0, y: 4, z: 0 } });
    const slider = await world.spawn(() =>
      hung(() => {
        const anchorA = new Live(2);
        const axis = { x: 1, y: 0 };
        const limits: [number, number] = [0, 1];
        const opts = {
          type: "prismatic" as const,
          bodyA: anchor,
          bodyB: useEntityId(),
          anchorA,
          axis,
          limits,
        };
        useJoint(opts);
        anchorA.at = 5;
        axis.x = 0;
        axis.y = 1;
        limits[1] = 3;
        opts.bodyA = other;
      }),
    );
    const pulled = await after(world, slider);
    world.physics.setLinearVelocity(slider, { x: 1, y: 1 });
    expect([pulled, await after(world, slider, 180)]).toEqual(["2 0", "3 0"]);

    const springs = await openActorWorld(0);
    const base = anchorIn(springs);
    const sprung = await springs.spawn(() => {
      const spring = {
        type: "spring" as const,
        bodyA: base,
        bodyB: useEntityId(),
        restLength: 2,
        stiffness: 100,
        damping: 20,
      };
      useJoint(spring);
      useDynamicBody({ initialPosition: { x: 1 } });
      box();
      spring.restLength = 4;
      spring.stiffness = 0;
    });
    expect(await after(springs, sprung, 300)).toBe("2 0");
  });

  it("factory calls apply", async () => {
    const calls: [string, (joint: UseJointHandle) => void][] = [
      ["velocity", (joint) => joint.setMotorVelocity(1, 100)],
      [
        "velocity then position",
        (joint) => {
          joint.setMotorVelocity(1, 100);
          joint.setMotorPosition(0.5, 100, 20);
        },
      ],
      [
        "position then velocity",
        (joint) => {
          joint.setMotorPosition(-3, 100, 20);
          joint.setMotorVelocity(1, 100);
        },
      ],
      ["off", (joint) => joint.setEnabled(false)],
      [
        "off then on",
        (joint) => {
          joint.setEnabled(false);
          joint.setEnabled(true);
        },
      ],
    ];
    const seen: string[] = [];
    for (const [name, call] of calls) {
      const world = await openActorWorld();
      const anchor = anchorIn(world);
      try {
        const id = await world.spawn(() =>
          hung(() => {
            const self = useEntityId();
            call(useJoint({ type: "prismatic", bodyA: anchor, bodyB: self, axis: { x: 1 } }));
          }),
        );
        await world.advance(120);
        const at = world.physics.getBodyState(id)?.position;
        const height = (at?.y ?? Number.NaN) < -5 ? "fell" : "held";
        seen.push(`${name}: ${tenth(at?.x)} ${height}`);
      } catch (error: unknown) {
        seen.push(`${name}: ${codeOf(error)}`);
      }
    }
    expect(seen).toEqual([
      "velocity: 2 held",
      "velocity then position: 0.5 held",
      "position then velocity: 2 held",
      "off: 0 fell",
      "off then on: 0 held",
    ]);
  });

  it("a disposed joint", async () => {
    const seen: string[] = [];
    for (const when of ["factory", "spawn frame"] as const) {
      const world = await openActorWorld();
      const anchor = anchorIn(world);
      let disposed: UseJointHandle | undefined;
      const id = await world.spawn(() => {
        const self = useEntityId();
        // The sibling, a slider on x, holds y. The weld that is disposed would hold x too.
        useJoint({ type: "prismatic", bodyA: anchor, bodyB: self, axis: { x: 1 } });
        disposed = useJoint({ type: "fixed", bodyA: anchor, bodyB: self });
        if (when === "factory") disposed.dispose();
        useDynamicBody({ initialLinearVelocity: { x: 1 } });
        box();
      });
      if (when === "spawn frame") disposed?.dispose();
      seen.push(`${when}: ${await after(world, id, 60)}`);
    }
    expect(seen).toEqual(["factory: 1 0", "spawn frame: 1 0"]);
  });

  it("reuse and disable", async () => {
    const world = await openActorWorld();
    const anchor = anchorIn(world);
    let body: DynamicBodyHandle | undefined;
    const pool = await world.pooled(() => {
      useJoint(weld(anchor));
      body = useDynamicBody();
      box();
    });
    const id = pool.acquire();
    const first = await after(world, id);
    pool.release(id);
    await world.advance(1);
    pool.acquire();
    const second = await after(world, id);
    body?.disable();
    body?.enable();
    await world.advance(60);
    const fell = (world.physics.getBodyState(id)?.position.y ?? Number.NaN) < -2;
    expect([first, second, fell]).toEqual(["2 0", "2 0", true]);
  });

  it.runIf(__GWEN_DEV__)("a hot swap", async () => {
    const seen: string[] = [];
    const wanted: string[] = [];
    for (const order of ORDERS) {
      for (const state of ["live", "released"] as const) {
        const world = await openActorWorld();
        const actors = await swappable(world, inOrder(order, anchorIn(world)));
        let id = actors.acquire();
        await world.advance(2);
        if (state === "released") actors.release(id);
        await world.advance(1);
        await hotReplaceActor(actors.first, actors.next);
        if (state === "released") id = actors.acquire();
        const swapped = await after(world, id);
        actors.release(id);
        await world.advance(1);
        const again = await after(world, actors.acquire());
        const name = `${order.join(" ")}, ${state}`;
        seen.push(`${name}: ${swapped}, ${again}, ${noBody(world)} warnings`);
        wanted.push(`${name}: 2 0, 2 0, 0 warnings`);
      }
    }
    expect(seen).toEqual(wanted);
  });

  it("no body", async () => {
    const world = await openActorWorld();
    const anchor = anchorIn(world);
    const spawned = await world
      .spawn(() => {
        const joint = useJoint(weld(anchor));
        joint.setMotorVelocity(1, 1);
        joint.setMotorPosition(1, 1, 1);
        joint.setEnabled(false);
      })
      .then(() => "spawned", codeOf);
    expect([spawned, noBody(world)]).toEqual(["spawned", __GWEN_DEV__ ? 1 : 0]);
  });

  it("a refused joint", async () => {
    const world = await openActorWorld();
    const anchor = anchorIn(world);
    const dead = world.engine.createEntity();
    world.engine.destroyEntity(dead);
    const cases: [string, () => void][] = [
      ["dead id", () => void useJoint({ ...weld(anchor), bodyA: dead })],
      ["NaN anchor", () => void useJoint({ ...weld(anchor), anchorA: { x: Number.NaN } })],
      [
        "NaN motor",
        () => {
          const self = useEntityId();
          const slider = useJoint({ type: "prismatic", bodyA: anchor, bodyB: self });
          slider.setMotorVelocity(Number.NaN, 1);
        },
      ],
    ];
    const seen: string[] = [];
    for (const [name, declare] of cases) {
      let atCall = "no error";
      const spawned = await world
        .spawn(() => {
          useDynamicBody();
          box();
          try {
            declare();
          } catch (error: unknown) {
            atCall = codeOf(error);
          }
        })
        .then(() => "spawned", codeOf);
      seen.push(`${name}: call ${atCall}, spawn ${spawned}`);
    }
    expect(seen).toEqual([
      "dead id: call no error, spawn PHYSICS3D:STALE_ENTITY",
      "NaN anchor: call no error, spawn PHYSICS3D:INVALID_JOINT",
      "NaN motor: call no error, spawn PHYSICS3D:INVALID_JOINT",
    ]);
  });

  it("factory zeros", async () => {
    const moved: string[] = [];
    for (const axis of [{}, { x: 0, y: 0, z: 0 }]) {
      const world = await openActorWorld(0);
      const anchor = anchorIn(world);
      const slider = () =>
        useJoint({ type: "prismatic", bodyA: anchor, bodyB: useEntityId(), axis });
      const id = await world.spawn(() => hung(slider));
      moved.push(...(await freeAxes(world, [id])));
    }
    // `{}` is the y axis; written zeros are sent as they are, x for a slider.
    expect(moved).toEqual(["y", "x"]);
  });

  it("a joint in a state", async () => {
    const world = await openActorWorld(0);
    const anchor = anchorIn(world);
    const loads: EntityId[] = [];
    const atCall: string[] = [];
    const slide = (where: string) => () => {
      const load = world.engine.createEntity();
      world.physics.createBody(load, { mass: 1 });
      const axis = { x: 1 };
      const joint = useJoint({ type: "prismatic", bodyA: anchor, bodyB: load, axis });
      atCall.push(`${where}: ${joint.id === NO_JOINT ? "no joint" : "made"}`);
      loads.push(load);
    };
    let leave: (() => void) | undefined;
    await world.spawn(() => {
      const a = { enter: slide("first enter"), exit: slide("exit") };
      const states = useStates("a", { a, b: { enter: slide("enter after go") } });
      leave = () => states.go("b");
    });
    leave?.();
    expect([atCall, await freeAxes(world, loads)]).toEqual([
      ["first enter: made", "exit: made", "enter after go: made"],
      ["x", "x", "x"],
    ]);
  });
});
