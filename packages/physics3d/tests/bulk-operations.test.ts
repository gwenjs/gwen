/**
 * Bulk-operation behaviour: body creation and contact dispatch at
 * frame-sized counts. Wall-clock budgets for the same operations
 * live in `bench/timing-gate.test.ts`.
 */
import { describe, it, expect, afterEach } from "vitest";
import { createEntityId, type EntityId } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { useDynamicBody } from "../src/composables/use-dynamic-body.js";
import {
  onContact,
  _dispatchContactEvent,
  _clearContactCallbacks,
} from "../src/composables/on-contact.js";
import type { CollisionContact } from "../src/types/events.js";
import { closeWorlds, openWorld } from "./composables/g3-world";

describe("physics3d bulk operations", () => {
  afterEach(closeWorlds);

  it("creates 500 dynamic bodies, one physics body each", async () => {
    const world = await openWorld({ maxEntities: 1024 });
    const ids: EntityId[] = [];
    for (let i = 0; i < 500; i++) {
      ids.push(world.spawn(() => useDynamicBody()).id);
    }
    const created = world.callsOf("createBody");
    expect(created).toHaveLength(500);
    expect(new Set(created.map((call) => call.entityId)).size).toBe(500);
    expect(world.physics.getBodyCount()).toBe(500);
    for (const id of ids) expect(world.physics.hasBody(id)).toBe(true);
  });

  it("delivers 500 contact dispatches in one frame to the callback", async () => {
    const engine = await createEngine();
    engine.activate();
    try {
      _clearContactCallbacks();
      let calls = 0;
      let last: CollisionContact | undefined;
      onContact((contact) => {
        calls += 1;
        last = contact;
      });

      const event: CollisionContact = {
        entityA: createEntityId(1, 0),
        entityB: createEntityId(2, 0),
        started: true,
      };

      for (let i = 0; i < 500; i++) {
        _dispatchContactEvent(event);
      }

      expect(calls).toBe(500);
      expect(last).toBe(event);
      _clearContactCallbacks();
    } finally {
      engine.deactivate();
      await engine.stop();
    }
  });
});
