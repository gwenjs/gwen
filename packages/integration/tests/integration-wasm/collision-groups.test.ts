/**
 * `group` on the box, the sphere and the capsule of an actor, 2D and 3D. Real plugins and WASM,
 * gravity -10, 60 Hz. A faller starts 2 units over a floor and has 60 frames to reach it.
 * The `dev` and `prod` projects of vitest.wasm.config.ts both run this file.
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useTransform,
} from "#gwen/actor";
import { defineComponent } from "#gwen/core";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";
import { Types, type EntityId, type GwenKit } from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: p2.Physics2DAPI;
    physics3d: p3.Physics3DAPI;
  }
}

// The base function, as a game gets it.
const { defineCollisions } = p2;
type PhysicsGroup = p2.PhysicsGroup;
type CollisionContact = p3.CollisionContact;

type Shape = "box" | "sphere" | "capsule";
const SHAPES: readonly Shape[] = ["box", "sphere", "capsule"];

interface Filter {
  readonly group?: PhysicsGroup;
  readonly layer?: number | readonly number[];
  readonly mask?: number | readonly number[];
  readonly sensor?: boolean;
}
type BodyFilter = Pick<Filter, "layer" | "mask">;

interface Body {
  /** A use of the body: it builds it in the factory, so the next collider is a late add. */
  build(): void;
  enable(): void;
  disable(): void;
}

interface Dim {
  readonly name: "2d" | "3d";
  readonly pkg: string;
  /** `[]` as a layer or a mask of its own: no bit in 2D, every bit in 3D. */
  readonly emptyListTouches: boolean;
  install(handle: RealEngineHandle): Promise<void>;
  staticBody(filter?: BodyFilter): Body;
  dynamicBody(x: number, y: number): void;
  /** A shape one unit high. A floor is a box four units wide. */
  collider(shape: Shape, offsetX: number, filter: Filter): void;
  floor(offsetX: number, filter: Filter): void;
  onSensorEnter(offsetX: number, filter: Filter, seen: (id: EntityId) => void): void;
  height(handle: RealEngineHandle, id: EntityId): number;
}

const dim2d: Dim = {
  name: "2d",
  pkg: "@gwenjs/physics2d",
  emptyListTouches: false,
  async install(handle) {
    const gravity = { x: 0, y: -10 };
    await handle.engine.use(p2.Physics2DPlugin({ maxEntities: 128, pixelsPerMeter: 1, gravity }));
  },
  staticBody(filter) {
    const body = p2.useStaticBody(filter);
    return {
      build: () => void body.bodyId,
      enable: () => body.enable(),
      disable: () => body.disable(),
    };
  },
  dynamicBody(x, y) {
    useTransform().setPosition(x, y);
    p2.useDynamicBody({ fixedRotation: true });
  },
  collider(shape, offsetX, filter) {
    if (shape === "box") p2.useBoxCollider({ w: 1, h: 1, offsetX, ...filter });
    else if (shape === "sphere") p2.useSphereCollider({ radius: 0.5, offsetX, ...filter });
    else p2.useCapsuleCollider({ radius: 0.25, height: 1, offsetX, ...filter });
  },
  floor(offsetX, filter) {
    p2.useBoxCollider({ w: 4, h: 1, offsetX, ...filter });
  },
  onSensorEnter(offsetX, filter, seen) {
    const zone = p2.useBoxCollider({ w: 4, h: 1, offsetX, ...filter, sensor: true });
    p2.onSensorEnter(zone.colliderId, seen);
  },
  height: (handle, id) => handle.engine.inject("physics2d").getPosition(id)?.y ?? Number.NaN,
};

const dim3d: Dim = {
  name: "3d",
  pkg: "@gwenjs/physics3d",
  emptyListTouches: true,
  async install(handle) {
    const gravity = { x: 0, y: -10, z: 0 };
    await handle.engine.use(p3.Physics3DPlugin({ maxEntities: 128, gravity }));
  },
  staticBody(filter) {
    const body = p3.useStaticBody(filter);
    return {
      build: () => void body.bodyId,
      enable: () => body.enable(),
      disable: () => body.disable(),
    };
  },
  dynamicBody(x, y) {
    p3.useDynamicBody({ initialPosition: { x, y, z: 0 }, fixedRotation: true });
  },
  collider(shape, offsetX, filter) {
    if (shape === "box") p3.useBoxCollider({ w: 1, h: 1, d: 1, offsetX, ...filter });
    else if (shape === "sphere") p3.useSphereCollider({ radius: 0.5, offsetX, ...filter });
    else p3.useCapsuleCollider({ radius: 0.25, height: 0.5, offsetX, ...filter });
  },
  floor(offsetX, filter) {
    p3.useBoxCollider({ w: 4, h: 1, d: 4, offsetX, ...filter });
  },
  onSensorEnter(offsetX, filter, seen) {
    const zone = p3.useBoxCollider({ w: 4, h: 1, d: 4, offsetX, ...filter, sensor: true });
    p3.onSensorEnter(zone.colliderId, seen);
  },
  height: (handle, id) =>
    handle.engine.inject("physics3d").getBodyState(id)?.position.y ?? Number.NaN,
};

const Marker = defineComponent({
  name: "CollisionGroupsMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});
const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

/** The opener of worlds: every world it opens is disposed after its test. */
function worldOpener() {
  const opened: RealEngineHandle[] = [];
  afterEach(async () => {
    for (const handle of opened.splice(0)) await handle.dispose();
  });
  return async (dim: Dim) => {
    const warnings: string[] = [];
    const handle = await createRealEngine({
      variant: dim.name === "2d" ? "physics2d" : "physics3d",
      maxEntities: 128,
      physicsHz: 60,
      logger: {
        minLevel: "warn",
        providers: [{ handle: (entry) => void warnings.push(entry.message) }],
      },
    });
    opened.push(handle);
    await dim.install(handle);
    const { engine } = handle;
    const contacts: CollisionContact[] = [];
    engine.hooks.hook("physics:collision", (list) => {
      for (const contact of list) contacts.push({ ...contact });
    });
    const define = async (setup: () => void) => {
      const def = defineActor(Prefab, () => {
        setup();
        return {};
      });
      await engine.use(def._plugin);
      return def;
    };
    const spawn = async (setup: () => void): Promise<EntityId> => {
      const def = await define(setup);
      return engine.run(() => useActor(def).spawn());
    };
    const advance = (frames: number) => handle.advance(frames, 1 / 60);
    const height = (id: EntityId) => dim.height(handle, id);
    /** The contacts that started with `id` on one side. */
    const touches = (id: EntityId) =>
      contacts.filter((c) => c.started && (c.entityA === id || c.entityB === id)).length;
    const faller = (x: number, shape: Shape, filter: Filter) =>
      spawn(() => {
        dim.dynamicBody(x, 2.5);
        dim.collider(shape, 0, filter);
      });
    return { engine, warnings, define, spawn, faller, advance, height, touches };
  };
}
const openWorld = worldOpener();

interface Lane {
  readonly floor: Filter;
  readonly faller: Filter;
  readonly shape?: Shape;
  /** The filter of the floor's static body. */
  readonly body?: BodyFilter;
  /** The floor's collider joins a built body. */
  readonly late?: boolean;
}

/**
 * One world, one floor and one faller per lane, ten units apart. Says which fallers rest on their
 * floor and how many contacts each one started.
 */
async function run(dim: Dim, lanes: readonly Lane[]) {
  const world = await openWorld(dim);
  const fallers: EntityId[] = [];
  for (const [index, lane] of lanes.entries()) {
    const x = index * 10;
    await world.spawn(() => {
      const body = dim.staticBody(lane.body);
      if (lane.late) body.build();
      dim.floor(x, lane.floor);
    });
    fallers.push(await world.faller(x, lane.shape ?? "box", lane.faller));
  }
  await world.advance(60);
  return {
    rests: fallers.map((id) => world.height(id) > 0.5),
    touched: fallers.map((id) => world.touches(id) > 0),
    warnings: world.warnings.filter((m) => m.includes("PHYSICS:GROUP_AND_LAYER")),
  };
}

/** What `call` throws, `undefined` when it returns. */
async function thrownBy(call: () => Promise<unknown>): Promise<unknown> {
  try {
    await call();
  } catch (error) {
    return error;
  }
  return undefined;
}

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

/** The auto-imports the setup of the module `specifier` declares. */
async function autoImportsOf(dim: Dim): Promise<unknown[]> {
  const declared: unknown[] = [];
  const kit = new Proxy(
    { options: {} },
    {
      get(target, key) {
        if (key === "options") return target.options;
        return (value: unknown) => {
          if (key === "addAutoImports") declared.push(value);
        };
      },
    },
  );
  if (!isKit(kit)) throw new Error("recording kit is missing options");
  const loaded =
    dim.name === "2d"
      ? await import("@gwenjs/physics2d/module")
      : await import("@gwenjs/physics3d/module");
  await loaded.default.setup({}, kit);
  return declared.flat();
}

const Pair = defineCollisions({ player: ["ground"], ground: [], ghost: [] });
/** 32 groups: `ground` links `g0`, `alone` links nothing. */
const table: Record<string, string[]> = { ground: ["g0"], alone: [] };
for (let i = 0; i < 30; i += 1) table[`g${i}`] = [];
const Full = defineCollisions(table);

function full(name: string): PhysicsGroup {
  const group = Full[name];
  if (group === undefined) throw new Error(`no group ${name}`);
  return group;
}

describe.each([dim2d, dim3d])("$name collision groups", (dim) => {
  it("either side links", async () => {
    const other = defineCollisions({ player: [], ground: ["player"], ghost: [] });
    for (const Groups of [Pair, other]) {
      const { rests, touched } = await run(dim, [
        { floor: { group: Groups.ground }, faller: { group: Groups.player } },
        { floor: { group: Groups.player }, faller: { group: Groups.ground } },
        { floor: { group: Groups.ground }, faller: { group: Groups.ghost } },
      ]);
      expect({ rests, touched }).toEqual({
        rests: [true, true, false],
        touched: [true, true, false],
      });
    }
  });

  it("unlisted falls", async () => {
    const solid = SHAPES.map((shape) => ({
      shape,
      floor: { group: Pair.ground },
      faller: { group: Pair.ghost },
    }));
    const sensors = SHAPES.map((shape) => ({
      shape,
      floor: { group: Pair.ground, sensor: true },
      faller: { group: Pair.ghost },
    }));
    const control = { floor: { group: Pair.ground }, faller: { group: Pair.player } };
    const { rests, touched } = await run(dim, [...solid, ...sensors, control]);
    expect({ rests, touched }).toEqual({
      rests: [false, false, false, false, false, false, true],
      touched: [false, false, false, false, false, false, true],
    });

    // The sensor hook of the sensor's actor: nothing for an unlisted group.
    const world = await openWorld(dim);
    const seen: EntityId[] = [];
    await world.spawn(() => {
      dim.staticBody();
      dim.onSensorEnter(0, { group: Pair.ground }, (id) => void seen.push(id));
    });
    await world.faller(0, "sphere", { group: Pair.ghost });
    await world.advance(60);
    expect(seen).toEqual([]);
    await world.faller(0, "sphere", { group: Pair.player });
    await world.advance(60);
    expect(seen).toHaveLength(1);
  });

  it("no group", async () => {
    const { rests } = await run(dim, [
      { floor: { group: full("ground") }, faller: {} },
      { floor: { group: full("alone") }, faller: {} },
      { floor: {}, faller: { group: full("ground") } },
      { floor: {}, faller: { group: full("alone") } },
      // The floor's group does filter: an unlisted group falls through it.
      { floor: { group: full("ground") }, faller: { group: full("alone") } },
    ]);
    expect(rests).toEqual([true, true, true, true, false]);
  });

  it("self link", async () => {
    for (const shape of SHAPES) {
      const apart = defineCollisions({ bullet: [] });
      const together = defineCollisions({ bullet: ["bullet"] });
      for (const [Groups, meets] of [
        [apart, false],
        [together, true],
      ] as const) {
        const { rests, touched } = await run(dim, [
          { shape, floor: { group: Groups.bullet }, faller: { group: Groups.bullet } },
        ]);
        expect({ shape, rests, touched }).toEqual({ shape, rests: [meets], touched: [meets] });
      }
    }
  });

  it("group beats body", async () => {
    const shut = { layer: 0, mask: 0 };
    const open = { layer: 0xffffffff, mask: 0xffffffff };
    const linked = { floor: { group: Pair.ground }, faller: { group: Pair.player } };
    const unlinked = { floor: { group: Pair.ground }, faller: { group: Pair.ghost } };
    for (const late of [false, true]) {
      const { rests, warnings } = await run(dim, [
        { ...linked, body: shut, late },
        { ...unlinked, body: open, late },
        // With no group, the body's lists hold as before.
        { floor: {}, faller: {}, body: { layer: [], mask: [] }, late },
      ]);
      expect({ late, rests, warnings }).toEqual({
        late,
        rests: [true, false, dim.emptyListTouches],
        warnings: [],
      });
    }
  });

  it("warns once", async () => {
    const open = { layer: 0xffffffff, mask: 0xffffffff };
    const lanes: Lane[] = [
      { floor: { group: Pair.ground, ...open }, faller: { group: Pair.ghost, ...open } },
      { floor: { group: Pair.ground, layer: 0 }, faller: { group: Pair.player, mask: 0 } },
    ];
    const once = __GWEN_DEV__
      ? [expect.stringMatching(/"ground".*Remove its `layer` and `mask`/)]
      : [];
    // The group decides. Two engines each warn once.
    for (const _ of [1, 2]) {
      const { rests, warnings } = await run(dim, lanes);
      expect({ rests, warnings }).toEqual({ rests: [false, true], warnings: once });
    }
    // A mask alone warns, and a late add warns.
    const late = await run(dim, [
      { floor: { group: Pair.ground, mask: 0 }, faller: { group: Pair.player }, late: true },
    ]);
    expect([late.rests, late.warnings]).toEqual([[true], once]);
    const alone = await run(dim, [
      { floor: { group: Pair.ground }, faller: { group: Pair.player } },
    ]);
    expect(alone.warnings).toEqual([]);
  });

  it("second table", async () => {
    const A = defineCollisions({ player: ["ground"], ground: [] });
    const B = defineCollisions({ player: ["ground"], ground: [], enemy: [] });
    const { name, membership, filter } = A.player;
    expect(B.player).toMatchObject({ name, membership, filter });
    const world = await openWorld(dim);
    const floor = () =>
      world.spawn(() => {
        dim.staticBody();
        dim.floor(0, { group: A.ground });
      });
    await floor();
    const built = await thrownBy(() => world.faller(0, "box", { group: B.player }));
    const late = await thrownBy(() =>
      world.spawn(() => {
        dim.staticBody().build();
        dim.floor(20, { group: B.player });
      }),
    );
    const refused = __GWEN_DEV__
      ? expect.objectContaining({
          code: "PHYSICS:SECOND_COLLISION_TABLE",
          message: expect.stringMatching(/"player".*"ground".*Keep one table.*reload/s),
        })
      : undefined;
    expect([built, late]).toEqual([refused, refused]);

    // The same links, written on both sides or on the other one, are the same table.
    for (const same of [
      defineCollisions({ player: ["ground"], ground: ["player"] }),
      defineCollisions({ player: [], ground: ["player"] }),
    ]) {
      const faller = await world.faller(0, "box", { group: same.player });
      await world.advance(60);
      expect(world.height(faller)).toBeGreaterThan(0.5);
    }

    // Each engine has its table, 2D and 3D alike.
    for (const other of [dim, dim.name === "2d" ? dim3d : dim2d]) {
      const { rests } = await run(other, [
        { floor: { group: B.ground }, faller: { group: B.player } },
      ]);
      expect(rests).toEqual([true]);
    }
  });

  it("over lives", async () => {
    const world = await openWorld(dim);
    let body: Body | undefined;
    const def = await world.define(() => {
      body = dim.staticBody();
      dim.floor(0, { group: Pair.ground });
      body.build();
      dim.floor(10, { group: Pair.ground });
    });
    const poolDef = defineActorPool(def, { size: 1 });
    await world.engine.use(poolDef.plugin);
    const pool = world.engine.run(() => useActorPool(poolDef));
    const id = pool.acquire();
    /** Over each floor, a listed faller rests and an unlisted one falls. */
    const holds = async () => {
      const fallers: EntityId[] = [];
      for (const x of [0, 10]) {
        for (const group of [Pair.player, Pair.ghost]) {
          fallers.push(await world.faller(x, "box", { group }));
        }
      }
      await world.advance(60);
      const rests = fallers.map((faller) => world.height(faller) > 0.5);
      for (const faller of fallers) world.engine.destroyEntity(faller);
      await world.advance(1);
      return rests;
    };
    const held = [true, false, true, false];
    expect(await holds()).toEqual(held);
    pool.release(id);
    await world.advance(2);
    expect(pool.acquire()).toBe(id);
    expect(await holds()).toEqual(held);
    body?.disable();
    body?.enable();
    expect(await holds()).toEqual(held);
  });

  it("exports", async () => {
    const entry = dim.name === "2d" ? p2 : p3;
    expect(entry).toHaveProperty("defineCollisions", defineCollisions);
    expect(await autoImportsOf(dim)).toContainEqual({ name: "defineCollisions", from: dim.pkg });
  });
});
