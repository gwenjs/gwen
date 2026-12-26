/**
 * Bulk-operation behaviour: body creation at frame-sized counts. Wall-clock
 * budgets for bulk operations live in `bench/timing-gate.test.ts`.
 */
import { describe, it, expect, afterEach } from "vitest";
import type { EntityId } from "@gwenjs/schema";
import { useDynamicBody } from "../src/composables/use-dynamic-body.js";
import { closeWorlds, openWorld } from "./composables/g3-world";

describe("physics3d bulk operations", () => {
  afterEach(closeWorlds);

  it("creates 500 dynamic bodies, one physics body each", async () => {
    const world = await openWorld({ maxEntities: 1024 });
    const ids: EntityId[] = [];
    for (let i = 0; i < 500; i++) {
      ids.push(world.spawn(() => useDynamicBody()).id);
    }
    expect(new Set(ids).size).toBe(500);
    expect(world.physics.getBodyCount()).toBe(500);
    for (const id of ids) expect(world.physics.hasBody(id)).toBe(true);
  });
});
