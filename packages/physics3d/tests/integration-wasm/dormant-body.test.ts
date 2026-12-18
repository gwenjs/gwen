/**
 * A dormant entity puts its 3D body to sleep: a sleeping body moves 0 and collides with nothing,
 * and the wake gives back the trajectory of a run that never slept. Real WASM, 60 Hz.
 *
 * A `keepAlive` scene sleeps its entities through `setEntityDormant`, the seam of
 * `@gwenjs/core/testing`. A physics3d test cannot import `@gwenjs/core/bootstrap` (the
 * `core-dependency` rule of architecture/map.json), so it calls that seam itself.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { Physics3DPlugin } from "../../src/plugin/index";
import type { Physics3DAPI } from "../../src/types/api";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const STEP = 1 / 60;
const GRAVITY = { x: 0, y: -20, z: 0 };
const Marker = defineComponent({
  name: "Dormant3dBodyMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
  /** Number of contacts that started or stopped since the world opened. */
  readonly contacts: { count: number };
}

const opened: World[] = [];

afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  for (const world of worlds) await world.handle.dispose();
});

/** A real physics3d engine, released in `afterEach`. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({
    variant: "physics3d",
    maxEntities: 64,
    physicsHz: 60,
  });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: GRAVITY, maxEntities: 64 }));
    const contacts = { count: 0 };
    handle.engine.hooks.hook("physics:collision", (events) => {
      contacts.count += events.length;
    });
    const world: World = { handle, physics: handle.engine.inject("physics3d"), contacts };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** A falling box of half-extent 0.5 at (0, y, 0). */
function fallingBox(name: string, y: number) {
  return defineActor(name, Prefab, () => {
    useDynamicBody({ initialPosition: { x: 0, y, z: 0 } });
    useBoxCollider({ w: 1, h: 1, d: 1 });
  });
}

/** An actor with a marker row and no body: dormancy lives on the row. */
function markerActor(name: string) {
  return defineActor(name, Prefab, () => {});
}

/** An entity spawned by `def`, a prefab with a marker row: dormancy lives on the row. */
async function spawn(world: World, def: ReturnType<typeof fallingBox>): Promise<EntityId> {
  const { engine } = world.handle;
  await engine.use(def._plugin);
  return engine.run(() => useActor(def).spawn());
}

function sleep(world: World, id: EntityId, dormant: boolean): void {
  expect(setEntityDormant(world.handle.engine, id, dormant)).toBe(true);
}

/** `y|vy` of the body, `null` for no body. */
function state(world: World, id: EntityId): string | null {
  const body = world.physics.getBodyState(id);
  if (body === undefined) return null;
  return `${body.position.y}|${body.linearVelocity.y}`;
}

/** One `y|vy` per frame of `frames` steps. */
async function series(world: World, id: EntityId, frames: number): Promise<Array<string | null>> {
  const states: Array<string | null> = [];
  for (let frame = 0; frame < frames; frame++) {
    await world.handle.advance(1, STEP);
    states.push(state(world, id));
  }
  return states;
}

describe("a dormant entity and its 3D body", () => {
  it("a sleeping body moves 0 with 1 distinct state", async () => {
    const world = await openWorld();
    const id = await spawn(world, fallingBox("sleeper-box", 100));
    await series(world, id, 10);

    sleep(world, id, true);
    const whileAsleep = await series(world, id, 30);

    expect(new Set(whileAsleep).size).toBe(1);
  });

  it("the wake gives back the trajectory of a control run", async () => {
    /** 10 frames, then (when `asleep`) 30 frames asleep, then 20 frames. */
    const run = async (asleep: boolean) => {
      const world = await openWorld();
      const id = await spawn(world, fallingBox(asleep ? "wake-sleeper-box" : "control-box", 100));
      await series(world, id, 10);
      if (asleep) {
        sleep(world, id, true);
        await series(world, id, 30);
        sleep(world, id, false);
      }
      return series(world, id, 20);
    };

    const control = await run(false);
    const slept = await run(true);

    // The sleeper never advanced while asleep, so its 20 frames are those of the control run.
    expect(slept).toEqual(control);
  });

  it("a body above a sleeping floor falls through with 0 contacts", async () => {
    const world = await openWorld();
    const floor = await spawn(world, markerActor("sleeper-floor"));
    world.physics.createBody(floor, { kind: "fixed", initialPosition: { x: 0, y: 0, z: 0 } });
    world.physics.addCollider(floor, { shape: { type: "box", halfX: 50, halfY: 0.5, halfZ: 50 } });
    sleep(world, floor, true);

    const faller = world.handle.engine.createEntity();
    world.physics.createBody(faller, { kind: "dynamic", initialPosition: { x: 0, y: 3, z: 0 } });
    world.physics.addCollider(faller, {
      shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
    });
    await world.handle.advance(240, STEP);

    const y = world.physics.getBodyState(faller)?.position.y ?? Number.NaN;
    expect({
      fellThrough: y < -50,
      contacts: world.contacts.count,
      floorKeepsBody: world.physics.hasBody(floor),
    }).toEqual({ fellThrough: true, contacts: 0, floorKeepsBody: true });
  });
});
