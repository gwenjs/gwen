/**
 * The kinematic sync reads chunk columns. A WASM call can grow linear memory and detach those
 * views. These cases run on the real physics2d engine: one grows memory inside the service the
 * sync calls, the other checks the chunk query is released on `unuse`.
 */
import { afterEach, describe, expect, it } from "vitest";

import { type EntityId } from "@gwenjs/schema";

import { defineComponent, Types } from "../../src/index.js";
import { componentRegistryFor } from "../../src/engine/engine-component-registry.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../../physics2d/src/systems";
import type { Physics2DAPI } from "../../../physics2d/src/types";

const STEP = 1 / 60;

const Position2D = defineComponent({
  name: "KinematicSyncGrowthPosition",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
}

const opened: World[] = [];

/** Every world a case opened is released. The first error is thrown after the loop. */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const world of worlds) {
    try {
      await world.handle.dispose();
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

/** A real physics2d engine with no gravity. The sync system is installed by the case. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    const world: World = { handle, physics: handle.engine.inject("physics2d") };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** The handle the next wasm query gets. A live query holds one, so the value moves by one. */
function lowestFree({ engine, bridge }: RealEngineHandle): number {
  const probe = bridge.registerQuery(
    Uint32Array.of(componentRegistryFor(engine).getOrRegister(Position2D)),
  );
  bridge.releaseQuery(probe);
  return probe;
}

function bodyAt(physics: Physics2DAPI, id: EntityId): [number, number] {
  const pose = physics.getPosition(id);
  return [pose?.x ?? Number.NaN, pose?.y ?? Number.NaN];
}

describe("physics2d kinematic sync across a linear memory growth (real wasm)", () => {
  it("three kinematic bodies reach their Position when a body call grows linear memory", async () => {
    const world = await openWorld();
    const { handle, physics } = world;
    const { engine, bridge } = handle;
    engine.provide("physics2d", {
      ...physics,
      setKinematicPosition(id: EntityId, x: number, y: number): void {
        physics.setKinematicPosition(id, x, y);
        const memory = bridge.getLinearMemory();
        if (memory === null) throw new Error("physics2d wasm did not export memory");
        memory.grow(1);
      },
    });
    await engine.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));

    const spots: readonly (readonly [number, number])[] = [
      [10, 20],
      [11, 21],
      [12, 22],
    ];
    const ids = spots.map(([x, y]) => {
      const id = engine.createEntity();
      physics.addRigidBody(id, "kinematic", 0, 0);
      engine.addComponent(id, Position2D, { x, y });
      return id;
    });
    await engine.startExternal();
    await engine.advance(STEP);
    await engine.advance(STEP);

    expect(ids.map((id) => bodyAt(physics, id))).toEqual([
      [10, 20],
      [11, 21],
      [12, 22],
    ]);
  });
});

describe("physics2d kinematic sync query release (real wasm)", () => {
  it("unuse releases the query and a second use moves a kinematic body to its Position", async () => {
    const world = await openWorld();
    const { handle, physics } = world;
    const { engine } = handle;
    const base = lowestFree(handle);

    await engine.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));
    expect(lowestFree(handle)).toBe(base + 1);

    await engine.unuse("PhysicsKinematicSyncSystem");
    expect(lowestFree(handle)).toBe(base);

    await engine.use(createPhysicsKinematicSyncSystem({ positionComponent: Position2D }));
    const id = engine.createEntity();
    physics.addRigidBody(id, "kinematic", 0, 0);
    engine.addComponent(id, Position2D, { x: 5, y: 6 });
    await handle.advance(2, STEP);

    expect(bodyAt(physics, id)).toEqual([5, 6]);
  });
});
