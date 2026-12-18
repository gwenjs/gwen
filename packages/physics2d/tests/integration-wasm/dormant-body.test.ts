/**
 * A dormant entity puts its 2D body to sleep: a sleeping body moves 0 and collides with nothing,
 * and the wake gives back the trajectory of a run that never slept. Real WASM, 60 Hz.
 *
 * A `keepAlive` scene sleeps its entities through `setEntityDormant`, the seam of
 * `@gwenjs/core/testing`. A physics2d test cannot import `@gwenjs/core/bootstrap` (the
 * `core-dependency` rule of architecture/map.json), so it calls that seam itself.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, useActor, useTransform } from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { createRealEngine, setEntityDormant, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { Physics2DPlugin } from "../../src/plugin/index";
import type { Physics2DAPI } from "../../src/types/index";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
  }
}

const STEP = 1 / 60;
const Marker = defineComponent({
  name: "DormantBodyMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  /** Contacts that started or stopped, as `[entityA, entityB]`, since the world opened. */
  readonly contacts: Array<readonly [EntityId, EntityId]>;
}

const opened: World[] = [];

afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  for (const world of worlds) await world.handle.dispose();
});

/** A real physics2d engine, released in `afterEach`. */
async function openWorld(): Promise<World> {
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 64,
    physicsHz: 60,
  });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64 }));
    const contacts: Array<readonly [EntityId, EntityId]> = [];
    handle.engine.hooks.hook("physics:collision", (events) => {
      for (const event of events) contacts.push([event.entityA, event.entityB]);
    });
    const world: World = { handle, physics: handle.engine.inject("physics2d"), contacts };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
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

/** A falling box of half-extent 0.5 at (0, y). */
function fallingBox(name: string, y: number) {
  return defineActor(name, Prefab, () => {
    useTransform().setPosition(0, y);
    useDynamicBody({});
    useBoxCollider({ w: 1, h: 1 });
  });
}

/** A wide static floor, its top face at `top`. */
function floorActor(name: string, top: number) {
  return defineActor(name, Prefab, () => {
    useTransform().setPosition(0, top + 10);
    useBoxCollider({ w: 1000, h: 20 });
  });
}

/** `y|vy` of the body, `null` for no body. */
function state(world: World, id: EntityId): string | null {
  const position = world.physics.getPosition(id);
  const velocity = world.physics.getLinearVelocity(id);
  if (position === null || velocity === null) return null;
  return `${position.y}|${velocity.y}`;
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

describe("a dormant entity and its 2D body", () => {
  it("a sleeping body moves 0 and wakes on the control trajectory", async () => {
    /** 10 frames, then (when `asleep`) 30 frames asleep, then 20 frames. */
    const run = async (asleep: boolean) => {
      const world = await openWorld();
      const id = await spawn(world, fallingBox(asleep ? "sleeper-box" : "control-box", 0));
      await series(world, id, 10);
      let whileAsleep: Array<string | null> = [];
      if (asleep) {
        sleep(world, id, true);
        whileAsleep = await series(world, id, 30);
        sleep(world, id, false);
      }
      return { whileAsleep, after: await series(world, id, 20) };
    };

    const control = await run(false);
    const slept = await run(true);
    // The sleeper never advanced while asleep, so its 20 frames are those of the control run.
    expect({
      statesWhileAsleep: new Set(slept.whileAsleep).size,
      afterWake: slept.after,
    }).toEqual({ statesWhileAsleep: 1, afterWake: control.after });
  });

  it("a body above a sleeping floor falls through with 0 contacts", async () => {
    const world = await openWorld();
    const floor = await spawn(world, floorActor("sleeper-floor", 300));
    sleep(world, floor, true);

    const faller = world.handle.engine.createEntity();
    world.physics.addRigidBody(faller, "dynamic", 0, 100);
    world.physics.addBoxCollider(faller, 0.5, 0.5);
    await world.handle.advance(240, STEP);

    const y = world.physics.getPosition(faller)?.y ?? Number.NaN;
    expect({
      fellThrough: y > 150,
      contacts: world.contacts.length,
      floorKeepsBody: world.physics.hasBody(floor),
    }).toEqual({ fellThrough: true, contacts: 0, floorKeepsBody: true });
  });
});
