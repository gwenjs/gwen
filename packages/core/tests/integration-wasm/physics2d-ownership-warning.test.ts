/**
 * A transform written under a 2D body is reported once per body in a dev build, with the kind of
 * the body and the call that moves it. Every case runs on the real `gwen-core` WASM through
 * `createRealEngine`, at 60 Hz, with real actors placed by a real layout. A production build logs
 * nothing: its size is pinned by the bundle gate, not by a test here.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { GwenLogEntry } from "@gwenjs/schema";

import { defineActor, definePrefab, useTransform } from "../../src/actor/index.js";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor } from "../../src/actor/runtime/place.js";
import type { LayoutDefinition, LayoutHandle, PlaceHandle } from "../../src/actor/runtime/types.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { useDynamicBody } from "../../../physics2d/src/composables/use-dynamic-body";
import { useKinematicBody } from "../../../physics2d/src/composables/use-kinematic-body";
import { useStaticBody } from "../../../physics2d/src/composables/use-static-body";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI, Physics2DConfig } from "../../../physics2d/src/types";

const STEP = 1 / 60;
const NO_GRAVITY: Physics2DConfig = { gravity: { x: 0, y: 0 } };
const CODE = "PHYSICS2D:TRANSFORM_OWNED_BY_BODY";

const Marker = defineComponent({
  name: "PhysicsOwnershipWarningMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics2DAPI;
  readonly entries: readonly GwenLogEntry[];
  readonly layouts: Array<{ dispose(): Promise<void> }>;
}

const opened: World[] = [];

/**
 * Layouts first, then the engine, for every world a case opened. An error does not stop the
 * loop: every world is released, and the first error is thrown after.
 */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  const errors: unknown[] = [];
  for (const world of worlds) {
    try {
      try {
        for (const layout of world.layouts) await layout.dispose();
      } finally {
        await world.handle.dispose();
      }
    } catch (err: unknown) {
      errors.push(err);
    }
  }
  if (errors.length > 0) throw errors[0];
});

/** A real physics2d engine whose logger entries are captured. Released in `afterEach`. */
async function openWorld(config: Physics2DConfig = {}): Promise<World> {
  const entries: GwenLogEntry[] = [];
  const handle = await createRealEngine({
    variant: "physics2d",
    maxEntities: 64,
    physicsHz: 60,
    logger: { providers: [{ handle: (entry) => void entries.push(entry) }] },
  });
  let installed = false;
  try {
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, ...config }));
    const world: World = {
      handle,
      physics: handle.engine.inject("physics2d"),
      entries,
      layouts: [],
    };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** Actor factories: a transform and a body of one kind. */
const dynamicActor = () => ({ transform: useTransform(), body: useDynamicBody() });
const kinematicActor = () => ({ transform: useTransform(), body: useKinematicBody() });
const fixedActor = () => ({ transform: useTransform(), body: useStaticBody() });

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

function placed<API>(ref: PlaceHandle<API> | undefined): PlaceHandle<API> {
  if (ref === undefined) throw new Error("expected a placed actor");
  return ref;
}

/** One actor built by `setup`, placed at `at`. Its body starts at the next step. */
async function spawn<API>(world: World, setup: () => API, at: [number, number]) {
  const def = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), setup);
  await world.handle.engine.use(def._plugin);
  const layout = await load(
    world,
    defineLayout(() => ({ one: placeActor(def, { at }) })),
  );
  return placed(layout.refs.one);
}

function position(world: World, id: EntityId): { x: number; y: number } {
  const found = world.physics.getPosition(id);
  if (found === null) throw new Error("expected a physics body");
  return { x: found.x, y: found.y };
}

/** The world position of the transform node of `id`, read from the WASM. */
function node(world: World, id: EntityId): { x: number; y: number } {
  const wasm = world.handle.bridge.engine();
  return {
    x: wasm.get_entity_world_x(entityIndex(id)),
    y: wasm.get_entity_world_y(entityIndex(id)),
  };
}

/** The warn lines of the ownership warning, in order. */
function lines(world: World): string[] {
  return world.entries
    .filter((entry) => entry.level === "warn" && entry.message.startsWith(`[${CODE}]`))
    .map((entry) => entry.message);
}

/** The text a line holds when it names the entity `id`. */
function named(id: EntityId): string {
  return `The transform of entity ${entityIndex(id)} was written`;
}

describe("physics2d transform ownership warning through the real WASM", () => {
  it.runIf(__GWEN_DEV__)(
    "a transform write under a dynamic body logs PHYSICS2D:TRANSFORM_OWNED_BY_BODY once, names the entity, the kind and teleport, and the body pose wins",
    async () => {
      const world = await openWorld();
      const crate = await spawn(world, dynamicActor, [300, 100]);
      const bystander = await spawn(world, dynamicActor, [500, 100]);
      const mover = await spawn(world, kinematicActor, [50, 20]);
      mover.api.body.setVelocity(60, 0);
      // Zero: bodies that fall and move on their own, with nobody writing a node, report nothing.
      await world.handle.advance(3, STEP);
      expect(lines(world)).toEqual([]);
      await world.handle.advance(120, STEP);
      expect(lines(world)).toEqual([]);
      for (let frame = 0; frame < 5; frame += 1) {
        crate.api.transform.setPosition(900, 900);
        await world.handle.advance(1, STEP);
      }
      // Five writes over five frames, one line, and only for the written entity.
      const reported = lines(world);
      expect(reported).toHaveLength(1);
      const [line] = reported;
      expect(line).toContain(named(crate.entityId));
      expect(line).toContain("dynamic body");
      expect(line).toContain("teleport(x, y)");
      expect(line).toContain("suspectWarnings: false");
      expect(line).not.toContain(named(bystander.entityId));
      expect(line).not.toContain(named(mover.entityId));
      // The body pose wins: the write is overwritten at the step.
      expect(node(world, crate.entityId).x).toBeCloseTo(position(world, crate.entityId).x, 3);
      expect(node(world, crate.entityId).y).toBeCloseTo(position(world, crate.entityId).y, 3);
      expect(node(world, crate.entityId).x).toBeCloseTo(300, 3);
    },
  );

  it
    .runIf(__GWEN_DEV__)
    .each(["setPosition", "translate", "teleport", "rotateTo", "rotate"] as const)(
    "a transform %s under a dynamic body logs the warning once",
    async (call) => {
      const world = await openWorld(NO_GRAVITY);
      const crate = await spawn(world, dynamicActor, [300, 100]);
      await world.handle.advance(2, STEP);
      if (call === "translate") crate.api.transform.translate(40, 40);
      else if (call === "rotateTo" || call === "rotate") crate.api.transform[call](1);
      else crate.api.transform[call](340, 140);
      await world.handle.advance(2, STEP);
      expect(lines(world)).toHaveLength(1);
      expect(node(world, crate.entityId).x).toBeCloseTo(300, 3);
      expect(node(world, crate.entityId).y).toBeCloseTo(100, 3);
      // A rotation write is overwritten like a position write: the body is not rotating.
      const rotation = world.handle.bridge
        .engine()
        .get_entity_local_rotation(entityIndex(crate.entityId));
      expect(rotation).toBeCloseTo(0, 3);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a transform write under a kinematic body logs the warning, names moveTo and the body pose wins",
    async () => {
      const world = await openWorld(NO_GRAVITY);
      const mover = await spawn(world, kinematicActor, [50, 20]);
      await world.handle.advance(3, STEP);
      mover.api.transform.setPosition(900, 900);
      await world.handle.advance(2, STEP);
      const reported = lines(world);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toContain("kinematic body");
      expect(reported[0]).toContain("moveTo(x, y)");
      expect(reported[0]).toContain("teleport(x, y)");
      expect(node(world, mover.entityId).x).toBeCloseTo(50, 3);
      expect(node(world, mover.entityId).y).toBeCloseTo(20, 3);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a transform write under a fixed body logs the warning, says the body does not follow, and the write stays",
    async () => {
      const world = await openWorld(NO_GRAVITY);
      const floor = await spawn(world, fixedActor, [400, 300]);
      await world.handle.advance(3, STEP);
      floor.api.transform.setPosition(900, 900);
      await world.handle.advance(2, STEP);
      const reported = lines(world);
      expect(reported).toHaveLength(1);
      expect(reported[0]).toContain("fixed body");
      expect(reported[0]).toContain("does not follow");
      expect(reported[0]).toContain("teleport(x, y)");
      expect(reported[0]).not.toContain("moveTo");
      // A fixed body is not overwritten: the node keeps the write, the body stays where it is.
      expect(node(world, floor.entityId).x).toBeCloseTo(900, 3);
      expect(position(world, floor.entityId).x).toBeCloseTo(400, 3);
      expect(position(world, floor.entityId).y).toBeCloseTo(300, 3);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a transform write before the first step is the start pose and logs nothing, a write after it logs",
    async () => {
      const world = await openWorld(NO_GRAVITY);
      const crate = await spawn(world, dynamicActor, [300, 100]);
      crate.api.transform.setPosition(10, 10);
      await world.handle.advance(2, STEP);
      // The write before the first step is the start pose of the body.
      expect(position(world, crate.entityId).x).toBeCloseTo(10, 3);
      expect(lines(world)).toEqual([]);
      crate.api.transform.setPosition(900, 900);
      await world.handle.advance(2, STEP);
      expect(lines(world)).toHaveLength(1);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "suspectWarnings false silences the warning and the write is still overwritten",
    async () => {
      const loud = await openWorld(NO_GRAVITY);
      const quiet = await openWorld({ ...NO_GRAVITY, suspectWarnings: false });
      const loudCrate = await spawn(loud, dynamicActor, [300, 100]);
      const quietCrate = await spawn(quiet, dynamicActor, [300, 100]);
      await loud.handle.advance(2, STEP);
      await quiet.handle.advance(2, STEP);
      loudCrate.api.transform.setPosition(900, 900);
      quietCrate.api.transform.setPosition(900, 900);
      await loud.handle.advance(2, STEP);
      await quiet.handle.advance(2, STEP);
      expect(lines(loud)).toHaveLength(1);
      expect(lines(quiet)).toEqual([]);
      expect(node(quiet, quietCrate.entityId).x).toBeCloseTo(300, 3);
    },
  );

  it.runIf(__GWEN_DEV__)(
    "a body that replaces another in the same slot is named by its own kind and warns again",
    async () => {
      const world = await openWorld(NO_GRAVITY);
      const crate = await spawn(world, dynamicActor, [300, 100]);
      await world.handle.advance(2, STEP);
      crate.api.transform.setPosition(900, 900);
      await world.handle.advance(2, STEP);
      expect(lines(world)).toHaveLength(1);
      expect(lines(world)[0]).toContain("dynamic body");
      // The same entity, the same slot, another kind: a new body, so a new report.
      world.physics.removeBody(crate.entityId);
      world.physics.addRigidBody(crate.entityId, "kinematic");
      await world.handle.advance(2, STEP);
      crate.api.transform.setPosition(800, 800);
      await world.handle.advance(2, STEP);
      const reported = lines(world);
      expect(reported).toHaveLength(2);
      expect(reported[1]).toContain("kinematic body");
      expect(reported[1]).not.toContain("dynamic body");
    },
  );

  it.runIf(__GWEN_DEV__)("two engines report their own transform writes", async () => {
    const first = await openWorld(NO_GRAVITY);
    const second = await openWorld(NO_GRAVITY);
    const a = await spawn(first, dynamicActor, [300, 100]);
    const b = await spawn(second, kinematicActor, [300, 100]);
    await first.handle.advance(2, STEP);
    await second.handle.advance(2, STEP);
    a.api.transform.setPosition(900, 900);
    await first.handle.advance(2, STEP);
    await second.handle.advance(2, STEP);
    expect(lines(first)).toHaveLength(1);
    expect(lines(second)).toEqual([]);
    b.api.transform.setPosition(900, 900);
    await first.handle.advance(2, STEP);
    await second.handle.advance(2, STEP);
    expect(lines(second)).toHaveLength(1);
    expect(lines(second)[0]).toContain("kinematic body");
    expect(lines(first)).toHaveLength(1);
  });
});
