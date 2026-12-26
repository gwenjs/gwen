/**
 * `groups` and `ignore` of the six 3D queries, on a real physics3d engine, dev and production.
 * "The six calls" are `castRay`, `castShape`, `overlapShape`, `useRaycast`, `useShapeCast` and
 * `useOverlap`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { defineCollisions, type LayerSelector, type PhysicsGroup } from "@gwenjs/physics-core";
import { entityIndex, GwenError, type EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor, useEntityId } from "#gwen/actor";
import { defineComponent, Types } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useOverlap } from "../../src/composables/use-overlap";
import { useRaycast } from "../../src/composables/use-raycast";
import { useShapeCast } from "../../src/composables/use-shape-cast";
import { useStaticBody } from "../../src/composables/use-static-body";
import type { Physics3DAPI } from "../../src/types/api";
import type { OverlapOpts, RaycastOpts, ShapeCastOpts } from "../../src/types/joints";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics3d: Physics3DAPI;
  }
}

const DT = 1 / 60;
const ORIGIN = { x: 0, y: 0, z: 0 };
const WEST = { x: -5, y: 0, z: 0 };
const EAST = { x: 1, y: 0, z: 0 };
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
/** The shape of the sweeps. */
const PROBE = { type: "sphere", radius: 0.25 } as const;
/** The shape of the overlaps: it covers both bodies of `pair`. */
const WIDE = { type: "sphere", radius: 4 } as const;
const HALF = { halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const LAYERS = { ground: 0, enemy: 1 };
const GROUND = 0b01;
const ENEMY = 0b10;
/** The table order gives `ground` the bit of `GROUND` and `enemy` the bit of `ENEMY`. */
const Groups = defineCollisions({ ground: [], enemy: [] });
const CAP = 16;

interface World {
  readonly handle: RealEngineHandle;
  readonly physics: Physics3DAPI;
  readonly errors: string[];
}

interface Filter {
  groups?: LayerSelector | undefined;
  ignore?: EntityId | undefined;
  layer?: number;
  mask?: number;
}

const opened: RealEngineHandle[] = [];

afterEach(async () => {
  const handles = opened.splice(0, opened.length);
  const failures: unknown[] = [];
  for (const handle of handles) {
    try {
      await handle.dispose();
    } catch (err: unknown) {
      failures.push(err);
    }
  }
  if (failures.length > 0) throw failures[0];
});

async function openWorld(): Promise<World> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
  let installed = false;
  try {
    await handle.engine.use(Physics3DPlugin({ gravity: ORIGIN, maxEntities: 64, layers: LAYERS }));
    // The first `advance` starts the engine: do it now, so each later `advance(1)` is one step.
    await handle.advance(1, DT);
    const errors: string[] = [];
    handle.engine.errors.on((event) => {
      if (event.level === "error" || event.level === "fatal") errors.push(event.code);
    });
    opened.push(handle);
    installed = true;
    return { handle, physics: handle.engine.inject("physics3d"), errors };
  } finally {
    if (!installed) await handle.dispose();
  }
}

/** A static box of half-extent 0.5 centred on `(x, 0, 0)`, seen by the queries on return. */
async function box(
  world: World,
  x: number,
  filter: { layer?: LayerSelector; mask?: LayerSelector; group?: PhysicsGroup } = {},
): Promise<EntityId> {
  const id = world.handle.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed", initialPosition: { x, y: 0, z: 0 } });
  world.physics.addCollider(id, { shape: { type: "box", ...HALF }, ...filter });
  await world.handle.advance(1, DT);
  return id;
}

/** A near body on `enemy` and a far one on `ground`, both on the path of the casts. */
async function pair(world: World): Promise<{ near: EntityId; far: EntityId }> {
  const near = await box(world, 0, { group: Groups.enemy });
  const far = await box(world, 2, { group: Groups.ground });
  return { near, far };
}

function sorted(ids: readonly EntityId[]): EntityId[] {
  return [...ids].sort((a, b) => (a < b ? -1 : 1));
}

function hitOf(hit: { entity: EntityId } | null): EntityId[] {
  return hit === null ? [] : [hit.entity];
}

/** What the three one-shot calls see. */
function direct(world: World, filter: Filter): EntityId[][] {
  const { physics } = world;
  return [
    hitOf(physics.castRay(WEST, EAST, 20, filter)),
    hitOf(physics.castShape(WEST, IDENTITY, EAST, PROBE, 20, filter)),
    sorted(physics.overlapShape(ORIGIN, IDENTITY, WIDE, filter)),
  ];
}

function options(filter: Filter) {
  const ray: RaycastOpts = { origin: () => WEST, direction: EAST, ...filter };
  const cast: ShapeCastOpts = { shape: PROBE, origin: () => WEST, direction: EAST, ...filter };
  const overlap: OverlapOpts = { shape: WIDE, origin: () => ORIGIN, ...filter };
  return { ray, cast, overlap };
}

/** The three composables, registered in the current context. */
function register(opts: ReturnType<typeof options>) {
  return {
    ray: useRaycast(opts.ray),
    cast: useShapeCast(opts.cast),
    overlap: useOverlap(opts.overlap),
  };
}

type Slots = ReturnType<typeof register>;

/** What the three composables hold. */
function held({ ray, cast, overlap }: Slots): EntityId[][] {
  return [ray.hit ? [ray.entity] : [], cast.hit ? [cast.entity] : [], sorted(overlap.entities)];
}

/** What the six calls see with `filter`, in the order of the header. */
async function six(world: World, filter: Filter = {}): Promise<EntityId[][]> {
  const slots = world.handle.engine.run(() => register(options(filter)));
  await world.handle.advance(1, DT);
  const seen = [...direct(world, filter), ...held(slots)];
  slots.ray.dispose();
  slots.cast.dispose();
  slots.overlap.dispose();
  return seen;
}

/** The answer of `six`: the casts hit `hit`, the overlaps list `listed`. */
function sees(hit: EntityId[], listed: EntityId[] = hit): EntityId[][] {
  const list = sorted(listed);
  return [hit, hit, list, hit, hit, list];
}

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (err: unknown) {
    if (err instanceof GwenError) return err.code;
    throw err;
  }
  return "no throw";
}

const Marker = defineComponent({ name: "Physics3dQueryFilterMarker", schema: { v: Types.u32 } });
const Prefab = definePrefab([{ def: Marker, defaults: { v: 1 } }]);
const Seeker = defineActor(Prefab, () => {
  const id = useEntityId();
  useStaticBody();
  useBoxCollider({ w: 1, h: 1, d: 1 });
  return { id, slots: register(options({ ignore: id })) };
});

describe("physics3d query filters on the real engine", () => {
  it("an actor that ignores itself gets the body behind it", async () => {
    const world = await openWorld();
    await world.handle.engine.use(Seeker._plugin);
    const actors = world.handle.engine.run(() => useActor(Seeker));
    const id = actors.spawn();
    const self = actors.getAll().find((item) => item.id === id);
    if (self === undefined) throw new Error("expected an actor instance");
    // The first entity of an engine: its id is falsy and equals the "no entity" id.
    expect(id).toBe(0n);
    const behind = await box(world, 2);
    expect(await six(world)).toEqual(sees([id], [id, behind]));
    const own = [...direct(world, { ignore: id }), ...held(self.slots)];
    expect(own).toEqual(sees([behind]));
  });

  it("groups by mask name and list filters the six calls", async () => {
    const world = await openWorld();
    const { near, far } = await pair(world);
    const cases: [LayerSelector | undefined, EntityId[][]][] = [
      [GROUND, sees([far])],
      ["ground", sees([far])],
      [["ground"], sees([far])],
      ["enemy", sees([near])],
      [["ground", "enemy"], sees([near], [near, far])],
      [["ground", ENEMY], sees([near], [near, far])],
      [[], sees([near], [near, far])],
      [undefined, sees([near], [near, far])],
      [0, sees([])],
    ];
    const seen: EntityId[][][] = [];
    for (const [groups] of cases) seen.push(await six(world, { groups }));
    expect(seen).toEqual(cases.map(([, expected]) => expected));
  });

  it("an unknown groups name throws at the six calls", async () => {
    const world = await openWorld();
    await pair(world);
    const { engine } = world.handle;
    const { physics } = world;
    const thrown = [["nope"], ["ground", "nope"]].map((names) => {
      const filter = { groups: names };
      const opts = options(filter);
      return [
        codeOf(() => physics.castRay(WEST, EAST, 20, filter)),
        codeOf(() => physics.castShape(WEST, IDENTITY, EAST, PROBE, 20, filter)),
        codeOf(() => physics.overlapShape(ORIGIN, IDENTITY, WIDE, filter)),
        codeOf(() => engine.run(() => useRaycast(opts.ray))),
        codeOf(() => engine.run(() => useShapeCast(opts.cast))),
        codeOf(() => engine.run(() => useOverlap(opts.overlap))),
      ];
    });
    const unknown = Array.from({ length: 6 }, () => "PHYSICS3D:UNKNOWN_LAYER");
    expect(thrown).toEqual([unknown, unknown]);
    // A refused registration leaves no slot behind.
    await world.handle.advance(1, DT);
    expect(world.errors).toEqual([]);
  });

  it("a composable keeps the groups of its call", async () => {
    const world = await openWorld();
    const { near, far } = await pair(world);
    const named = options({ groups: "ground" });
    const open = options({});
    const slots = world.handle.engine.run(() => ({
      named: register(named),
      open: register(open),
    }));
    // Neither a new name, nor an unknown one, nor a name added after the call is read.
    named.ray.groups = "enemy";
    named.cast.groups = "nope";
    named.overlap.groups = "enemy";
    open.ray.groups = "ground";
    open.cast.groups = "nope";
    open.overlap.groups = "ground";
    await world.handle.advance(2, DT);
    expect(held(slots.named)).toEqual([[far], [far], [far]]);
    expect(held(slots.open)).toEqual([[near], [near], sorted([near, far])]);
    expect(world.errors).toEqual([]);
  });

  it("ignore of a dead or bodiless entity skips nothing", async () => {
    const world = await openWorld();
    const { engine } = world.handle;
    const { near, far } = await pair(world);
    expect(await six(world, { ignore: near })).toEqual(sees([far]));
    const bodiless = engine.createEntity();
    expect(await six(world, { ignore: bodiless })).toEqual(sees([near], [near, far]));
    expect(engine.destroyEntity(near)).toBe(true);
    await world.handle.advance(1, DT);
    const reused = await box(world, 0, { group: Groups.enemy });
    expect([entityIndex(reused), reused === near]).toEqual([entityIndex(near), false]);
    expect(await six(world, { ignore: near })).toEqual(sees([reused], [reused, far]));
    expect(await six(world, { ignore: reused })).toEqual(sees([far]));
  });

  it("ignore is read at each step", async () => {
    const world = await openWorld();
    const { near, far } = await pair(world);
    const state: { ignore: EntityId | undefined } = { ignore: near };
    const opts = options({});
    for (const one of [opts.ray, opts.cast, opts.overlap]) {
      Object.defineProperty(one, "ignore", { get: () => state.ignore });
    }
    const slots = world.handle.engine.run(() => register(opts));
    const seen: EntityId[][][] = [];
    for (const ignore of [near, undefined, far]) {
      state.ignore = ignore;
      await world.handle.advance(1, DT);
      seen.push(held(slots));
    }
    expect(seen).toEqual([
      [[far], [far], [far]],
      [[near], [near], sorted([near, far])],
      [[near], [near], [near]],
    ]);
  });

  it("an overlap of 17 with one ignored gives 16", async () => {
    const world = await openWorld();
    const all: EntityId[] = [];
    for (let i = 0; i <= CAP; i += 1) all.push(await box(world, i * 0.01));
    const listed = world.physics.overlapShape(ORIGIN, IDENTITY, WIDE);
    expect(listed).toHaveLength(CAP);
    const [skipped] = listed;
    if (skipped === undefined) throw new Error("expected a listed body");
    const others = sorted(all.filter((id) => id !== skipped));
    const slot = world.handle.engine.run(() =>
      useOverlap({ shape: WIDE, origin: () => ORIGIN, ignore: skipped }),
    );
    await world.handle.advance(1, DT);
    const answered = world.physics.overlapShape(ORIGIN, IDENTITY, WIDE, { ignore: skipped });
    expect([sorted(answered), sorted(slot.entities)]).toEqual([others, others]);
    expect(slot.count).toBe(CAP);
  });

  it("layer and mask still filter and groups wins over mask", async () => {
    const world = await openWorld();
    // `near` answers only a query whose `layer` holds `ground`.
    const near = await box(world, 0, { layer: "enemy", mask: "ground" });
    const far = await box(world, 2, { layer: "ground" });

    // Without `groups`, a composable reads `mask` and `layer` at each step.
    const opts = options({});
    const slots = world.handle.engine.run(() => register(opts));
    const steps: Filter[] = [{}, { mask: GROUND }, { layer: ENEMY }, { mask: ENEMY }];
    const seen: EntityId[][][] = [];
    for (const step of steps) {
      for (const one of [opts.ray, opts.cast, opts.overlap]) {
        one.mask = step.mask ?? 0xffffffff;
        one.layer = step.layer ?? 0xffffffff;
      }
      await world.handle.advance(1, DT);
      seen.push([...direct(world, step), ...held(slots)]);
    }
    const open = sees([near], [near, far]);
    expect(seen).toEqual([open, sees([far]), sees([far]), sees([near])]);

    // With `groups`, `mask` is not read; `layer` still applies.
    expect(await six(world, { groups: "ground", mask: ENEMY })).toEqual(sees([far]));
    expect(await six(world, { groups: "enemy", mask: GROUND })).toEqual(sees([near]));
    expect(await six(world, { groups: "enemy", layer: ENEMY })).toEqual(sees([]));
  });
});
