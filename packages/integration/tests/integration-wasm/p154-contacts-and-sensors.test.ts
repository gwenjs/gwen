/**
 * Contact payload and per-entity sensor callbacks on a real WASM engine.
 */
import { describe, expect, it } from "vitest";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import { defineActor, definePrefab, useEntityId } from "#gwen/actor";
import { createRealEngine } from "@gwenjs/core/testing";
import "@gwenjs/physics2d";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import { onContact } from "@gwenjs/physics2d";
import {
  useSphereCollider as useSphereCollider2d,
  useStaticBody as useStaticBody2d,
} from "@gwenjs/physics2d";
import type { Physics2DAPI } from "@gwenjs/physics2d";
import "@gwenjs/physics3d";
import { Physics3DPlugin, useSphereCollider, useStaticBody } from "@gwenjs/physics3d";
import type { Physics3DAPI } from "@gwenjs/physics3d";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
    physics3d: Physics3DAPI;
  }
}

const Position = defineComponent({
  name: "P154Pos",
  schema: { x: Types.f32, y: Types.f32 },
});
const Prefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);

describe("real engine component ids", () => {
  it("does not grow the type count when the same name is registered again", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      const engine = handle.engine;
      const first = engine.getOrRegisterComponent("Position");
      defineComponent({ name: "Position", schema: { x: Types.f32, y: Types.f32 } });
      const again = engine.getOrRegisterComponent("Position");
      engine.getOrRegisterComponent("Velocity");
      expect(again).toBe(first);
      expect(engine.registeredComponentTypes().size).toBe(2);
      expect(engine.registeredComponentTypes().get("Position")).toBe(first);
    } finally {
      await handle.dispose();
    }
  });
});

describe("physics2d contact payload", () => {
  it("reports started from the world instead of a zeroed contact point", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const physics = engine.inject("physics2d");
      const seen: { started?: boolean }[] = [];
      const left = engine.createEntity();
      const right = engine.createEntity();
      engine.run(() => {
        onContact((event) => {
          seen.push(event);
        }, left);
      });
      physics.addRigidBody(left, "dynamic", 0, 0);
      physics.addBoxCollider(left, 0.5, 0.5);
      physics.addRigidBody(right, "dynamic", 0.2, 0);
      physics.addBoxCollider(right, 0.5, 0.5);
      await advance(5, 1 / 60);
      expect(seen.map((event) => event.started)).toContain(true);
      expect(seen.every((event) => event.started === true || event.started === false)).toBe(true);
      expect(Object.hasOwn(seen[0] ?? {}, "contactX")).toBe(false);
    } finally {
      await handle.dispose();
    }
  });

  it("a 2d onContact callback receives the collider ids of the contact", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const physics = engine.inject("physics2d");
      const seen: Array<{
        entityA: EntityId;
        entityB: EntityId;
        aColliderId?: number;
        bColliderId?: number;
      }> = [];
      const left = engine.createEntity();
      const right = engine.createEntity();
      engine.run(() => {
        onContact((event) => {
          seen.push(event);
        }, left);
      });
      physics.addRigidBody(left, "dynamic", 0, 0);
      physics.addBoxCollider(left, 0.5, 0.5, { colliderId: 11 });
      physics.addRigidBody(right, "dynamic", 0.2, 0);
      physics.addBoxCollider(right, 0.5, 0.5, { colliderId: 22 });
      await advance(5, 1 / 60);
      const first = seen[0];
      const idForLeft =
        first === undefined
          ? undefined
          : first.entityA === left
            ? first.aColliderId
            : first.entityB === left
              ? first.bColliderId
              : undefined;
      expect(idForLeft).toBe(11);
    } finally {
      await handle.dispose();
    }
  });

  it("contacts and sensors still arrive with key physics2d", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const physics = engine.inject("physics2d");
      const contacts: boolean[] = [];
      const sensors: EntityId[] = [];
      const sensor = engine.createEntity();
      const visitor = engine.createEntity();
      engine.run(() => {
        onContact((event) => {
          contacts.push(event.started);
        }, sensor);
      });
      engine.hooks.hook("physics:sensor:changed", (entityId, sensorId, state) => {
        if (sensorId === 0 && state.isActive) sensors.push(entityId);
      });
      physics.addRigidBody(sensor, "dynamic", undefined, undefined, { gravityScale: 0 });
      physics.addBoxCollider(sensor, 16, 16, { friction: 0, isSensor: true, colliderId: 0 });
      physics.addRigidBody(visitor, "dynamic", undefined, undefined, { gravityScale: 0 });
      physics.addBoxCollider(visitor, 16, 16, { friction: 0, colliderId: 0 });
      await advance(5, 1 / 60);
      expect(contacts).toContain(true);
      expect(sensors).toContain(sensor);
    } finally {
      await handle.dispose();
    }
  });
});

describe("sensor callbacks survive the other entity", () => {
  it("keeps the 2d callback after the other sensor entity is destroyed", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const hits = new Map<EntityId, number>();
      const Actor = defineActor(Prefab, () => {
        const id = useEntityId();
        useStaticBody2d();
        useSphereCollider2d({ radius: 0.5, sensor: true }).onEnter(() => {
          hits.set(id, (hits.get(id) ?? 0) + 1);
        });
      });
      await engine.use(Actor._plugin);
      const idA = engine.run(() => Actor._plugin.spawn());
      const idB = engine.run(() => Actor._plugin.spawn());
      engine.destroyEntity(idA);
      const physics = engine.inject("physics2d");
      const visitor = engine.createEntity();
      physics.addRigidBody(visitor, "dynamic", 0, 0, { gravityScale: 0 });
      physics.addBallCollider(visitor, 0.5);
      await advance(2, 1 / 60);
      expect(hits.get(idB)).toBe(1);
      expect(hits.get(idA) ?? 0).toBe(0);
    } finally {
      await handle.dispose();
    }
  });

  it("keeps the 3d callback after the other sensor entity is destroyed", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      const hits = new Map<EntityId, number>();
      const Actor = defineActor(Prefab, () => {
        const id = useEntityId();
        useStaticBody();
        useSphereCollider({ radius: 0.5, sensor: true }).onEnter(() => {
          hits.set(id, (hits.get(id) ?? 0) + 1);
        });
      });
      await engine.use(Actor._plugin);
      const idA = engine.run(() => Actor._plugin.spawn());
      const idB = engine.run(() => Actor._plugin.spawn());
      engine.destroyEntity(idA);
      engine.inject("physics3d").createBody(engine.createEntity(), {
        colliders: [{ shape: { type: "sphere", radius: 0.5 }, colliderId: 0 }],
      });
      await advance(2, 1 / 60);
      expect(hits.get(idB)).toBe(1);
      expect(hits.get(idA) ?? 0).toBe(0);
    } finally {
      await handle.dispose();
    }
  });

  it("removes the 2d callback of the destroyed entity", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const calls: string[] = [];
      const Actor = defineActor(Prefab, () => {
        useStaticBody2d();
        const sensor = useSphereCollider2d({ radius: 0.5, sensor: true });
        sensor.onEnter(() => void calls.push("enter"));
        sensor.onExit(() => void calls.push("exit"));
      });
      await engine.use(Actor._plugin);
      const idA = engine.run(() => Actor._plugin.spawn());
      const physics = engine.inject("physics2d");
      const visitor = engine.createEntity();
      physics.addRigidBody(visitor, "dynamic", 0, 0, { gravityScale: 0 });
      physics.addBallCollider(visitor, 0.5);
      await advance(2, 1 / 60);
      const before = [...calls];
      engine.destroyEntity(idA);
      await advance(2, 1 / 60);
      expect(before).toEqual(["enter"]);
      expect(calls).toEqual(["enter"]);
    } finally {
      await handle.dispose();
    }
  });

  it("removes the 3d callback of the destroyed entity", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
    try {
      const { engine, advance } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      const calls: string[] = [];
      const Actor = defineActor(Prefab, () => {
        useStaticBody();
        const sensor = useSphereCollider({ radius: 0.5, sensor: true });
        sensor.onEnter(() => void calls.push("enter"));
        sensor.onExit(() => void calls.push("exit"));
      });
      await engine.use(Actor._plugin);
      const idA = engine.run(() => Actor._plugin.spawn());
      engine.inject("physics3d").createBody(engine.createEntity(), {
        colliders: [{ shape: { type: "sphere", radius: 0.5 }, colliderId: 0 }],
      });
      await advance(2, 1 / 60);
      const before = [...calls];
      engine.destroyEntity(idA);
      await advance(2, 1 / 60);
      expect(before).toEqual(["enter"]);
      expect(calls).toEqual(["enter"]);
    } finally {
      await handle.dispose();
    }
  });
});
