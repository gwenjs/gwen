/**
 * onContact() inside a real defineActor factory, with no entityId argument.
 */
import { describe, it, expect } from "vitest";
import { defineComponent } from "#gwen/core";
import { Types } from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { defineActor, definePrefab } from "#gwen/actor";
import { onContact, _dispatchContactEvent } from "../../src/composables/on-contact.js";
import type { CollisionContact } from "../../src/types/index.js";

const Position = defineComponent({
  name: "OnContactActorPos",
  schema: { x: Types.f32 },
});
const Prefab = definePrefab([{ def: Position, defaults: { x: 0 } }]);

describe("onContact inside defineActor", () => {
  it("delivers the contact to the spawned actor", async () => {
    const engine = await createEngine();
    let received: bigint | null = null;
    const Actor = defineActor(Prefab, () => {
      try {
        onContact((event) => {
          received = event.entityA;
        });
      } catch {
        received = null;
      }
    });
    try {
      await engine.use(Actor._plugin);
      const id = engine.run(() => Actor._plugin.spawn());
      const event: CollisionContact = {
        entityA: id,
        entityB: id + 1n,
        started: true,
      };
      engine.run(() => {
        _dispatchContactEvent(event);
      });
      expect(received).toBe(id);
    } finally {
      await engine.stop();
    }
  });
});
