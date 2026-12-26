/**
 * `group` on every 3D collider but the box, the sphere and the capsule of an actor, which the
 * integration package covers. Real plugin and WASM, gravity -10, 60 Hz. Each world has one floor,
 * 4 m wide with its top at 0.5, made by the path under test. The `dev` and `prod` projects of
 * vitest.wasm.config.ts both run this file.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { EntityId } from "@gwenjs/schema";

import {
  defineCollisions,
  preloadMeshCollider,
  useCompoundCollider,
  useConvexCollider,
  useDynamicBody,
  useHeightfieldCollider,
  useMeshCollider,
  useSphereCollider,
  useStaticBody,
  type PhysicsGroup,
} from "../../src/index";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** The unlisted `ghost` links `other`: with no group on a floor, it would rest on it. */
const Groups = defineCollisions({ player: ["ground"], ground: [], ghost: ["other"], other: [] });

interface Filter {
  readonly group?: PhysicsGroup;
  readonly layer?: number;
}

beforeAll(() => {
  const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
  initSync({ module: readFileSync(fileURLToPath(wasm)) });
});

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
});

/** A square 4 m wide at the height `top`. */
const plane = (top = 0.5) => ({
  vertices: new Float32Array([-2, top, -2, 2, top, -2, 2, top, 2, -2, top, 2]),
  indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
});
/** The corners of a slab 4 m wide, from 0 to 0.5. */
const slab = () =>
  new Float32Array(
    [-2, 2].flatMap((x) => [0, 0.5].flatMap((y) => [-2, 2].flatMap((z) => [x, y, z]))),
  );
/** The two halves of the same slab. */
const halves = () =>
  [-1, 1].map((offsetX) => {
    return { type: "box" as const, halfX: 1, halfY: 0.25, halfZ: 2, offsetX, offsetY: 0.25 };
  });
const box = { type: "box", halfX: 2, halfY: 0.25, halfZ: 2 } as const;
/** A flat heightfield 4 m wide at the height `top`. */
const field = (top: number) => {
  const heights = new Float32Array(4).fill(top);
  return { heights, rows: 2, cols: 2, scaleX: 4, scaleZ: 4 };
};

/** A static body of the service. */
function fixed(world: World): EntityId {
  const id = world.engine.createEntity();
  world.physics.createBody(id, { kind: "fixed" });
  return id;
}

type Path = (world: World, filter: Filter) => unknown;

/** Each path builds the floor of its world with `filter`. */
const PATHS: Record<string, Path> = {
  convex: (world, filter) =>
    world.spawn(() => void useConvexCollider({ vertices: slab(), ...filter })),
  compound: (world, filter) =>
    world.spawn(() => void useCompoundCollider({ shapes: halves(), ...filter })),
  mesh: (world, filter) => world.spawn(() => void useMeshCollider({ ...plane(), ...filter })),
  heightfield: (world, filter) =>
    world.spawn(() => void useHeightfieldCollider({ ...field(0.5), ...filter })),
  addCollider: (world, filter) =>
    world.physics.addCollider(fixed(world), { shape: box, offsetY: 0.25, ...filter }),
  addCompoundCollider: (world, filter) =>
    world.physics.addCompoundCollider(fixed(world), { shapes: halves(), ...filter }),
  rebuildMeshCollider: (world, filter) => {
    const id = fixed(world);
    const shape = { type: "mesh", ...plane(-3) } as const;
    world.physics.addCollider(id, { colliderId: 7, shape });
    const { vertices, indices } = plane();
    world.physics.rebuildMeshCollider(id, 7, vertices, indices, filter);
  },
  bulkSpawnStaticBoxes: (world, filter) =>
    world.physics.bulkSpawnStaticBoxes({
      positions: new Float32Array([0, 0.25, 0]),
      halfExtents: new Float32Array([2, 0.25, 2]),
      ...filter,
    }),
  createBody: (world, filter) =>
    world.physics.createBody(world.engine.createEntity(), {
      kind: "fixed",
      colliders: [{ shape: box, offsetY: 0.25, ...filter }],
    }),
};

/** Each later build of a floor that has a group. */
const LATER: Record<string, Path> = {
  "mesh after its load": async (world, filter) => {
    const { vertices, indices } = plane();
    const baked = new Uint8Array(build_bvh_buffer(vertices, indices));
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(baked)));
    const handle = world.engine.run(() => preloadMeshCollider("/bvh/floor.bin"));
    await handle.ready;
    let ready: Promise<void> | undefined;
    await world.spawn(() => void ({ ready } = useMeshCollider(handle, filter)));
    await ready;
  },
  "mesh after rebuild": async (world, filter) => {
    let rebuild: ((v: Float32Array, i: Uint32Array) => Promise<void>) | undefined;
    await world.spawn(() => {
      const mesh = useMeshCollider({ ...plane(-3), ...filter });
      rebuild = (v, i) => mesh.rebuild(v, i);
    });
    const { vertices, indices } = plane();
    await rebuild?.(vertices, indices);
  },
  "heightfield after update": async (world, filter) => {
    let update: ((heights: Float32Array) => void) | undefined;
    await world.spawn(() => {
      const terrain = useHeightfieldCollider({ ...field(0), ...filter });
      update = (heights) => terrain.update(heights);
    });
    world.engine.run(() => update?.(field(0.5).heights));
  },
  "compound after disable and enable": (world, filter) =>
    toggled(world, () => void useCompoundCollider({ shapes: halves(), ...filter })),
  "heightfield after disable and enable": (world, filter) =>
    toggled(world, () => void useHeightfieldCollider({ ...field(0.5), ...filter })),
  "compound after a pool reuse": (world, filter) =>
    world.reused(() => void useCompoundCollider({ shapes: halves(), ...filter })),
  "heightfield after a pool reuse": (world, filter) =>
    world.reused(() => void useHeightfieldCollider({ ...field(0.5), ...filter })),
};

/** Spawns a static actor with `collider`, then turns its body off and on. */
async function toggled(world: World, collider: () => void): Promise<void> {
  let body: ReturnType<typeof useStaticBody> | undefined;
  await world.spawn(() => {
    body = useStaticBody();
    collider();
  });
  world.engine.run(() => body?.disable());
  await world.advance(1);
  world.engine.run(() => body?.enable());
}

/** Two balls of the linked group and two of the unlinked one, over both halves of the floor. */
async function drop(world: World) {
  const heard = new Set<EntityId>();
  world.engine.hooks.hook("physics:collision", (list) => {
    for (const { entityA, entityB } of list) heard.add(entityA).add(entityB);
  });
  const balls: EntityId[] = [];
  for (const group of [Groups.player, Groups.ghost]) {
    for (const x of [-1, 1]) {
      balls.push(
        await world.spawn(() => {
          useDynamicBody({ initialPosition: { x, y: 2, z: 0 } });
          useSphereCollider({ radius: 0.25, group });
        }),
      );
    }
  }
  await world.advance(90);
  return { rests: world.rests(balls), touched: balls.map((id) => heard.has(id)) };
}

/** The linked balls rest, the unlinked ones fall with no event. */
const HELD = { rests: [true, true, false, false], touched: [true, true, false, false] };

const each = (paths: Record<string, unknown>, value: unknown) =>
  Object.fromEntries(Object.keys(paths).map((name) => [name, value]));

/** What the balls do on the floor of each of `paths`. */
async function dropOnEach(paths: Record<string, Path>) {
  const found: Record<string, unknown> = {};
  for (const [name, build] of Object.entries(paths)) {
    const world = await openActorWorld();
    await build(world, { group: Groups.ground });
    found[name] = await drop(world);
  }
  return found;
}

/** What the balls do on the floor `build` made with `filter`, and what the world warned. */
async function onFloor(build: Path, filter: Filter) {
  const world = await openActorWorld();
  await build(world, filter);
  const balls = await drop(world);
  const warnings = world.messages("warn").filter((m) => m.includes("PHYSICS:GROUP_AND_LAYER"));
  return { ...balls, warnings };
}

describe("3D collision groups on every collider", () => {
  it("every other 3d collider collides by its group", async () => {
    expect(await dropOnEach(PATHS)).toEqual(each(PATHS, HELD));
  });

  it("a 3d collider keeps its group over later builds", async () => {
    expect(await dropOnEach(LATER)).toEqual(each(LATER, HELD));
  });

  it("a layer beside a 3d group warns once on each path", async () => {
    const paths = { ...PATHS, ...LATER };
    const found: Record<string, unknown> = {};
    for (const [name, build] of Object.entries(paths)) {
      const alone = await onFloor(build, { group: Groups.ground });
      // The group wins: the layer of no bit alone would hold no ball.
      const beside = await onFloor(build, { group: Groups.ground, layer: 0 });
      found[name] = { alone: alone.warnings, beside };
    }
    const once = __GWEN_DEV__ ? [expect.stringContaining('group "ground"')] : [];
    expect(found).toEqual(each(paths, { alone: [], beside: { ...HELD, warnings: once } }));
  });

  it("a group replaces the body layer and mask of a mesh and a compound", async () => {
    const bodies = { shut: { layer: 0, mask: 0 }, open: { layer: 0xffffffff, mask: 0xffffffff } };
    const colliders = {
      mesh: () => void useMeshCollider({ ...plane(), group: Groups.ground }),
      compound: () => void useCompoundCollider({ shapes: halves(), group: Groups.ground }),
    };
    const found: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const [body, lists] of Object.entries(bodies)) {
      for (const [name, collider] of Object.entries(colliders)) {
        const world = await openActorWorld();
        await world.spawn(() => {
          useStaticBody(lists);
          collider();
        });
        found[`${name}, ${body} body`] = await drop(world);
        expected[`${name}, ${body} body`] = HELD;
      }
    }
    expect(found).toEqual(expected);
  });
});
