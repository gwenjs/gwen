/** `onContact` is for one actor, `onAnyContact` for every contact. A handle hears its sensor. */
import { afterEach, describe, expect, it } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import * as p2 from "@gwenjs/physics2d";
import * as p3 from "@gwenjs/physics3d";

const Prefab = definePrefab([]);

interface Dim {
  variant: "physics2d" | "physics3d";
  install(h: RealEngineHandle): Promise<void>;
  lib: typeof p2 | typeof p3;
  box(h: RealEngineHandle, id: EntityId, x: number, half: number): void;
}
const dims: readonly [Dim, Dim] = [
  {
    variant: "physics2d",
    install: (h) => h.engine.use(p2.Physics2DPlugin({ gravity: { x: 0, y: 0 } })),
    lib: p2,
    box(h, id, x, half) {
      h.engine.inject("physics2d").addRigidBody(id, "dynamic", x, 0, { gravityScale: 0 });
      h.engine.inject("physics2d").addBoxCollider(id, half, half);
    },
  },
  {
    variant: "physics3d",
    install: (h) => h.engine.use(p3.Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } })),
    lib: p3,
    box(h, id, x, half) {
      const body = {
        kind: "dynamic",
        initialPosition: { x, y: 0, z: 0 },
        gravityScale: 0,
      } as const;
      h.engine.inject("physics3d").createBody(id, body);
      const shape = { type: "box", halfX: half, halfY: half, halfZ: half } as const;
      h.engine.inject("physics3d").addCollider(id, { colliderId: 0, shape });
    },
  },
];

const key = (a: EntityId, b: EntityId): string => (a < b ? `${a}-${b}` : `${b}-${a}`);
const pairs = (own: EntityId, others: readonly EntityId[]): string[] => [
  ...new Set(others.map((other) => key(own, other))),
];

describe("contact and sensor callbacks follow the actor rule", () => {
  const opened: RealEngineHandle[] = [];
  afterEach(async () => {
    for (const handle of opened.splice(0)) await handle.dispose();
  });
  async function open(dim: Dim): Promise<RealEngineHandle> {
    const handle = await createRealEngine({ variant: dim.variant, maxEntities: 32 });
    opened.push(handle);
    await dim.install(handle);
    return handle;
  }
  /** Actor A touches big C, plain B touches C, A and B never touch. A registers `count` callbacks. */
  async function scene(dim: Dim, count: number) {
    const h = await open(dim);
    const seen: EntityId[][] = [];
    const Actor = defineActor(Prefab, () => {
      for (let i = 0; i < count; i += 1) {
        const list: EntityId[] = [];
        seen.push(list);
        dim.lib.onContact((other) => void list.push(other));
      }
    });
    await h.engine.use(Actor._plugin);
    const a = h.engine.run(() => Actor._plugin.spawn());
    const [b, c] = [h.engine.createEntity(), h.engine.createEntity()];
    dim.box(h, a, -2.4, 0.5);
    dim.box(h, c, 0, 2);
    dim.box(h, b, 2.4, 0.5);
    await h.advance(6, 1 / 60);
    return { a, c, seen };
  }
  it("in an actor onContact receives only its own contacts, 2D and 3D", async () => {
    for (const dim of dims) {
      const { a, c, seen } = await scene(dim, 1);
      expect(pairs(a, seen[0] ?? []), dim.variant).toEqual([key(a, c)]);
    }
  });
  it("two engines and a second registration never cross or double the contacts of an actor", async () => {
    for (const dim of dims) {
      const first = await scene(dim, 2);
      const count = (await scene(dim, 1)).seen[0]?.length;
      for (const list of first.seen) {
        expect(pairs(first.a, list), dim.variant).toEqual([key(first.a, first.c)]);
        expect(list.length, dim.variant).toBe(count);
      }
    }
  });
  it("in a system onContact throws and onAnyContact receives every contact, 2D and 3D", async () => {
    for (const dim of dims) {
      const h = await open(dim);
      const seen: string[] = [];
      expect(() => h.engine.run(() => dim.lib.onContact(() => {})), dim.variant).toThrowError(
        expect.objectContaining({ code: "CORE:OUTSIDE_ACTOR_CONTEXT" }),
      );
      h.engine.run(() => void dim.lib.onAnyContact((a, b) => void seen.push(key(a, b))));
      const [left, right] = [h.engine.createEntity(), h.engine.createEntity()];
      dim.box(h, left, 0, 0.5);
      dim.box(h, right, 0.8, 0.5);
      await h.advance(6, 1 / 60);
      expect(seen, dim.variant).toEqual([key(left, right)]);
    }
  });
  it("destroying an actor removes its contact entries and spares a reused slot", async () => {
    for (const dim of dims) {
      const h = await open(dim);
      const log: [EntityId, EntityId][] = [];
      const heard = (id: EntityId): EntityId[] =>
        log.filter(([who]) => who === id).map(([, other]) => other);
      const Actor = defineActor(Prefab, () => {
        const id = useEntityId();
        dim.lib.onContact((other) => void log.push([id, other]));
      });
      await h.engine.use(Actor._plugin);
      const a = h.engine.run(() => Actor._plugin.spawn());
      const w = h.engine.createEntity();
      dim.box(h, a, 0, 0.5);
      dim.box(h, w, 0.8, 0.5);
      await h.advance(6, 1 / 60);
      expect(pairs(a, heard(a)), dim.variant).toEqual([key(a, w)]);
      const before = heard(a).length;
      h.engine.destroyEntity(a);
      const n = h.engine.run(() => Actor._plugin.spawn());
      const z = h.engine.createEntity();
      dim.box(h, n, 20, 0.5);
      dim.box(h, z, 20.8, 0.5);
      await h.advance(6, 1 / 60);
      expect(heard(a), dim.variant).toHaveLength(before);
      expect(pairs(n, heard(n)), dim.variant).toEqual([key(n, z)]);
    }
  });
  it("onSensorEnter in an actor gets only its own entity and leaves on destroy, 2D and 3D", async () => {
    // No global call: each actor hears the sensor of its own handle.
    for (const dim of dims) {
      const h = await open(dim);
      const hits = new Map<EntityId, EntityId[]>();
      const Actor = defineActor(Prefab, () => {
        const list: EntityId[] = [];
        const offsetX = hits.size * 10;
        hits.set(useEntityId(), list);
        dim.lib.useStaticBody();
        const zone = dim.lib.useSphereCollider({ radius: 1, sensor: true, offsetX });
        zone.onEnter((id) => list.push(id));
      });
      await h.engine.use(Actor._plugin);
      const a = h.engine.run(() => Actor._plugin.spawn());
      const b = h.engine.run(() => Actor._plugin.spawn());
      const visit = (x: number): EntityId => {
        const id = h.engine.createEntity();
        dim.box(h, id, x, 0.5);
        return id;
      };
      const [inA, inB] = [visit(0), visit(10)];
      await h.advance(2, 1 / 60);
      expect([hits.get(a), hits.get(b)], dim.variant).toEqual([[inA], [inB]]);
      h.engine.destroyEntity(a);
      visit(0);
      const late = visit(10);
      await h.advance(2, 1 / 60);
      expect([hits.get(a), hits.get(b)], dim.variant).toEqual([[inA], [inB, late]]);
    }
  });
});
