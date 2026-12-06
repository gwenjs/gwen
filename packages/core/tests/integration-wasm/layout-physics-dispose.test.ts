/**
 * `layout.dispose()` frees the physics bodies of the entities it placed, as a normal destroy does,
 * so a second `load()` into the same slots succeeds. The same destroy drops those ids from
 * `createLiveQuery([])` before the first `entity:destroy` hook runs. Every case runs on the real `gwen-core` WASM
 * through `createRealEngine`, with real layouts, prefabs with physics extensions, and actors.
 */
import { afterEach, describe, expect, it } from "vitest";

import { defineActor, definePrefab, usePrefab } from "../../src/actor/index.js";
import { defineLayout } from "../../src/actor/runtime/define-layout.js";
import { placeActor, placeGroup, placePrefab } from "../../src/actor/runtime/place.js";
import type { LayoutDefinition, LayoutHandle, PlaceHandle } from "../../src/actor/runtime/types.js";
import { useLayout } from "../../src/actor/runtime/use-layout.js";
import { entityIndex } from "../../src/engine/engine-api.js";
import { setEntityDormant } from "../../src/engine/engine-internals.js";
import { entityGeneration } from "../../src/types/entity.js";
import { defineComponent, Types, type EntityId } from "../../src/index.js";
import { useQuery } from "../../src/system/index.js";
import { createRealEngine, type RealEngineHandle } from "./harness.js";
import "../../../physics2d/src/augment";
import { useDynamicBody } from "../../../physics2d/src/composables/use-dynamic-body";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import type { Physics2DAPI } from "../../../physics2d/src/types";
import "../../../physics3d/src/augment";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import type { Physics3DAPI } from "../../../physics3d/src/types";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
    physics3d: Physics3DAPI;
  }
}

const Marker = defineComponent({
  name: "LayoutPhysicsDisposeMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

/** A prefab (no actor) whose entity gets a dynamic 2D body from the physics2d extension. */
const Ball2D = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
  extensions: { physics2d: { bodyType: "dynamic", colliders: [{ shape: "ball", radius: 8 }] } },
});

/** The 3D twin of {@link Ball2D}. */
const Box3D = definePrefab([{ def: Marker, defaults: { v: 0 } }], {
  extensions: {
    physics3d: {
      body: {
        kind: "dynamic",
        colliders: [{ shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 }, colliderId: 0 }],
      },
    },
  },
});

interface World<Api> {
  readonly handle: RealEngineHandle;
  readonly physics: Api;
  /** `code message` of every error the engine published. */
  readonly errors: string[];
  readonly layouts: Array<{ dispose(): Promise<void> }>;
}

const opened: Array<World<unknown>> = [];

/** Layouts first, then the engine, for every world a case opened. The first error is rethrown. */
afterEach(async () => {
  const worlds = opened.splice(0, opened.length);
  const failures: unknown[] = [];
  for (const world of worlds) {
    try {
      for (const layout of world.layouts) await layout.dispose();
    } catch (error: unknown) {
      failures.push(error);
    }
    try {
      await world.handle.dispose();
    } catch (error: unknown) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
});

async function openWorld2D(): Promise<World<Physics2DAPI>> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    const errors: string[] = [];
    handle.engine.errors.on((event) => void errors.push(`${event.code} ${event.message}`));
    await handle.engine.use(Physics2DPlugin({ maxEntities: 64, gravity: { x: 0, y: 0 } }));
    const world: World<Physics2DAPI> = {
      handle,
      physics: handle.engine.inject("physics2d"),
      errors,
      layouts: [],
    };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

async function openWorld3D(): Promise<World<Physics3DAPI>> {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64, physicsHz: 60 });
  let installed = false;
  try {
    const errors: string[] = [];
    handle.engine.errors.on((event) => void errors.push(`${event.code} ${event.message}`));
    await handle.engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
    const world: World<Physics3DAPI> = {
      handle,
      physics: handle.engine.inject("physics3d"),
      errors,
      layouts: [],
    };
    opened.push(world);
    installed = true;
    return world;
  } finally {
    if (!installed) await handle.dispose();
  }
}

function useIn<Refs extends Record<string, PlaceHandle<unknown>>>(
  world: World<unknown>,
  layout: LayoutDefinition<Refs>,
): LayoutHandle<Refs> {
  const handle = world.handle.engine.run(() => useLayout(layout, { lazy: true }));
  world.layouts.push(handle);
  return handle;
}

/** How many of `freed` appear in `ids`. */
function overlap(ids: readonly EntityId[], freed: readonly EntityId[]): number {
  let count = 0;
  for (const id of ids) {
    if (freed.includes(id)) count += 1;
  }
  return count;
}

function liveIds(query: Iterable<{ id: EntityId }>): EntityId[] {
  const ids: EntityId[] = [];
  for (const row of query) ids.push(row.id);
  return ids;
}

/** Ascending order of two entity ids. */
function byId(a: EntityId, b: EntityId): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function idOf(handle: PlaceHandle<unknown> | undefined): EntityId {
  if (handle === undefined) throw new Error("expected a placed entity");
  return handle.entityId;
}

/** The two prefab entities of a 2D level, at [300, 100] and [50, 20]. */
const level2D = defineLayout(() => ({
  far: placePrefab(Ball2D, { at: [300, 100] }),
  near: placePrefab(Ball2D, { at: [50, 20] }),
}));

const level3D = defineLayout(() => ({
  far: placePrefab(Box3D, { at: [3, 1] }),
  near: placePrefab(Box3D, { at: [5, 2] }),
}));

/** Two marker entities and no physics, so a row-count check does not need a physics world. */
const Marked = definePrefab([{ def: Marker, defaults: { v: 1 } }]);

const marks = defineLayout(() => ({
  far: placePrefab(Marked, { at: [1, 1] }),
  near: placePrefab(Marked, { at: [2, 2] }),
}));

describe("layout.dispose and the physics2d bodies of the entities it placed", () => {
  it("dispose frees the body of every placed prefab entity", async () => {
    const world = await openWorld2D();
    const layout = useIn(world, level2D);
    await layout.load();
    const ids = [idOf(layout.refs.far), idOf(layout.refs.near)];
    expect(ids.map((id) => world.physics.hasBody(id))).toEqual([true, true]);
    await layout.dispose();
    expect(ids.map((id) => world.physics.hasBody(id))).toEqual([false, false]);
  });

  it("a load after dispose reuses the slots, raises no error and places the bodies at their pose", async () => {
    const world = await openWorld2D();
    const layout = useIn(world, level2D);
    await layout.load();
    await layout.dispose();
    await layout.load();
    const far = world.physics.getPosition(idOf(layout.refs.far));
    const near = world.physics.getPosition(idOf(layout.refs.near));
    expect(world.errors).toEqual([]);
    expect([far?.x, far?.y, near?.x, near?.y]).toEqual([300, 100, 50, 20]);
  });

  it("two dispose and load cycles in a row keep placing the bodies at their pose", async () => {
    const world = await openWorld2D();
    const layout = useIn(world, level2D);
    for (let cycle = 0; cycle < 2; cycle += 1) {
      await layout.load();
      await layout.dispose();
    }
    await layout.load();
    const far = world.physics.getPosition(idOf(layout.refs.far));
    expect(world.errors).toEqual([]);
    expect([far?.x, far?.y]).toEqual([300, 100]);
  });

  it("disposing a layout on one engine leaves the bodies of the other engine alone", async () => {
    const first = await openWorld2D();
    const second = await openWorld2D();
    const onFirst = useIn(first, level2D);
    const onSecond = useIn(second, level2D);
    await onFirst.load();
    await onSecond.load();
    const firstIds = [idOf(onFirst.refs.far), idOf(onFirst.refs.near)];
    const secondIds = [idOf(onSecond.refs.far), idOf(onSecond.refs.near)];
    await onFirst.dispose();
    expect([
      firstIds.map((id) => first.physics.hasBody(id)),
      secondIds.map((id) => second.physics.hasBody(id)),
    ]).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it("an entity destroyed before dispose reaches entity:destroy once, with the other placed entities", async () => {
    const world = await openWorld2D();
    const destroyed: EntityId[] = [];
    world.handle.engine.hooks.hook("entity:destroy", (id) => void destroyed.push(id));
    const layout = useIn(world, level2D);
    await layout.load();
    const far = idOf(layout.refs.far);
    const near = idOf(layout.refs.near);
    world.handle.engine.destroyEntity(far);
    await layout.dispose();
    expect(destroyed).toEqual([far, near]);
  });

  it("a layout of actors, prefabs and groups emits entity:destroy once per placed entity", async () => {
    const world = await openWorld2D();
    const Crate = defineActor(definePrefab([{ def: Marker, defaults: { v: 0 } }]), () =>
      useDynamicBody(),
    );
    await world.handle.engine.use(Crate._plugin);
    const destroyed: EntityId[] = [];
    world.handle.engine.hooks.hook("entity:destroy", (id) => void destroyed.push(id));
    const layout = useIn(
      world,
      defineLayout(() => ({
        crate: placeActor(Crate, { at: [10, 10] }),
        ball: placePrefab(Ball2D, { at: [20, 20] }),
        group: placeGroup({ at: [30, 30] }),
      })),
    );
    await layout.load();
    const placed = [idOf(layout.refs.crate), idOf(layout.refs.ball), idOf(layout.refs.group)];
    await layout.dispose();
    expect(destroyed.slice().sort(byId)).toEqual(placed.slice().sort(byId));
  });

  it("a layout dispose drops the freed ids from a live query, inside the destroy hook and after", async () => {
    const world = await openWorld2D();
    const layout = useIn(world, level2D);
    await layout.load();
    const freed = [idOf(layout.refs.far), idOf(layout.refs.near)];
    const query = world.handle.engine.createLiveQuery([]);
    const primed = liveIds(query);
    const during: EntityId[] = [];
    world.handle.engine.hooks.hook("entity:destroy", () => {
      for (const row of query) during.push(row.id);
    });
    await layout.dispose();
    const after = liveIds(query);
    expect([overlap(primed, freed), overlap(during, freed), overlap(after, freed)]).toEqual([
      freed.length,
      0,
      0,
    ]);
  });

  it("an entity:destroy handler during layout dispose keeps a spawned 2D body at its placed position", async () => {
    const world = await openWorld2D();
    const layout = useIn(world, level2D);
    await layout.load();
    const freed = [idOf(layout.refs.far), idOf(layout.refs.near)];
    let ran = 0;
    let spawned: EntityId | undefined;
    // The other placed body stays until its own hook. Spawn on the last one, still inside the fan-out.
    world.handle.engine.hooks.hook("entity:destroy", () => {
      ran += 1;
      if (ran !== freed.length) return;
      spawned = world.handle.engine.run(() => usePrefab(Ball2D).spawn());
      world.physics.teleportBody(spawned, 40, 70);
    });
    await layout.dispose();
    const id = spawned;
    const pose = id === undefined ? undefined : world.physics.getPosition(id);
    const reused = id !== undefined && freed.some((old) => entityIndex(old) === entityIndex(id));
    expect([
      ran,
      id !== undefined && world.physics.hasBody(id),
      pose?.x,
      pose?.y,
      world.errors,
      reused,
    ]).toEqual([2, true, 40, 70, [], true]);
  });
});

describe("layout.dispose and the physics3d bodies of the entities it placed", () => {
  it("dispose frees the body of every placed prefab entity", async () => {
    const world = await openWorld3D();
    const layout = useIn(world, level3D);
    await layout.load();
    const ids = [idOf(layout.refs.far), idOf(layout.refs.near)];
    expect([world.physics.getBodyCount(), ids.map((id) => world.physics.hasBody(id))]).toEqual([
      2,
      [true, true],
    ]);
    await layout.dispose();
    expect([world.physics.getBodyCount(), ids.map((id) => world.physics.hasBody(id))]).toEqual([
      0,
      [false, false],
    ]);
  });
});

describe("a bulk destroy on the WASM bridge", () => {
  it("emits entity:destroy for the live slots only, each with its own generation", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    try {
      const { engine, bridge } = handle;
      const destroyed: EntityId[] = [];
      engine.hooks.hook("entity:destroy", (id) => void destroyed.push(id));
      const recycled = engine.createEntity();
      engine.destroyEntity(recycled);
      const live = engine.createEntity();
      const dead = engine.createEntity();
      engine.destroyEntity(dead);
      destroyed.length = 0;
      bridge.bulkDestroy(Uint32Array.of(entityIndex(dead), entityIndex(live)));
      expect([entityGeneration(live) > 0, destroyed]).toEqual([true, [live]]);
    } finally {
      await handle.dispose();
    }
  });

  it("a layout dispose clears the row count of a freed slot before that slot is reused", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 64 });
    const layouts: Array<{ dispose(): Promise<void> }> = [];
    try {
      const { engine } = handle;
      const keeper = engine.createEntity();
      engine.addComponent(keeper, Marker, { v: 1 });
      const layout = engine.run(() => useLayout(marks, { lazy: true }));
      layouts.push(layout);
      await layout.load();
      const freed = [idOf(layout.refs.far), idOf(layout.refs.near)];
      await layout.dispose();
      const fresh = engine.createEntity();
      const query = engine.run(() => useQuery([Marker]));
      let accepted = false;
      for (const _chunk of query) {
        accepted = setEntityDormant(engine, fresh, true);
        break;
      }
      const reused = freed.some((id) => entityIndex(id) === entityIndex(fresh));
      expect([reused, accepted]).toEqual([true, false]);
    } finally {
      for (const layout of layouts) await layout.dispose();
      await handle.dispose();
    }
  });
});
