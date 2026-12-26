import { describe, expect, it } from "vitest";

import type { EntityId } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "@gwenjs/physics3d";
import { Physics3DPlugin } from "@gwenjs/physics3d";
import { onAnyContact as onContact3d } from "@gwenjs/physics3d";
import type { Physics3DAPI, Physics3DColliderOptions } from "@gwenjs/physics3d";
import type { Physics2DAPI } from "@gwenjs/physics2d";
import "@gwenjs/physics2d";
import { Physics2DPlugin } from "@gwenjs/physics2d";
import { onAnyContact as onContact2d } from "@gwenjs/physics2d";
import { useEngine } from "#gwen/core";

declare module "@gwenjs/schema" {
  interface GwenProvides {
    physics2d: Physics2DAPI;
    physics3d: Physics3DAPI;
  }
}

const OVERLAP_BOX: Physics3DColliderOptions = {
  shape: { type: "box", halfX: 0.5, halfY: 0.5, halfZ: 0.5 },
  colliderId: 0,
};

function assertNoDom(): void {
  expect(typeof window).toBe("undefined");
  expect(typeof document).toBe("undefined");
}

function instantiate3d(
  engine: RealEngineHandle["engine"],
  entityId: EntityId,
  position: { x: number; y: number; z: number },
): void {
  engine.inject("physics3d").createBody(entityId, {
    kind: "dynamic",
    initialPosition: position,
    colliders: [OVERLAP_BOX],
  });
}

describe("p59 two engines", () => {
  it("isolates physics2d contacts and leaves B alive after A stops", async () => {
    assertNoDom();
    const handleA = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
    const handleB = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
    try {
      const { engine: a, advance: advanceA } = handleA;
      const { engine: b, advance: advanceB } = handleB;
      await a.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      await b.use(Physics2DPlugin({ gravity: { x: 0, y: 0 } }));
      const physicsA = a.inject("physics2d");
      const physicsB = b.inject("physics2d");

      let contactsA = 0;
      let contactsB = 0;
      let hookEngineA = 0;
      let hookEngineB = 0;
      const leftA = a.createEntity();
      const rightA = a.createEntity();
      a.run(() => {
        onContact2d((one, two) => {
          if (one !== leftA && two !== leftA) return;
          contactsA += 1;
          if (useEngine() === a) hookEngineA += 1;
        });
      });
      const seenA = new Set<EntityId>();
      const seenB = new Set<EntityId>();
      a.hooks.hook("physics:collision", (contacts) => {
        if (useEngine() === a) hookEngineA += 1;
        for (const contact of contacts) seenA.add(contact.entityA).add(contact.entityB);
      });
      const leftB = b.createEntity();
      const rightB = b.createEntity();
      b.run(() => {
        onContact2d((one, two) => {
          if (one !== leftB && two !== leftB) return;
          contactsB += 1;
          if (useEngine() === b) hookEngineB += 1;
        });
      });
      b.hooks.hook("physics:collision", (contacts) => {
        if (useEngine() === b) hookEngineB += 1;
        for (const contact of contacts) seenB.add(contact.entityA).add(contact.entityB);
      });

      physicsA.addRigidBody(leftA, "dynamic", 0, 0);
      physicsA.addBoxCollider(leftA, 0.5, 0.5);
      physicsA.addRigidBody(rightA, "dynamic", 0.2, 0);
      physicsA.addBoxCollider(rightA, 0.5, 0.5);
      physicsB.addRigidBody(leftB, "dynamic", 0, 0);
      physicsB.addBoxCollider(leftB, 0.5, 0.5);
      physicsB.addRigidBody(rightB, "dynamic", 50, 0);
      physicsB.addBoxCollider(rightB, 0.5, 0.5);
      // B collides too, with entities A never created: a shared buffer would leak them to A.
      const farB = b.createEntity();
      const farRightB = b.createEntity();
      physicsB.addRigidBody(farB, "dynamic", 100, 0);
      physicsB.addBoxCollider(farB, 0.5, 0.5);
      physicsB.addRigidBody(farRightB, "dynamic", 100.2, 0);
      physicsB.addBoxCollider(farRightB, 0.5, 0.5);

      await Promise.all([advanceA(5, 1 / 60), advanceB(5, 1 / 60)]);

      expect(contactsA).toBeGreaterThan(0);
      expect(hookEngineA).toBeGreaterThan(0);
      expect(contactsB).toBe(0);
      expect(hookEngineB).toBeGreaterThan(0);
      expect([...seenA].sort()).toEqual([leftA, rightA].sort());
      expect([...seenB].sort()).toEqual([farB, farRightB].sort());

      await handleA.dispose();

      const nearB = b.createEntity();
      const nearRight = b.createEntity();
      physicsB.addRigidBody(nearB, "dynamic", 0, 0);
      physicsB.addBoxCollider(nearB, 0.5, 0.5);
      physicsB.addRigidBody(nearRight, "dynamic", 0.2, 0);
      physicsB.addBoxCollider(nearRight, 0.5, 0.5);
      b.run(() => {
        onContact2d((one, two) => {
          if (one === nearB || two === nearB) contactsB += 1;
        });
      });
      await advanceB(5, 1 / 60);
      expect(contactsB).toBeGreaterThan(0);
      expect(b.state).not.toBe("faulted");
    } finally {
      await handleA.dispose();
      await handleB.dispose();
    }
  });

  it("isolates physics3d contacts and leaves B alive after A stops", async () => {
    assertNoDom();
    const handleA = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    const handleB = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    try {
      const { engine: a, advance: advanceA } = handleA;
      const { engine: b, advance: advanceB } = handleB;
      await a.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));
      await b.use(Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } }));

      let contactsA = 0;
      let contactsB = 0;
      let hookEngineA = 0;
      let wrongEngine = 0;
      a.run(() => {
        onContact3d(() => {
          contactsA += 1;
          if (useEngine() === a) hookEngineA += 1;
          else wrongEngine += 1;
        });
      });
      b.run(() => {
        onContact3d(() => {
          contactsB += 1;
          if (useEngine() !== b) wrongEngine += 1;
        });
      });
      a.hooks.hook("physics:collision", () => {
        if (useEngine() === a) hookEngineA += 1;
        else wrongEngine += 1;
      });
      b.hooks.hook("physics:collision", () => {
        contactsB += 1;
        if (useEngine() !== b) wrongEngine += 1;
      });

      const leftA = a.createEntity();
      const rightA = a.createEntity();
      instantiate3d(a, leftA, { x: 0, y: 0, z: 0 });
      instantiate3d(a, rightA, { x: 0.2, y: 0, z: 0 });
      const leftB = b.createEntity();
      const rightB = b.createEntity();
      instantiate3d(b, leftB, { x: 0, y: 0, z: 0 });
      instantiate3d(b, rightB, { x: 50, y: 0, z: 0 });

      await Promise.all([advanceA(5, 1 / 60), advanceB(5, 1 / 60)]);

      expect(contactsA).toBeGreaterThan(0);
      expect(hookEngineA).toBeGreaterThan(contactsA);
      expect(contactsB).toBe(0);

      await handleA.dispose();

      const nearB = b.createEntity();
      const nearRight = b.createEntity();
      instantiate3d(b, nearB, { x: 0, y: 0, z: 0 });
      instantiate3d(b, nearRight, { x: 0.2, y: 0, z: 0 });
      await advanceB(5, 1 / 60);
      expect(contactsB).toBeGreaterThan(0);
      expect(wrongEngine).toBe(0);
      expect(b.state).not.toBe("faulted");
    } finally {
      await handleA.dispose();
      await handleB.dispose();
    }
  });
});
