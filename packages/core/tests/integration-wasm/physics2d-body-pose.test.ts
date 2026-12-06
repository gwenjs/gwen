/**
 * A 2D body that gives no pose starts at the pose of its entity's transform, and
 * `offsetX`/`offsetY` of the three collider composables are collider offsets.
 * Every case runs on the real `gwen-core` WASM through `createRealEngine`, at 60 Hz,
 * with real actors and prefabs placed by a real layout.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { GwenLogEntry } from "@gwenjs/schema";

import { defineActor, definePrefab } from "../../src/actor/index.js";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor, placeGroup, placePrefab } from "../../src/actor/runtime/place.js";
import type { LayoutDefinition, LayoutHandle, PlaceHandle } from "../../src/actor/runtime/types.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { useBoxCollider } from "../../../physics2d/src/composables/use-box-collider";
import { useCapsuleCollider } from "../../../physics2d/src/composables/use-capsule-collider";
import { useDynamicBody } from "../../../physics2d/src/composables/use-dynamic-body";
import { useKinematicBody } from "../../../physics2d/src/composables/use-kinematic-body";
import { useSphereCollider } from "../../../physics2d/src/composables/use-sphere-collider";
import { useStaticBody } from "../../../physics2d/src/composables/use-static-body";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { CollisionContact, Physics2DAPI, Physics2DConfig } from "../../../physics2d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
const NO_GRAVITY: Physics2DConfig = { gravity: { x: 0, y: 0 } };

const Marker = defineComponent({
  name: "PhysicsBodyPoseMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  readonly entries: readonly GwenLogEntry[];
  readonly contacts: readonly CollisionContact[];
  readonly layouts: Array<{ dispose(): Promise<void> }>;
}

const opened: World[] = [];

/** Layouts first, then the engine, for every world a case opened. */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  for (const world of worlds) {
    try {
      for (const layout of world.layouts) await layout.dispose();
    } finally {
      await world.handle.dispose();
    }
  }
});

/** A real physics2d engine whose logger entries and contacts are captured. Released in `afterEach`. */
async function openWorld(
  config: Physics2DConfig = {},
  minLevel: "warn" | "debug" = "warn",
): Promise<World> {
  const entries: GwenLogEntry[] = [];
  const contacts: CollisionContact[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 64,
    physicsHz: 60,
    logger: { minLevel, providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    handle.engine.hooks.hook("physics:collision", (list) => void contacts.push(...list));
    const world: World = {
      handle,
      physics: handle.engine.inject("physics2d"),
      entries,
      contacts,
      layouts: [],
    };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** An actor whose factory is `setup`. Each call builds a new definition, so no world shares one. */
function actor<API>(setup: () => API) {
  return defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), setup);
}

/** Loads `layout` on the world's engine. The layout is disposed in `afterEach`. */
async function load<Refs extends Record<string, PlaceHandle<unknown>>>(
  world: World,
  layout: LayoutDefinition<Refs>,
): Promise<LayoutHandle<Refs>> {
  const handle = world.handle.engine.run(() => useLayout(layout, { lazy: true }));
  world.layouts.push(handle);
  await handle.load();
  return handle;
}

function position(world: World, id: EntityId): { x: number; y: number; rotation: number } {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return found;
}

/** A dynamic body with a box of half-extents `hw` x `hh` that keeps its angle. */
function dropBox(world: World, x: number, y: number, hw: number, hh: number): EntityId {
  const id = world.handle.engine.createEntity();
  world.physics.addRigidBody(id, "dynamic", x, y, { fixedRotation: true });
  world.physics.addBoxCollider(id, hw, hh);
  return id;
}

describe("physics2d body pose through the real WASM", () => {
  it("a dynamic body of an actor placed at [300, 100] starts at 300, 100 and not at the origin", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = actor(() => useDynamicBody());
    const Marked = actor(() => useDynamicBody());
    await world.handle.engine.use(Crate._plugin);
    await world.handle.engine.use(Marked._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({
        far: placeActor(Crate, { at: [300, 100] }),
        origin: placeActor(Marked, { at: [0, 0] }),
      })),
    );
    await world.handle.advance(1, STEP);
    expect(position(world, placed.refs.far?.entityId ?? 0n).x).toBeCloseTo(300, 3);
    expect(position(world, placed.refs.far?.entityId ?? 0n).y).toBeCloseTo(100, 3);
    // Zero: an actor placed at [0, 0] stays at the origin.
    expect(position(world, placed.refs.origin?.entityId ?? 0n).x).toBeCloseTo(0, 3);
    expect(position(world, placed.refs.origin?.entityId ?? 0n).y).toBeCloseTo(0, 3);
  });

  it("getPosition of a placed body returns the placed pose before the first step", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = actor(() => useDynamicBody());
    await world.handle.engine.use(Crate._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({
        crate: placeActor(Crate, { at: [300, 100] }),
        anchor: placeGroup({ at: [50, 20] }),
      })),
    );
    const crate = position(world, placed.refs.crate?.entityId ?? 0n);
    expect(crate.x).toBeCloseTo(300, 3);
    expect(crate.y).toBeCloseTo(100, 3);
    // An explicit 0, 0 from the service wins over the transform at [50, 20].
    const anchor = placed.refs.anchor?.entityId ?? 0n;
    world.physics.addRigidBody(anchor, "dynamic", 0, 0);
    expect(position(world, anchor).x).toBeCloseTo(0, 3);
    expect(position(world, anchor).y).toBeCloseTo(0, 3);
  });

  it("a fixed body of an actor placed at [400, -300] stops a box dropped on it", async () => {
    const world = await openWorld();
    const Floor = actor(() => useStaticBody());
    await world.handle.engine.use(Floor._plugin);
    await load(
      world,
      defineLayout(() => ({ floor: placeActor(Floor, { at: [400, -300] }) })),
    );
    const probe = dropBox(world, 400, -500, 25, 25);
    await world.handle.advance(180, STEP);
    // The floor is a one-metre box centred at -300: the face toward screen-up is at -325, the probe centre 25 above.
    expect(position(world, probe).y).toBeCloseTo(-350, 0);
    expect(position(world, probe).x).toBeCloseTo(400, 0);
  });

  it("two bodies placed 200 units apart do not touch at spawn", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Left = actor(() => useDynamicBody());
    const Right = actor(() => useDynamicBody());
    await world.handle.engine.use(Left._plugin);
    await world.handle.engine.use(Right._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({
        left: placeActor(Left, { at: [100, 100] }),
        right: placeActor(Right, { at: [300, 100] }),
      })),
    );
    await world.handle.advance(10, STEP);
    const left = position(world, placed.refs.left?.entityId ?? 0n);
    const right = position(world, placed.refs.right?.entityId ?? 0n);
    expect(right.x - left.x).toBeCloseTo(200, 3);
    expect(world.contacts).toHaveLength(0);
  });

  it("a body of a child entity starts at the world position of the child, not its local position", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Child = actor(() => useDynamicBody());
    await world.handle.engine.use(Child._plugin);
    const placed = await load(
      world,
      defineLayout(() => {
        const parent = placeGroup({ at: [100, 0] });
        return { parent, child: placeActor(Child, { at: [0, 50], parent }) };
      }),
    );
    await world.handle.advance(1, STEP);
    const child = position(world, placed.refs.child?.entityId ?? 0n);
    expect(child.x).toBeCloseTo(100, 3);
    expect(child.y).toBeCloseTo(50, 3);
  });

  it("disable then enable keeps a dynamic body where its transform is", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = actor(() => ({ body: useDynamicBody() }));
    await world.handle.engine.use(Crate._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) })),
    );
    const crate = placed.refs.crate;
    if (crate === undefined) throw new Error("expected the crate");
    await world.handle.advance(1, STEP);
    crate.api.body.disable();
    crate.api.body.enable();
    // The transform did not move: the new body starts where the node is.
    expect(position(world, crate.entityId).x).toBeCloseTo(300, 3);
    expect(position(world, crate.entityId).y).toBeCloseTo(100, 3);
    // Moved while disabled: the new body starts at the moved node.
    crate.api.body.disable();
    crate.moveTo([500, 200]);
    crate.api.body.enable();
    expect(position(world, crate.entityId).x).toBeCloseTo(500, 3);
    expect(position(world, crate.entityId).y).toBeCloseTo(200, 3);
    await world.handle.advance(1, STEP);
    expect(position(world, crate.entityId).x).toBeCloseTo(500, 3);
    expect(position(world, crate.entityId).y).toBeCloseTo(200, 3);
  });

  it("useKinematicBody takes the placed pose without initialPosition and the explicit pose with it", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Placed = actor(() => useKinematicBody());
    const Explicit = actor(() =>
      useKinematicBody({ initialPosition: { x: 3, y: 4 }, initialRotation: Math.PI / 2 }),
    );
    await world.handle.engine.use(Placed._plugin);
    await world.handle.engine.use(Explicit._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({
        placed: placeActor(Placed, { at: [50, 20] }),
        explicit: placeActor(Explicit, { at: [50, 20] }),
      })),
    );
    await world.handle.advance(1, STEP);
    const own = position(world, placed.refs.placed?.entityId ?? 0n);
    expect(own.x).toBeCloseTo(50, 3);
    expect(own.y).toBeCloseTo(20, 3);
    // An explicit initialPosition wins over the transform, and the node follows the body.
    const explicitId = placed.refs.explicit?.entityId ?? 0n;
    expect(position(world, explicitId).x).toBeCloseTo(3, 3);
    expect(position(world, explicitId).y).toBeCloseTo(4, 3);
    expect(position(world, explicitId).rotation).toBeCloseTo(Math.PI / 2, 3);
    const wasm = world.handle.bridge.engine();
    expect(wasm.get_entity_world_x(entityIndex(explicitId))).toBeCloseTo(3, 3);
    expect(wasm.get_entity_world_y(entityIndex(explicitId))).toBeCloseTo(4, 3);
  });

  it("useKinematicBody enable() after disable() re-adds the body at the transform pose and not at the origin", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Mover = actor(() => ({ body: useKinematicBody() }));
    await world.handle.engine.use(Mover._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({ mover: placeActor(Mover, { at: [50, 20] }) })),
    );
    const mover = placed.refs.mover;
    if (mover === undefined) throw new Error("expected the mover");
    await world.handle.advance(1, STEP);
    mover.api.body.disable();
    mover.api.body.enable();
    // The node follows the body: a body re-added at the origin would drag the node there.
    expect(position(world, mover.entityId).x).toBeCloseTo(50, 3);
    expect(position(world, mover.entityId).y).toBeCloseTo(20, 3);
    await world.handle.advance(1, STEP);
    expect(position(world, mover.entityId).x).toBeCloseTo(50, 3);
    expect(position(world, mover.entityId).y).toBeCloseTo(20, 3);
  });

  it("useBoxCollider with offsetY 50 on an actor placed at [400, -300] holds a box with its centre at -250", async () => {
    const world = await openWorld();
    const Offset = actor(() => useBoxCollider({ w: 100, h: 20, offsetY: 50 }));
    const Plain = actor(() => useBoxCollider({ w: 100, h: 20 }));
    await world.handle.engine.use(Offset._plugin);
    await world.handle.engine.use(Plain._plugin);
    await load(
      world,
      defineLayout(() => ({
        offset: placeActor(Offset, { at: [400, -300] }),
        plain: placeActor(Plain, { at: [1000, -300] }),
      })),
    );
    const onOffset = dropBox(world, 400, -600, 25, 25);
    const onPlain = dropBox(world, 1000, -600, 25, 25);
    await world.handle.advance(240, STEP);
    // The collider is centred at (400, -250) and 20 high: the face toward screen-up is -260, so the probe centre is -285.
    expect(position(world, onOffset).y).toBeCloseTo(-285, 0);
    // Zero: with no offset the collider is centred on the body at (1000, -300): face -310, probe -335.
    expect(position(world, onPlain).y).toBeCloseTo(-335, 0);
  });

  it("useSphereCollider and useCapsuleCollider offsets are collider offsets from the placed pose", async () => {
    const world = await openWorld();
    const Ball = actor(() => useSphereCollider({ radius: 40, offsetX: 100, offsetY: 50 }));
    const Capsule = actor(() =>
      useCapsuleCollider({ radius: 40, height: 40, offsetX: -100, offsetY: 50 }),
    );
    await world.handle.engine.use(Ball._plugin);
    await world.handle.engine.use(Capsule._plugin);
    await load(
      world,
      defineLayout(() => ({
        ball: placeActor(Ball, { at: [400, -300] }),
        capsule: placeActor(Capsule, { at: [1000, -300] }),
      })),
    );
    const onBall = dropBox(world, 500, -600, 25, 25);
    const onCapsule = dropBox(world, 900, -600, 25, 25);
    await world.handle.advance(240, STEP);
    // Ball centred at (500, -250), radius 40: the face toward screen-up is -290, so the probe centre is -315.
    expect(position(world, onBall).y).toBeCloseTo(-315, 0);
    // Capsule box centred at (900, -250), half height 20: the face toward screen-up is -270, so the probe centre is -295.
    expect(position(world, onCapsule).y).toBeCloseTo(-295, 0);
  });

  it("a prefab body of a prefab placed at [300, 100] starts at 300, 100", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Brick = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
      extensions: {
        physics2d: { bodyType: "dynamic", colliders: [{ shape: "box", hw: 25, hh: 25 }] },
      },
    });
    const placed = await load(
      world,
      defineLayout(() => ({ brick: placePrefab(Brick, { at: [300, 100] }) })),
    );
    await world.handle.advance(1, STEP);
    const brick = position(world, placed.refs.brick?.entityId ?? 0n);
    expect(brick.x).toBeCloseTo(300, 3);
    expect(brick.y).toBeCloseTo(100, 3);
  });

  it("an actor despawned and spawned again in the same slot takes the pose of its new placement", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Crate = actor(() => useDynamicBody());
    await world.handle.engine.use(Crate._plugin);
    const first = await load(
      world,
      defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) })),
    );
    const firstId = first.refs.crate?.entityId ?? 0n;
    await world.handle.advance(1, STEP);
    first.refs.crate?.despawn();
    const second = await load(
      world,
      defineLayout(() => ({ crate: placeActor(Crate, { at: [700, 50] }) })),
    );
    const secondId = second.refs.crate?.entityId ?? 0n;
    // The slot is recycled: the body of the new placement must not inherit the old pose.
    expect(entityIndex(secondId)).toBe(entityIndex(firstId));
    await world.handle.advance(1, STEP);
    expect(position(world, secondId).x).toBeCloseTo(700, 3);
    expect(position(world, secondId).y).toBeCloseTo(50, 3);
  });

  it("two engines with the same actor placed at different poses keep their own body poses", async () => {
    const left = await openWorld(NO_GRAVITY);
    const right = await openWorld(NO_GRAVITY);
    const LeftCrate = actor(() => useDynamicBody());
    const RightCrate = actor(() => useDynamicBody());
    await left.handle.engine.use(LeftCrate._plugin);
    await right.handle.engine.use(RightCrate._plugin);
    const onLeft = await load(
      left,
      defineLayout(() => ({ crate: placeActor(LeftCrate, { at: [300, 100] }) })),
    );
    const onRight = await load(
      right,
      defineLayout(() => ({ crate: placeActor(RightCrate, { at: [-50, 700] }) })),
    );
    await left.handle.advance(1, STEP);
    await right.handle.advance(1, STEP);
    const a = position(left, onLeft.refs.crate?.entityId ?? 0n);
    const b = position(right, onRight.refs.crate?.entityId ?? 0n);
    expect(a.x).toBeCloseTo(300, 3);
    expect(a.y).toBeCloseTo(100, 3);
    expect(b.x).toBeCloseTo(-50, 3);
    expect(b.y).toBeCloseTo(700, 3);
  });

  it("a body created after the plugin is installed again on a fresh engine takes the new pose", async () => {
    const first = await openWorld(NO_GRAVITY);
    const Crate = actor(() => useDynamicBody());
    await first.handle.engine.use(Crate._plugin);
    const onFirst = await load(
      first,
      defineLayout(() => ({ crate: placeActor(Crate, { at: [300, 100] }) })),
    );
    await first.handle.advance(1, STEP);
    expect(position(first, onFirst.refs.crate?.entityId ?? 0n).x).toBeCloseTo(300, 3);
    await onFirst.dispose();
    await first.handle.dispose();
    const second = await openWorld(NO_GRAVITY);
    const Again = actor(() => useDynamicBody());
    await second.handle.engine.use(Again._plugin);
    const onSecond = await load(
      second,
      defineLayout(() => ({ crate: placeActor(Again, { at: [20, 40] }) })),
    );
    await second.handle.advance(1, STEP);
    const crate = position(second, onSecond.refs.crate?.entityId ?? 0n);
    expect(crate.x).toBeCloseTo(20, 3);
    expect(crate.y).toBeCloseTo(40, 3);
  });

  it("useKinematicBody with initialRotation and no initialPosition starts at the placed pose with that angle", async () => {
    const world = await openWorld(NO_GRAVITY);
    const Turned = actor(() => useKinematicBody({ initialRotation: Math.PI / 2 }));
    await world.handle.engine.use(Turned._plugin);
    const placed = await load(
      world,
      defineLayout(() => ({ turned: placeActor(Turned, { at: [50, 20] }) })),
    );
    // The aim is made in the first frame and the angle reads back after the second step. Cause: the
    // physics step hooks `engine:before-update` at plugin setup (physics-core/src/plugin.ts:100-104),
    // before the actor's `onBeforeUpdate` is registered, and hooks run in registration order
    // (core/src/hooks/emit.ts:19). The aim of frame 1 is a next kinematic position
    // (crates/gwen-core/src/physics2d/world.rs:503), taken at the step of frame 2.
    await world.handle.advance(2, STEP);
    const turned = position(world, placed.refs.turned?.entityId ?? 0n);
    expect(turned.x).toBeCloseTo(50, 3);
    expect(turned.y).toBeCloseTo(20, 3);
    expect(turned.rotation).toBeCloseTo(Math.PI / 2, 3);
  });

  it("addRigidBody with debug on and no pose logs a line and creates the body", async () => {
    const world = await openWorld({ debug: true }, "debug");
    const id = world.handle.engine.createEntity();
    world.physics.addRigidBody(id, "dynamic");
    const lines = world.entries.filter(
      (entry) =>
        entry.level === "debug" &&
        entry.message.startsWith(`addRigidBody entity=${entityIndex(id)}`),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.message).toContain("type=dynamic");
    expect(lines[0]?.message).not.toContain("undefined");
    expect(lines[0]?.message).not.toContain("NaN");
    expect(world.physics.getPosition(id)).not.toBeNull();
  });
});
