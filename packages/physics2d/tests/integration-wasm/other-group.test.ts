/** `contact.otherGroup` in 2D: real plugin and WASM, no gravity, 60 Hz, dev and prod. */
import { afterEach, describe, expect, it } from "vitest";

import {
  defineActor,
  defineActorPool,
  definePrefab,
  useActor,
  useActorPool,
  useEntityId,
} from "#gwen/actor";
import type { BodyCollider } from "@gwenjs/physics-core";
import { entityIndex, type EntityId } from "@gwenjs/schema";
import "../../src/augment";
import {
  defineCollisions,
  onAnyContact,
  onContact,
  useDynamicBody,
  useSphereCollider,
  useStaticBody,
  type Contact2D,
  type PhysicsGroup,
} from "../../src/index";
import { Physics2DPlugin } from "../../src/plugin/index";
import { disposeWorlds, openEngine, thrown } from "../support/build-world";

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
const heardOf = (contact: Contact2D): Heard => [contact.otherCollider, nameOf(contact.otherGroup)];

afterEach(disposeWorlds);

async function openWorld() {
  const { handle } = await openEngine(64);
  const { engine } = handle;
  await engine.use(
    Physics2DPlugin({ maxEntities: 64, pixelsPerMeter: 1, gravity: { x: 0, y: 0 } }),
  );
  const physics = engine.inject("physics2d");
  const advance = (frames = 2) => handle.advance(frames, 1 / 60);
  /** A fixed body of the service at `(x, 0)`. */
  const fixed = (x: number) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, "fixed", x, 0);
    return id;
  };
  /** An actor at `(x, 0)`, with what `setup` returns in its factory. */
  const actor = async <T>(x: number, setup: (id: EntityId) => T) => {
    const made: { id: EntityId; parts: T }[] = [];
    const def = defineActor(definePrefab([]), () => {
      const id = useEntityId();
      made.push({ id, parts: setup(id) });
    });
    await engine.use(def._plugin);
    engine.run(() => useActor(def).spawn({ at: [x, 0] }));
    const [first] = made;
    if (first === undefined) throw new Error("the factory did not run");
    return first;
  };
  /** A ball that `onContact` listens on. The result moves it to `x` and gives what it hears. */
  const probe = async () => {
    const heard: Heard[] = [];
    const { id } = await actor(-50, () => {
      useDynamicBody({ fixedRotation: true });
      useSphereCollider({ radius: 0.5 });
      onContact((_other, contact) => void heard.push(heardOf(contact)));
    });
    const move = async (x: number) => {
      physics.teleportBody(id, x, 0);
      physics.setLinearVelocity(id, 0, 0);
      await advance();
    };
    return async (x: number) => {
      await move(-50);
      heard.length = 0;
      await move(x + 0.8);
      return [...heard];
    };
  };
  return { engine, physics, advance, fixed, actor, probe };
}

describe("2D contact.otherGroup", () => {
  it("a contact gives the group of the other collider", async () => {
    const world = await openWorld();
    const heard: (readonly [string, ...Heard])[] = [];
    const foe = await world.actor(0, () => {
      useStaticBody();
      useSphereCollider({ radius: 1.5, group: Groups.enemy });
      onContact((_other, contact) => void heard.push(["foe", ...heardOf(contact)]));
    });
    await world.actor(0, () => {
      useDynamicBody({ fixedRotation: true });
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
    const ball = (group?: PhysicsGroup) => () => {
      useStaticBody();
      return useSphereCollider({ radius: 0.5, ...(group ? { group } : {}) });
    };
    const grouped = await world.actor(0, ball(Groups.player));
    const bare = await world.actor(10, ball());
    grouped.parts.setGroup(Groups.enemy);
    expect(await touch(0)).toEqual([[0, "enemy"]]);
    grouped.parts.setGroup(Groups.wall);
    expect(await touch(0)).toEqual([[0, "wall"]]);
    expect(await touch(10)).toEqual([[0, undefined]]);
    bare.parts.setGroup(Groups.item);
    expect(await touch(10)).toEqual([[0, "item"]]);
  });

  it("a collider of the service gives its group", async () => {
    const world = await openWorld();
    const touch = await world.probe();
    const { physics, fixed } = world;
    physics.addBoxCollider(fixed(0), 0.5, 0.5, { colliderId: 1, group: Groups.enemy });
    physics.addBallCollider(fixed(10), 0.5, { colliderId: 2, group: Groups.wall });
    physics.addBallCollider(fixed(20), 0.5, { colliderId: 3 });
    physics.addBallCollider(fixed(30), 0.5, { group: Groups.item });
    expect(await touch(0)).toEqual([[1, "enemy"]]);
    expect(await touch(10)).toEqual([[2, "wall"]]);
    expect(await touch(20)).toEqual([[3, undefined]]);
    expect(await touch(30)).toEqual([[undefined, undefined]]);
  });

  it("a used id gives no old group", async () => {
    const world = await openWorld();
    const touch = await world.probe();
    const { engine, physics, fixed } = world;
    const ball = (id: EntityId, group?: PhysicsGroup) =>
      physics.addBallCollider(id, 0.5, { colliderId: 1, ...(group ? { group } : {}) });
    const first = fixed(0);
    ball(first, Groups.enemy);
    expect(await touch(0)).toEqual([[1, "enemy"]]);
    // The collider is removed, then another one takes its id.
    physics.removeBody(first);
    physics.addRigidBody(first, "fixed", 0, 0);
    ball(first);
    expect(await touch(0)).toEqual([[1, undefined]]);
    // The entity ends, then its slot serves another one.
    engine.destroyEntity(first);
    const next = fixed(0);
    expect(entityIndex(next)).toBe(entityIndex(first));
    ball(next, Groups.wall);
    expect(await touch(0)).toEqual([[1, "wall"]]);
    // A second engine with the same ids keeps its own groups.
    const twin = await openWorld();
    const twinTouch = await twin.probe();
    twin.engine.destroyEntity(twin.fixed(0));
    const same = twin.fixed(0);
    expect(same).toBe(next);
    twin.physics.addBallCollider(same, 0.5, { colliderId: 1, group: Groups.item });
    expect(await twinTouch(0)).toEqual([[1, "item"]]);
    expect(await touch(0)).toEqual([[1, "wall"]]);
    // A pool reuse keeps the group.
    let own: BodyCollider | undefined;
    physics.removeBody(next);
    const Pooled = defineActor(definePrefab([]), () => {
      useStaticBody();
      own = useSphereCollider({ radius: 0.5, group: Groups.player });
    });
    await engine.use(Pooled._plugin);
    const Pool = defineActorPool(Pooled, { size: 1 });
    await engine.use(Pool.plugin);
    const pool = engine.run(() => useActorPool(Pool));
    const id = engine.run(() => pool.acquire());
    expect(await touch(0)).toEqual([[0, "player"]]);
    pool.release(id);
    await world.advance();
    // Released: it hears no more, and its frozen body still gives its group.
    expect(await touch(0)).toEqual([[0, "player"]]);
    expect(own?.touching).toBe(0);
    expect(engine.run(() => pool.acquire())).toBe(id);
    expect(await touch(0)).toEqual([[0, "player"]]);
    // The actor frees an id, then the service takes it.
    const freed = await world.actor(20, () => {
      useStaticBody();
      return useSphereCollider({ radius: 0.5, group: Groups.player });
    });
    freed.parts.remove();
    physics.addBallCollider(freed.id, 0.5, { colliderId: 0 });
    expect(await touch(20)).toEqual([[0, undefined]]);
    // A collider of the actor added once its body is built.
    await world.actor(30, (id) => {
      useStaticBody();
      physics.addBallCollider(id, 0.5, { colliderId: 7, offsetY: 50 });
      useSphereCollider({ radius: 0.5, group: Groups.wall });
    });
    expect(await touch(30)).toEqual([[0, "wall"]]);
  });

  it("otherGroup throws after its callback", async () => {
    const world = await openWorld();
    const kept: Contact2D[] = [];
    const inside: (string | undefined)[] = [];
    const keep = (contact: Contact2D) => {
      kept.push(contact);
      inside.push(nameOf(contact.otherGroup));
    };
    const target = world.fixed(0);
    world.physics.addBallCollider(target, 0.5, { colliderId: 1, group: Groups.enemy });
    await world.actor(0.8, () => {
      useDynamicBody();
      useSphereCollider({ radius: 0.5, group: Groups.player });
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
    for (const heardBy of ["onContact", "onAnyContact"]) {
      for (const change of ["setGroup", "remove", "removeBody", "destroyEntity"]) {
        const world = await openWorld();
        const colliders = new Map<EntityId, BodyCollider>();
        const act = (id: EntityId) => {
          if (change === "setGroup") colliders.get(id)?.setGroup(Groups.item);
          else if (change === "remove") colliders.get(id)?.remove();
          else if (change === "removeBody") world.physics.removeBody(id);
          else world.engine.destroyEntity(id);
        };
        const seen: (string | undefined)[] = [];
        const side = (x: number, group: PhysicsGroup, body: () => unknown) =>
          world.actor(x, (id) => {
            body();
            colliders.set(id, useSphereCollider({ radius: 0.5, group }));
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
