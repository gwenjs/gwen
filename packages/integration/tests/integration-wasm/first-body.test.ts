/**
 * A body with a start pose on an actor that has a node: the node is at that pose from the build on,
 * so a picture before the first step draws the body there. Real physics, 2D and 3D.
 */
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { Physics2DPlugin, useBoxCollider, useKinematicBody } from "@gwenjs/physics2d";
import {
  Physics3DPlugin,
  useBoxCollider as useBoxCollider3D,
  useDynamicBody,
  useKinematicBody as useKinematicBody3D,
} from "@gwenjs/physics3d";
import { entityIndex, type EntityId, type GwenLogEntry } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useEntityId,
  useTransform,
  useTransform3D,
} from "#gwen/actor";
import { defineScene, onEnter, onExit } from "#gwen/scene";
import { hotReplaceScene } from "../fixtures/first-pose-rig";
import { runScenes } from "../fixtures/scene-driver/index";

declare const __GWEN_DEV__: boolean;

type Kind = "2d kinematic" | "3d dynamic" | "3d kinematic";

const KINDS: readonly Kind[] = ["2d kinematic", "3d dynamic", "3d kinematic"];

interface Props {
  /** The start position is `(x, 2)`, at `z = 1` in 3D. */
  readonly x: number;
  /** Start turned by half a radian. */
  readonly turned?: boolean;
  /** The entity the node is a child of. */
  readonly parent?: EntityId;
}

/**
 * An actor with a node of scale 2 and a body of `kind` with a start pose. `tree` sets the parent
 * of a 3D node.
 */
function bodyActor(kind: Kind, tree?: ReturnType<World["bridge"]["engine"]>) {
  return defineActor(
    `first-body-${kind}`,
    definePrefab([]),
    ({ x, turned, parent }: Props = { x: 3 }) => {
      const id = useEntityId();
      if (kind === "2d kinematic") {
        const node = useTransform();
        node.scaleTo(2, 2);
        if (parent !== undefined) node.setParent(parent);
        const body = useKinematicBody({
          initialPosition: { x, y: 2 },
          ...(turned ? { initialRotation: 0.5 } : {}),
        });
        useBoxCollider({ w: 1, h: 1 });
        return {
          id,
          body,
          move: () => body.teleport(8, 8),
          node: () => `${node.worldRaw.x},${node.worldRaw.y}`,
        };
      }
      const node = useTransform3D();
      node.setScale(2, 2, 2);
      // `useTransform3D` has no parent call: the engine export is the way.
      if (parent !== undefined && tree !== undefined) {
        tree.transform3d_set_parent(entityIndex(id), entityIndex(parent));
      }
      const start = {
        initialPosition: { x, y: 2, z: 1 },
        ...(turned
          ? { initialRotation: { x: 0, y: 0, z: Math.sin(0.25), w: Math.cos(0.25) } }
          : {}),
      };
      const body = kind === "3d dynamic" ? useDynamicBody(start) : useKinematicBody3D(start);
      useBoxCollider3D({ w: 1, h: 1, d: 1 });
      return { id, body, move: () => {}, node: () => `${node.world.x},${node.world.y}` };
    },
  );
}

/** A node at `(10, 10)` turned by one radian. */
const Parent = defineActor("first-body-parent", definePrefab([]), () => {
  const node = useTransform();
  node.setPosition(10, 10);
  node.rotateTo(1);
  return { id: useEntityId() };
});

const Parent3D = defineActor("first-body-parent-3d", definePrefab([]), () => {
  const node = useTransform3D();
  node.setPosition(10, 10, 0);
  node.setRotation(0, 0, Math.sin(0.5), Math.cos(0.5));
  return { id: useEntityId() };
});

const round = (value: number): number => Math.round(value * 1000) / 1000;

/** The engine with the physics of `kind`, no gravity, and what a test reads of it. */
async function worldOf(kind: Kind, handle: RealEngineHandle, logged: readonly GwenLogEntry[]) {
  const flat = kind === "2d kinematic";
  const { engine } = handle;
  await engine.use(
    flat
      ? Physics2DPlugin({ gravity: { x: 0, y: 0 } })
      : Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }),
  );
  /** What `transform:2d` or `transform:3d` reads for `id`: position, turn about z and x scale. */
  const picture = (id: EntityId): (() => string) => {
    if (flat) {
      const reader = engine.inject("transform:2d");
      const ref = reader.track(id);
      const out = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
      return () =>
        reader.read(ref, out)
          ? `${round(out.x)},${round(out.y)} r${round(out.rotation)} s${round(out.scaleX)}`
          : "none";
    }
    const reader = engine.inject("transform:3d");
    const ref = reader.track(id);
    const turn = { qx: 0, qy: 0, qz: 0, qw: 1 };
    const out = { x: 0, y: 0, z: 0, ...turn, scaleX: 1, scaleY: 1, scaleZ: 1 };
    return () =>
      reader.read(ref, out)
        ? `${round(out.x)},${round(out.y)},${round(out.z)} q${round(out.qz)} s${round(out.scaleX)}`
        : "none";
  };
  return {
    engine,
    bridge: handle.bridge,
    picture,
    /** The warnings of a body that takes its node back from another writer. */
    owned: () => logged.filter((entry) => entry.message.includes("TRANSFORM_OWNED")),
  };
}

type World = Awaited<ReturnType<typeof worldOf>>;

/** Run `body` on a real engine at 60 steps, released after. */
async function withWorld(kind: Kind, body: (world: World) => Promise<void>): Promise<void> {
  const logged: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: kind === "2d kinematic" ? "physics2d" : "physics3d",
    maxEntities: 32,
    physicsHz: 60,
    scenes: true,
    logger: { providers: [{ handle: (entry) => void logged.push(entry) }] },
  });
  try {
    await body(await worldOf(kind, handle, logged));
  } finally {
    await handle.dispose();
  }
}

/** The picture of `id` under a `menu` hold, then after its first steps. */
async function heldThenStepped(world: World, spawn: () => EntityId): Promise<string[]> {
  const { engine } = world;
  const release = engine.time.holdSimulation("menu");
  const read = world.picture(spawn());
  await engine.advance(1 / 60);
  const held = read();
  release();
  await engine.advance(1 / 60);
  await engine.advance(1 / 60);
  return [held, read()];
}

/** The same pose under the hold and after the steps. */
const same = (pose: string): string[] => [pose, pose];

describe("a body on an actor with a node", () => {
  it("a new body at its start", async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      for (const child of [false, true]) {
        for (const turned of [false, true]) {
          await withWorld(kind, async (world) => {
            const { engine } = world;
            const Body = bodyActor(kind, world.bridge.engine());
            const Above = kind === "2d kinematic" ? Parent : Parent3D;
            await engine.use(Above._plugin);
            await engine.use(Body._plugin);
            await engine.startExternal();
            const parents = engine.run(() => useActor(Above));
            const bodies = engine.run(() => useActor(Body));
            const parent = child ? parents.spawn() : undefined;
            await engine.advance(1 / 60);
            const spawn = () =>
              bodies.spawn({ x: 3, turned, ...(parent === undefined ? {} : { parent }) });
            seen[`${kind}${child ? " child" : ""}${turned ? " turned" : ""}`] = {
              pictures: await heldThenStepped(world, spawn),
              owned: world.owned(),
            };
          });
        }
      }
    }
    const at = (pose: string) => ({ pictures: same(pose), owned: [] });
    const flat = [at("3,2 r0 s2"), at("3,2 r0.5 s2")];
    const solid = [at("3,2,1 q0 s2"), at("3,2,1 q0.247 s2")];
    const rows = (kind: Kind, [straight, turned]: typeof flat) => ({
      [kind]: straight,
      [`${kind} turned`]: turned,
      [`${kind} child`]: straight,
      [`${kind} child turned`]: turned,
    });
    expect(seen).toEqual({
      ...rows("2d kinematic", flat),
      ...rows("3d dynamic", solid),
      ...rows("3d kinematic", solid),
    });
  });

  it("a pooled body at its start", async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      await withWorld(kind, async (world) => {
        const { engine } = world;
        const Body = bodyActor(kind);
        const Pool = defineActorPool(Body, { size: 1 });
        await engine.use(Body._plugin);
        await engine.use(Pool.plugin);
        await engine.startExternal();
        const pool = engine.run(() => useActorPool(Pool));
        const first = pool.acquire();
        const read = world.picture(first);
        await engine.advance(1 / 60);
        if (kind === "2d kinematic")
          engine
            .run(() => useActor(Body))
            .getAll()[0]
            ?.move();
        else
          engine.inject("physics3d").setBodyState(first, {
            position: { x: 8, y: 8, z: 1 },
          });
        for (let step = 0; step < 3; step += 1) await engine.advance(1 / 60);
        const moved = read();
        pool.release(first);
        await engine.advance(1 / 60);
        let again: EntityId | undefined;
        const pictures = await heldThenStepped(world, () => (again = pool.acquire()));
        seen[kind] = { same: again === first, moved, pictures, owned: world.owned() };
      });
    }
    // A 2D pool release gives the node back at scale 1, with or without this body.
    const flat = { same: true, moved: "8,8 r0 s2", pictures: same("3,2 r0 s1"), owned: [] };
    const solid = { same: true, moved: "8,8,1 q0 s2", pictures: same("3,2,1 q0 s2"), owned: [] };
    expect(seen).toEqual({ "2d kinematic": flat, "3d dynamic": solid, "3d kinematic": solid });
  });

  it("enable places the node", async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of ["2d kinematic", "3d kinematic"] as const) {
      await withWorld(kind, async (world) => {
        const { engine } = world;
        const Body = bodyActor(kind);
        await engine.use(Body._plugin);
        await engine.startExternal();
        const bodies = engine.run(() => useActor(Body));
        const id = bodies.spawn();
        const actor = bodies.getAll()[0];
        if (actor === undefined) throw new Error("no actor was spawned");
        await engine.advance(1 / 60);
        if (kind === "2d kinematic") actor.move();
        else engine.inject("physics3d").setBodyState(id, { position: { x: 8, y: 8, z: 1 } });
        for (let step = 0; step < 3; step += 1) await engine.advance(1 / 60);
        const moved = actor.node();
        actor.body.disable();
        await engine.advance(1 / 60);
        actor.body.enable();
        // No step: only the parents are folded into the node.
        world.bridge.engine().update_transforms();
        seen[kind] = { moved, enabled: actor.node(), owned: world.owned() };
      });
    }
    const placed = { moved: "8,8", enabled: "3,2", owned: [] };
    expect(seen).toEqual({ "2d kinematic": placed, "3d kinematic": placed });
  });

  it.runIf(__GWEN_DEV__)("a hot swap shows its body", async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      await withWorld(kind, async (world) => {
        const { engine } = world;
        const Body = bodyActor(kind);
        await engine.use(Body._plugin);
        await engine.startExternal();
        const bodies = engine.run(() => useActor(Body));
        let read: (() => string) | undefined;
        const pictures: string[] = [];
        engine.hooks.hook("engine:render", () => {
          if (read) pictures.push(`${engine.frame.steps} steps: ${read()}`);
        });
        const level = (x: number) =>
          defineScene("Level", () => {
            let id: EntityId;
            onEnter(() => {
              id = bodies.spawn({ x });
              read = world.picture(id);
            });
            onExit(() => bodies.despawn(id));
          });
        const old = level(1);
        await runScenes(engine, [old], "Level");
        await engine.advance(1 / 60);
        pictures.length = 0;
        await hotReplaceScene(old, level(3));
        await engine.advance(1 / 144);
        seen[kind] = pictures;
      });
    }
    expect(seen).toEqual({
      "2d kinematic": ["0 steps: 3,2 r0 s2"],
      "3d dynamic": ["0 steps: 3,2,1 q0 s2"],
      "3d kinematic": ["0 steps: 3,2,1 q0 s2"],
    });
  });
});
