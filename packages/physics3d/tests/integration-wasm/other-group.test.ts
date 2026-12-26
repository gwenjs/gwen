/** `contact.otherGroup` in 3D: real plugin and WASM, no gravity, 60 Hz, dev and prod. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useEntityId } from "#gwen/actor";
import type { BodyCollider } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import {
  defineCollisions,
  onAnyContact,
  onContact,
  useDynamicBody,
  useHeightfieldCollider,
  useMeshCollider,
  useSphereCollider,
  useStaticBody,
  type Contact3D,
  type PhysicsGroup,
} from "../../src/index";
import { _bvhWorkerCallbacks } from "../../src/plugin/bvh";
import { build_bvh_buffer, initSync } from "../../wasm/bvh/gwen_core.js";
import { codeOf, disposeActorWorlds, openActorWorld, thrown } from "../support/actor-world";

declare const __GWEN_DEV__: boolean;

/** Each group touches itself and every group after it. */
const Groups = defineCollisions({
  player: ["player", "enemy", "wall", "item"],
  enemy: ["enemy", "wall", "item"],
  wall: ["wall", "item"],
  item: ["item"],
});

/** The key of `group` in the table, by identity: a copy has no name. */
const nameOf = (group: PhysicsGroup | undefined) =>
  Object.entries(Groups).find(([, own]) => own === group)?.[0];

/** The other collider of a contact, and the name of its group. */
type Heard = readonly [collider: number | undefined, group: string | undefined];
const heardOf = (contact: Contact3D): Heard => [contact.otherCollider, nameOf(contact.otherGroup)];

/** The meshes in the BVH worker or behind a url: they answer when the test says so. */
const waiting: (() => void)[] = [];

const wasm = new URL("../../wasm/bvh/gwen_core_bg.wasm", import.meta.url);
initSync({ module: readFileSync(fileURLToPath(wasm)) });

afterEach(async () => {
  await disposeActorWorlds();
  vi.unstubAllGlobals();
  for (const job of _bvhWorkerCallbacks.values()) clearTimeout(job.timeoutId);
  _bvhWorkerCallbacks.clear();
  waiting.length = 0;
});

/** A square 4 m wide at y = 0.5, in `cells` x `cells`: 16 cells are built in the worker. */
function plane(cells = 1) {
  const side = cells + 1;
  const points = Array.from({ length: side * side }, (_, i) => {
    return [(4 * (i % side)) / cells - 2, 0.5, (4 * Math.floor(i / side)) / cells - 2];
  });
  const quads = Array.from({ length: cells * cells }, (_, i) => {
    const a = i + Math.floor(i / cells);
    return [a, a + side, a + 1, a + 1, a + side, a + side + 1];
  });
  return { vertices: new Float32Array(points.flat()), indices: new Uint32Array(quads.flat()) };
}

/** `fetch` and `Worker` that bake the plane, when `answer` runs. */
function gateLoads(): () => Promise<void> {
  type Job = { id: number } & ReturnType<typeof plane>;
  const baked = ({ vertices, indices } = plane()) =>
    new Uint8Array(build_bvh_buffer(vertices, indices));
  vi.stubGlobal(
    "fetch",
    () =>
      new Promise<Response>((resolve) => {
        waiting.push(() => resolve(new Response(baked())));
      }),
  );
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      postMessage({ id, ...arrays }: Job): void {
        waiting.push(() =>
          this.onmessage?.({ data: { id, bvhBytes: baked(arrays), error: null } }),
        );
      }
    },
  );
  return async () => {
    for (const end of waiting.splice(0)) end();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
}

const BOX = { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const;
const COMPOUND = [{ type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 } as const];
const grouped = (group: PhysicsGroup | undefined) => (group ? { group } : {});

async function openWorld() {
  const world = await openActorWorld(0);
  const { engine, physics, advance } = world;
  /** A fixed body of the service at `(x, 0, 0)`. */
  const fixed = (x: number) => {
    const id = engine.createEntity();
    physics.createBody(id, { kind: "fixed", initialPosition: { x, y: 0, z: 0 } });
    return id;
  };
  const box = (id: EntityId, colliderId: number, group?: PhysicsGroup) =>
    physics.addCollider(id, { shape: BOX, colliderId, ...grouped(group) });
  /** An actor at the origin, with what `setup` returns in its factory. */
  const actor = async <T>(setup: (id: EntityId) => T) => {
    const made: { id: EntityId; parts: T }[] = [];
    await world.spawn(() => {
      const id = useEntityId();
      made.push({ id, parts: setup(id) });
    });
    const [first] = made;
    if (first === undefined) throw new Error("the factory did not run");
    return first;
  };
  /** A ball that `onContact` listens on. The result moves it to `x` and gives what it hears. */
  const probe = async () => {
    const heard: Heard[] = [];
    const { id } = await actor(() => {
      useDynamicBody();
      useSphereCollider({ radius: 0.5 });
      onContact((_other, contact) => void heard.push(heardOf(contact)));
    });
    const move = async (x: number) => {
      const still = { x: 0, y: 0, z: 0 };
      physics.setBodyState(id, { position: { x, y: 0.8, z: 0 }, linearVelocity: still });
      await advance(2);
    };
    const touch = async (x: number) => {
      await move(-100);
      heard.length = 0;
      await move(x);
      return [...heard];
    };
    await move(-100);
    return touch;
  };
  return { ...world, fixed, box, actor, probe };
}

describe("3D contact.otherGroup", () => {
  it("a contact gives the group of the other collider", async () => {
    const world = await openWorld();
    const heard: (readonly [string, ...Heard])[] = [];
    const foe = await world.actor(() => {
      useStaticBody();
      useSphereCollider({ radius: 1.5, group: Groups.enemy });
      onContact((_other, contact) => void heard.push(["foe", ...heardOf(contact)]));
    });
    await world.actor(() => {
      useDynamicBody();
      useSphereCollider({ radius: 0.5, offsetX: -1, group: Groups.player });
      useSphereCollider({ radius: 0.5, offsetX: 1, group: Groups.wall });
      onContact((_other, contact) => void heard.push(["two", ...heardOf(contact)]));
    });
    const any: [got: string | undefined, wanted: string][] = [];
    world.engine.run(() =>
      onAnyContact((_a, b, contact) => {
        const [collider, group] = heardOf(contact);
        any.push([group, b === foe.id ? "enemy" : collider === 0 ? "player" : "wall"]);
      }),
    );
    await world.advance(1);
    expect(heard.sort()).toEqual([
      ["foe", 0, "player"],
      ["foe", 1, "wall"],
      ["two", 0, "enemy"],
      ["two", 0, "enemy"],
    ]);
    expect(any).toHaveLength(2);
    for (const [got, wanted] of any) expect(got).toBe(wanted);
  });

  it("otherGroup follows setGroup", async () => {
    const world = await openWorld();
    const touch = await world.probe();
    const ball = (offsetX: number, group?: PhysicsGroup) => () => {
      useStaticBody();
      return useSphereCollider({ radius: 0.5, offsetX, ...grouped(group) });
    };
    const first = await world.actor(ball(0, Groups.player));
    const bare = await world.actor(ball(10));
    first.parts.setGroup(Groups.enemy);
    expect(await touch(0)).toEqual([[0, "enemy"]]);
    first.parts.setGroup(Groups.wall);
    expect(await touch(0)).toEqual([[0, "wall"]]);
    expect(await touch(10)).toEqual([[0, undefined]]);
    bare.parts.setGroup(Groups.item);
    expect(await touch(10)).toEqual([[0, "item"]]);
  });

  it("a collider of the service gives its group", async () => {
    const answer = gateLoads();
    const world = await openWorld();
    const touch = await world.probe();
    const { physics, fixed, box } = world;
    box(fixed(0), 1, Groups.enemy);
    box(fixed(10), 2);
    const declared = world.engine.createEntity();
    physics.createBody(declared, {
      kind: "fixed",
      initialPosition: { x: 20, y: 0, z: 0 },
      colliders: [{ shape: BOX, colliderId: 3, group: Groups.wall }],
    });
    const compound = physics.addCompoundCollider(fixed(30), {
      shapes: COMPOUND,
      group: Groups.item,
    });
    const { entityIds } = physics.bulkSpawnStaticBoxes({
      positions: new Float32Array([40, 0, 0]),
      halfExtents: new Float32Array([0.5, 0.5, 0.5]),
      group: Groups.player,
    });
    expect(entityIds).toHaveLength(1);
    expect(await touch(0)).toEqual([[1, "enemy"]]);
    expect(await touch(10)).toEqual([[2, undefined]]);
    expect(await touch(20)).toEqual([[3, "wall"]]);
    expect(await touch(30)).toEqual([[compound?.colliderIds[0], "item"]]);
    expect(await touch(40)).toEqual([[0, "player"]]);
    // A mesh: in the world at once, from the worker and from a url.
    const mesh = fixed(50);
    const shape = { type: "mesh", ...plane() } as const;
    physics.addCollider(mesh, { shape, colliderId: 4, group: Groups.wall });
    expect(await touch(50)).toEqual([[4, "wall"]]);
    const { vertices, indices } = plane();
    physics.rebuildMeshCollider(mesh, 4, vertices, indices, { group: Groups.item });
    expect(await touch(50)).toEqual([[4, "item"]]);
    physics.rebuildMeshCollider(mesh, 4, vertices, indices);
    expect(await touch(50)).toEqual([[4, undefined]]);
    const big = { type: "mesh", ...plane(16) } as const;
    physics.addCollider(fixed(60), { shape: big, colliderId: 5, group: Groups.enemy });
    physics.addCollider(fixed(70), {
      shape: { type: "mesh", vertices: new Float32Array(0), indices: new Uint32Array(0) },
      __bvhUrl: "/bvh/plane.bin",
      colliderId: 6,
      group: Groups.player,
    });
    await answer();
    expect(await touch(60)).toEqual([[5, "enemy"]]);
    expect(await touch(70)).toEqual([[6, "player"]]);
  });

  it("a mesh and a heightfield give their group", async () => {
    const world = await openWorld();
    const touch = await world.probe();
    const { vertices, indices } = plane();
    const mesh = await world.actor(() => {
      useStaticBody();
      return useMeshCollider({ vertices, indices, offsetX: 10, group: Groups.enemy });
    });
    const heights = new Float32Array(4).fill(0.5);
    const field = await world.actor(() => {
      useStaticBody();
      const shape = { heights, rows: 2, cols: 2, scaleX: 4, scaleZ: 4 };
      return useHeightfieldCollider({ ...shape, group: Groups.wall });
    });
    const both = async () => [await touch(10), await touch(0)];
    const change = async () => {
      await mesh.parts.rebuild(vertices, indices);
      field.parts.update(heights);
    };
    expect(await both()).toEqual([[[0, "enemy"]], [[0, "wall"]]]);
    await change();
    expect(await both()).toEqual([[[0, "enemy"]], [[0, "wall"]]]);
    mesh.parts.setGroup(Groups.item);
    field.parts.setGroup(Groups.item);
    await change();
    expect(await both()).toEqual([[[0, "item"]], [[0, "item"]]]);
  });

  it("a used id gives no old group", async () => {
    const answer = gateLoads();
    const world = await openWorld();
    const touch = await world.probe();
    const { engine, physics, fixed, box } = world;
    const first = fixed(0);
    box(first, 1, Groups.enemy);
    expect(await touch(0)).toEqual([[1, "enemy"]]);
    physics.removeCollider(first, 1);
    box(first, 1);
    expect(await touch(0)).toEqual([[1, undefined]]);
    physics.removeCollider(first, 1);
    box(first, 1, Groups.wall);
    // A refused add changes nothing: at once, then at the end of a load.
    const refused = "PHYSICS3D:COLLIDER_ALREADY_EXISTS";
    expect(codeOf(thrown(() => box(first, 1, Groups.item)))).toBe(refused);
    const big = { type: "mesh", ...plane(16) } as const;
    physics.addCollider(first, { shape: big, colliderId: 1, group: Groups.item });
    const landing = physics._getBvhLoadState(1)?.ready.catch(codeOf);
    await answer();
    expect(await landing).toBe(refused);
    expect(await touch(0)).toEqual([[1, "wall"]]);
    // The first compound id of an engine is 65536.
    const second = fixed(10);
    box(second, 65536, Groups.enemy);
    const compound = () =>
      physics.addCompoundCollider(second, { shapes: COMPOUND, group: Groups.item });
    expect(codeOf(thrown(compound))).toBe(refused);
    expect(await touch(10)).toEqual([[65536, "enemy"]]);
    // The entity ends, then its slot serves another one.
    engine.destroyEntity(first);
    const next = fixed(0);
    expect(entityIndex(next)).toBe(entityIndex(first));
    box(next, 1);
    expect(await touch(0)).toEqual([[1, undefined]]);
    // A second engine with the same ids keeps its own groups.
    const twin = await openWorld();
    const twinTouch = await twin.probe();
    const gone = twin.fixed(0);
    twin.engine.destroyEntity(gone);
    const same = twin.fixed(0);
    expect(same).toBe(next);
    twin.box(same, 1, Groups.item);
    expect(await twinTouch(0)).toEqual([[1, "item"]]);
    expect(await touch(0)).toEqual([[1, undefined]]);
    // A pool reuse keeps the group.
    let own: BodyCollider | undefined;
    physics.removeBody(next);
    const pool = await world.pooled(() => {
      useStaticBody();
      own = useSphereCollider({ radius: 0.5, group: Groups.player });
    });
    const id = pool.acquire();
    expect(await touch(0)).toEqual([[0, "player"]]);
    pool.release(id);
    await world.advance(2);
    expect(pool.acquire()).toBe(id);
    expect(await touch(0)).toEqual([[0, "player"]]);
    // The actor frees an id, then the service takes it.
    const freed = await world.actor(() => {
      useStaticBody();
      return useSphereCollider({ radius: 0.5, offsetX: 20, group: Groups.player });
    });
    freed.parts.remove();
    physics.addCollider(freed.id, { shape: BOX, colliderId: 0, offsetX: 20 });
    expect(await touch(20)).toEqual([[0, undefined]]);
  });

  it("otherGroup throws after its callback", async () => {
    const world = await openWorld();
    const kept: Contact3D[] = [];
    const inside: (string | undefined)[] = [];
    const keep = (contact: Contact3D) => {
      kept.push(contact);
      inside.push(nameOf(contact.otherGroup));
    };
    world.box(world.fixed(0), 1, Groups.enemy);
    await world.actor(() => {
      useDynamicBody();
      useSphereCollider({ radius: 0.5, offsetY: 0.8, group: Groups.player });
      onContact((_other, contact) => keep(contact));
    });
    world.engine.run(() => onAnyContact((_a, _b, contact) => keep(contact)));
    await world.advance(1);
    expect([inside[0], kept.length]).toEqual(["enemy", 2]);
    if (!__GWEN_DEV__) return;
    const expired = (composable: string) =>
      expect.objectContaining({ code: "PHYSICS:CONTACT_EXPIRED", composable });
    expect(kept.map((contact) => thrown(() => void contact.otherGroup))).toEqual([
      expired("onContact"),
      expired("onAnyContact"),
    ]);
  });

  it("a later callback reads the change", async () => {
    const changes = ["setGroup", "remove", "removeCollider", "removeBody", "destroyEntity"];
    for (const heardBy of ["onContact", "onAnyContact"]) {
      for (const change of changes) {
        const world = await openWorld();
        const colliders = new Map<EntityId, BodyCollider>();
        const act = (id: EntityId) => {
          if (change === "setGroup") colliders.get(id)?.setGroup(Groups.item);
          else if (change === "remove") colliders.get(id)?.remove();
          else if (change === "removeCollider") world.physics.removeCollider(id, 0);
          else if (change === "removeBody") world.physics.removeBody(id);
          else world.engine.destroyEntity(id);
        };
        const seen: (string | undefined)[] = [];
        const side = (offsetX: number, group: PhysicsGroup, body: () => unknown) =>
          world.actor((id) => {
            body();
            colliders.set(id, useSphereCollider({ radius: 0.5, offsetX, group }));
            if (heardBy !== "onContact") return;
            // The first one changes its own collider: the second one reads it.
            onContact((_other, contact) => {
              seen.push(nameOf(contact.otherGroup));
              if (seen.length === 1) act(id);
            });
          });
        await side(0, Groups.player, useStaticBody);
        await side(0.8, Groups.enemy, useDynamicBody);
        if (heardBy === "onAnyContact") {
          world.engine.run(() => {
            onAnyContact((_a, b, contact) => {
              seen.push(nameOf(contact.otherGroup));
              act(b);
            });
            onAnyContact((_a, _b, contact) => void seen.push(nameOf(contact.otherGroup)));
          });
        }
        await world.advance(1);
        const after = change === "setGroup" ? "item" : undefined;
        expect(seen, `${heardBy}, ${change}`).toEqual([expect.any(String), after]);
      }
    }
  });
});
