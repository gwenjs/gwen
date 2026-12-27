/**
 * A 3D actor is drawn at its body: real WASM, public composables only. A reuse of a pooled actor
 * with a place is in `node-follows-body-3d.test.ts`.
 */
import { describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
  useTransform3D,
} from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { createRealEngine, hotReplaceActor, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";
import { entityIndex, type EntityId, type SpawnPlace } from "@gwenjs/schema";

type Engine = RealEngineHandle["engine"];
type Node = ReturnType<typeof useTransform3D>;
type Triple = readonly [number, number, number];
type ParentPose = { at: Triple; turn: readonly [number, number, number, number]; scale: Triple };

const DT = 1 / 60;
const STILL = { x: 0, y: 0, z: 0 };
/** A turn about y. */
const TURN = [0, 0.6, 0, 0.8] as const;

/** An f32 pose and a composed one differ in their last bits. `+ 0` turns -0 into 0. */
const round = (value: number) => Math.round(value * 1000) / 1000 + 0;

/** `[x, y, z, qx, qy, qz, qw]` of the node in the world. The sample is shared: copied here. */
function nodePose(node: Node): number[] {
  const { x, y, z, qx, qy, qz, qw } = node.world;
  return [x, y, z, qx, qy, qz, qw].map(round);
}

/** The same numbers of the body. Empty with no body. */
function bodyReader(engine: Engine) {
  const physics = engine.run(() => p3.usePhysics3D());
  return (id: EntityId): number[] => {
    const state = physics.getBodyState(id);
    if (state === undefined) return [];
    const { position: p, rotation: r } = state;
    return [p.x, p.y, p.z, r.x, r.y, r.z, r.w].map(round);
  };
}

/** A new definition, installed, then one actor of it with the 3D node and what `body` gave. */
async function spawn<T>(engine: Engine, body: () => T, place?: SpawnPlace) {
  let made: { id: EntityId; node: Node; body: T } | undefined;
  const def = defineActor(() => {
    const node = useTransform3D();
    made = { id: useEntityId(), node, body: body() };
    return {};
  });
  await engine.use(def._plugin);
  engine.run(() => useActor(def).spawn(place));
  if (made === undefined) throw new Error("no actor");
  return { def, ...made };
}

interface Scene {
  readonly world: RealEngineHandle;
  readonly engine: Engine;
  readonly bodyPose: (id: EntityId) => number[];
}

/** An engine with 3D physics and no gravity, disposed once `run` ends. */
async function in3D(physicsHz: number, run: (scene: Scene) => Promise<void>): Promise<void> {
  const world = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz });
  try {
    const { engine } = world;
    await engine.use(p3.Physics3DPlugin({ maxEntities: 64, gravity: STILL }));
    await run({ world, engine, bodyPose: bodyReader(engine) });
  } finally {
    await world.dispose();
  }
}

/** One body composable of one dimension: what moves it, and its handle. */
interface Mover {
  readonly move: () => void;
  readonly handle: { disable(): void; enable(): void };
}

interface Dimension {
  readonly variant: "physics2d" | "physics3d";
  /** The pose of a node, and of a body, at the origin. */
  readonly origin: readonly number[];
  readonly install: (engine: Engine) => Promise<unknown>;
  /** Called in a factory: reads the node of that actor. */
  readonly node: () => () => number[];
  readonly body: (engine: Engine) => (id: EntityId) => number[];
  /** A dynamic body, then a kinematic one, with no `initialPosition`. */
  readonly movers: readonly (() => Mover)[];
}

const FLAT: Dimension = {
  variant: "physics2d",
  origin: [0, 0, 0],
  install: (engine) => engine.use(p2.Physics2DPlugin({ gravity: { x: 0, y: 0 } })),
  node: () => {
    const transform = useTransform();
    return () => {
      const { x, y, rotation } = transform.world;
      return [x, y, rotation].map(round);
    };
  },
  body: (engine) => {
    const physics = engine.run(() => p2.usePhysics2D());
    return (id) => {
      const at = physics.getPosition(id);
      return at === null ? [] : [at.x, at.y, at.rotation].map(round);
    };
  },
  movers: [
    () => {
      const handle = p2.useDynamicBody({ gravityScale: 0 });
      return { handle, move: () => handle.setVelocity(9, 4) };
    },
    () => {
      const handle = p2.useKinematicBody();
      return { handle, move: () => handle.moveTo(9, 4, 0.5) };
    },
  ],
};

const DEEP: Dimension = {
  variant: "physics3d",
  origin: [0, 0, 0, 0, 0, 0, 1],
  install: (engine) => engine.use(p3.Physics3DPlugin({ gravity: STILL })),
  node: () => {
    const node = useTransform3D();
    return () => nodePose(node);
  },
  body: bodyReader,
  movers: [
    () => {
      const handle = p3.useDynamicBody({ gravityScale: 0 });
      return { handle, move: () => handle.setVelocity(9, 4, 0) };
    },
    () => {
      const handle = p3.useKinematicBody();
      return { handle, move: () => handle.moveTo(9, 4, 0, ...TURN) };
    },
  ],
};

/** Runs `run` for each mover of both dimensions, on an engine of its own. */
async function eachMover(
  run: (world: RealEngineHandle, dimension: Dimension, mover: () => Mover) => Promise<void>,
): Promise<void> {
  for (const dimension of [FLAT, DEEP]) {
    for (const mover of dimension.movers) {
      const world = await createRealEngine({
        variant: dimension.variant,
        maxEntities: 64,
        physicsHz: 60,
      });
      try {
        await dimension.install(world.engine);
        await run(world, dimension, mover);
      } finally {
        await world.dispose();
      }
    }
  }
}

/** A moved body, then `restart`: the node and the body are where they were. */
async function staysAfter(
  restart: (handle: Mover["handle"], swap: () => Promise<number>) => Promise<void>,
): Promise<void> {
  await eachMover(async (world, dimension, mover) => {
    const { engine } = world;
    let made: { id: EntityId; node: () => number[]; mover: Mover } | undefined;
    const setup = () => {
      made = { id: useEntityId(), node: dimension.node(), mover: mover() };
      return {};
    };
    const def = defineActor("Restarted", setup);
    await engine.use(def._plugin);
    engine.run(() => useActor(def).spawn());
    const bodyPose = dimension.body(engine);
    const actor = () => {
      if (made === undefined) throw new Error("no actor");
      return made;
    };
    actor().mover.move();
    await world.advance(30, DT);
    const before = bodyPose(actor().id);
    expect(before[0], dimension.variant).toBeGreaterThan(1);
    await restart(actor().mover.handle, async () => {
      const report = await hotReplaceActor(def, defineActor("Restarted", setup));
      return report.status === "applied" ? report.count : 0;
    });
    await world.advance(5, DT);
    expect([actor().node(), bodyPose(actor().id)], dimension.variant).toEqual([before, before]);
  });
}

describe("the node of a 3D body", () => {
  it("a lift rises 2 m at 60 and 0 Hz", async () => {
    for (const physicsHz of [60, 0]) {
      await in3D(physicsHz, async ({ world, engine, bodyPose }) => {
        const lift = await spawn(engine, () => p3.useKinematicBody());
        lift.body.setVelocity(0, 2, 0);
        await world.advance(1, DT); // The velocity reaches the body one frame late.
        const from = lift.node.world.y;
        await world.advance(60, DT);
        expect(lift.node.world.y - from, `${physicsHz} Hz`).toBeCloseTo(2);
        expect(nodePose(lift.node), `${physicsHz} Hz`).toEqual(bodyPose(lift.id));
      });
    }
  });

  it("moveTo moves and turns the node", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const actor = await spawn(engine, () => p3.useKinematicBody());
      actor.body.moveTo(3, 4, 5, ...TURN);
      await world.advance(1, DT);
      const aim = [3, 4, 5, ...TURN];
      expect([nodePose(actor.node), bodyPose(actor.id)]).toEqual([aim, aim]);
    });
  });

  it("a hero node follows its body", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const floor = () => {
        p3.useStaticBody();
        p3.useBoxCollider({ w: 60, h: 1, d: 10 });
      };
      await spawn(engine, floor, { at: [0, -0.5, 0] });
      await world.advance(1, DT);
      const walk = () => {
        const hero = p3.useCharacterController();
        p3.useCapsuleCollider({ radius: 0.3, height: 1 });
        onUpdate((dt) => hero.move({ x: 3, y: -1, z: 0 }, dt));
      };
      const hero = await spawn(engine, walk, { at: [0, 0.82, 0] });
      for (let frame = 0; frame < 30; frame += 1) {
        await world.advance(1, DT);
        expect(nodePose(hero.node), `frame ${frame}`).toEqual(bodyPose(hero.id));
      }
      expect(hero.node.world.x).toBeGreaterThan(1);
    });
  });

  it("a child of a parent at x 10 is at x 11", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const parent = await spawn(engine, () => {}, { at: [10, 0, 0] });
      const child = await spawn(engine, () => void p3.useDynamicBody({ gravityScale: 0 }), {
        at: [1, 0, 0],
        parent: { entityId: parent.id },
      });
      await world.advance(1, DT);
      expect([nodePose(child.node)[0], bodyPose(child.id)[0]]).toEqual([11, 11]);
    });
  });

  it("a moved scaled parent leaves nodes at bodies", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const parent = await spawn(engine, () => {}, { at: [0, 0, 0] });
      const under = (z: number): SpawnPlace => ({
        at: [1, 0, z],
        parent: { entityId: parent.id },
      });
      const dynamic = await spawn(engine, () => p3.useDynamicBody({ gravityScale: 0 }), under(0));
      const kinematic = await spawn(engine, () => p3.useKinematicBody(), under(5));
      const walk = () => {
        const hero = p3.useCharacterController();
        p3.useCapsuleCollider({ radius: 0.3, height: 1 });
        onUpdate((dt) => hero.move({ x: 1, y: 0, z: 0 }, dt));
      };
      const hero = await spawn(engine, walk, under(10));
      dynamic.body.setVelocity(0, 1, 0);
      kinematic.body.setVelocity(0, 1, 0);
      kinematic.body.setAngularVelocity(0, 1, 0);
      await world.advance(2, DT);
      const moves: readonly ParentPose[] = [
        { at: [5, 2, -1], turn: [0, 0.6, 0, 0.8], scale: [2, 3, 4] },
        { at: [-3, 1, 2], turn: [0.28, 0, 0, 0.96], scale: [0.5, 2, 1] },
      ];
      for (const { at, turn, scale } of moves) {
        parent.node.setPosition(...at);
        parent.node.setRotation(...turn);
        parent.node.setScale(...scale);
        await world.advance(3, DT);
        for (const [name, child] of Object.entries({ dynamic, kinematic, hero })) {
          expect(nodePose(child.node), `${name}, parent at ${at}`).toEqual(bodyPose(child.id));
        }
      }
    });
  });

  it("a child of a moving body", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const parent = await spawn(engine, () => p3.useKinematicBody());
      const child = await spawn(engine, () => p3.useDynamicBody({ gravityScale: 0 }), {
        at: [1, 0, 0],
        parent: { entityId: parent.id },
      });
      parent.body.setVelocity(0, 2, 0);
      parent.body.setAngularVelocity(0, 0, 1);
      child.body.setVelocity(1, 0, 0);
      for (let frame = 0; frame < 10; frame += 1) {
        await world.advance(1, DT);
        expect(nodePose(child.node), `frame ${frame}`).toEqual(bodyPose(child.id));
      }
      expect(parent.node.world.y).toBeGreaterThan(0.2);
    });
  });

  it("a child outlives its parent", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const parent = await spawn(engine, () => {}, { at: [10, 0, 0] });
      const child = await spawn(engine, () => p3.useDynamicBody({ gravityScale: 0 }), {
        at: [1, 0, 0],
        parent: { entityId: parent.id },
      });
      child.body.setVelocity(0, 0, 1);
      await world.advance(1, DT);
      engine.run(() => useActor(parent.def).despawn(parent.id));
      await world.advance(1, DT);
      const from = child.node.world.z;
      await world.advance(30, DT);
      expect([engine.isAlive(parent.id), engine.isAlive(child.id)]).toEqual([false, true]);
      expect(child.node.world.z - from).toBeCloseTo(0.5);
      expect(nodePose(child.node)).toEqual(bodyPose(child.id));
      expect(nodePose(child.node)[0]).toBe(11);
    });
  });

  it("disable then enable keeps the body", async () => {
    await staysAfter(async (handle) => {
      handle.disable();
      handle.enable();
    });
  });

  it.runIf(__GWEN_DEV__)("a hot swap keeps the body", async () => {
    await staysAfter(async (_handle, swap) => {
      expect(await swap()).toBe(1);
    });
  });

  it("a reuse with no place in 2D and 3D", async () => {
    await eachMover(async (world, dimension, mover) => {
      const { engine } = world;
      let made: { node: () => number[]; move: () => void } | undefined;
      const def = defineActor(() => {
        made = { node: dimension.node(), move: mover().move };
        return {};
      });
      await engine.use(def._plugin);
      const poolDef = defineActorPool(def, { size: 1 });
      await engine.use(poolDef.plugin);
      const pool = engine.run(() => useActorPool(poolDef));
      const bodyPose = dimension.body(engine);
      const first = engine.run(() => pool.acquire());
      made?.move();
      await world.advance(30, DT);
      expect(made?.node()[0], dimension.variant).toBeGreaterThan(1);
      pool.release(first);
      await world.advance(1, DT); // A release takes effect at the end of a frame.
      const next = engine.run(() => pool.acquire());
      await world.advance(2, DT);
      expect(entityIndex(next)).toBe(entityIndex(first));
      const origin = dimension.origin;
      expect([made?.node(), bodyPose(next)], dimension.variant).toEqual([origin, origin]);
    });
  });

  it("a fixed body keeps a hand-written node", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const wall = await spawn(engine, () => void p3.useStaticBody());
      wall.node.setPosition(5, 1, 0);
      await world.advance(3, DT);
      expect([nodePose(wall.node), bodyPose(wall.id)]).toEqual([
        [5, 1, 0, 0, 0, 0, 1],
        DEEP.origin,
      ]);
    });
  });

  it("the node follows setBodyKind", async () => {
    await in3D(60, async ({ world, engine, bodyPose }) => {
      const physics = engine.run(() => p3.usePhysics3D());
      const actor = await spawn(engine, () => {
        physics.createBody(useEntityId(), { kind: "kinematic", gravityScale: 0 });
      });
      const at = async (frames: number) => {
        await world.advance(frames, DT);
        expect(nodePose(actor.node)).toEqual(bodyPose(actor.id));
        return nodePose(actor.node).slice(0, 2);
      };
      physics.setKinematicPosition(actor.id, { x: 1, y: 0, z: 0 });
      expect(await at(1)).toEqual([1, 0]);
      physics.setBodyKind(actor.id, "dynamic");
      // The last kinematic move left a velocity on x: set all three.
      physics.setBodyState(actor.id, { linearVelocity: { x: 0, y: 2, z: 0 } });
      expect(await at(30)).toEqual([1, 1]);
      physics.setBodyKind(actor.id, "kinematic");
      physics.setKinematicPosition(actor.id, { x: -4, y: 3, z: 0 });
      expect(await at(1)).toEqual([-4, 3]);
    });
  });

  it("two engines, one slot, two places", async () => {
    await in3D(60, async (left) => {
      await in3D(60, async (right) => {
        const a = await spawn(left.engine, () => p3.useKinematicBody());
        const b = await spawn(right.engine, () => p3.useKinematicBody());
        a.body.moveTo(3, 0, 0);
        b.body.moveTo(-7, 0, 0);
        await left.world.advance(1, DT);
        await right.world.advance(1, DT);
        expect(entityIndex(a.id)).toBe(entityIndex(b.id));
        expect([nodePose(a.node)[0], nodePose(b.node)[0]]).toEqual([3, -7]);
        expect(nodePose(a.node)).toEqual(left.bodyPose(a.id));
        expect(nodePose(b.node)).toEqual(right.bodyPose(b.id));
      });
    });
  });
});
