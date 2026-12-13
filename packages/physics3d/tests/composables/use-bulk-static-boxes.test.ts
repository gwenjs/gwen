import { describe, it, expect, afterEach } from "vitest";
import { useBulkStaticBoxes } from "../../src/composables/use-bulk-static-boxes.js";
import { closeWorlds, openWorld } from "./g3-world";

const LAYERS = { ground: 0, player: 1, enemy: 2 };

describe("useBulkStaticBoxes", () => {
  const positions = new Float32Array([0, 0, 0, 5, 0, 0]);
  const halfExtents = new Float32Array([0.5, 0.5, 0.5]);

  afterEach(closeWorlds);

  it("calls physics3d.bulkSpawnStaticBoxes with correct options", async () => {
    const world = await openWorld();
    world.engine.run(() => useBulkStaticBoxes({ positions, halfExtents }));
    const [call] = world.callsOf("bulkSpawnStaticBoxes");
    expect(call?.options.positions).toBe(positions);
    expect(call?.options.halfExtents).toBe(halfExtents);
  });

  it("returns the BulkStaticBoxesResult from the service", async () => {
    const world = await openWorld();
    const result = world.engine.run(() => useBulkStaticBoxes({ positions, halfExtents }));
    const [call] = world.callsOf("bulkSpawnStaticBoxes");
    expect(result).toBe(call?.result);
    expect(result.count).toBe(2);
    expect(result.entityIds).toHaveLength(2);
    for (const id of result.entityIds) expect(world.physics.hasBody(id)).toBe(true);
  });

  it("forwards friction and restitution to the service", async () => {
    const world = await openWorld();
    world.engine.run(() =>
      useBulkStaticBoxes({ positions, halfExtents, friction: 0.9, restitution: 0.2 }),
    );
    const [call] = world.callsOf("bulkSpawnStaticBoxes");
    expect(call?.options).toMatchObject({ friction: 0.9, restitution: 0.2 });
  });

  it("forwards layers and mask to the service", async () => {
    const world = await openWorld({ layers: LAYERS });
    world.engine.run(() =>
      useBulkStaticBoxes({
        positions,
        halfExtents,
        layer: ["ground"],
        mask: ["player", "enemy"],
      }),
    );
    const [call] = world.callsOf("bulkSpawnStaticBoxes");
    expect(call?.options).toMatchObject({ layer: ["ground"], mask: ["player", "enemy"] });
  });
});
