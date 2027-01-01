/** `physics_set_collider_offset`: a live collider moves on its body. Real WASM, 60 Hz. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex } from "@gwenjs/schema";

import "../../src/augment";
import * as names from "../../src/plugin/wasm-export-names";
import { disposeWorlds, openEngine, openWorld, thrown } from "../support/build-world";

afterEach(disposeWorlds);

const ID = 1;

describe("collider offset", () => {
  it("a new offset holds at the next step and NaN is refused", async () => {
    // The export has a list of its own, which the base lacks.
    expect(Object.keys(names)).toContain("PHYSICS2D_FIT_EXPORTS");
    const world = await openWorld();
    const { engine, wasm } = world;
    const physics = engine.inject("physics2d");
    const add = (kind: "fixed" | "dynamic", x: number, y: number, hw: number, hh: number) => {
      const id = engine.createEntity();
      physics.addRigidBody(id, kind, x, y);
      physics.addBoxCollider(id, hw, hh, { colliderId: ID });
      return id;
    };
    const wall = add("fixed", 0, 10, 0.5, 0.5);
    const slot = entityIndex(wall);
    // A wide box at rest on a thin pillar under its middle.
    add("fixed", 20, -0.5, 0.1, 0.5);
    const plank = entityIndex(add("dynamic", 20, 0.25, 1, 0.25));
    await world.advance(10);
    const at = (x: number) => physics.queryRect(x, 10, 0.1, 0.1).map(entityIndex);
    expect([at(0), at(5)]).toEqual([[slot], []]);
    expect(Math.abs(world.state(plank)?.[2] ?? Number.NaN)).toBeLessThan(0.01);

    wasm.physics_set_collider_offset(slot, ID, 5, 0);
    await world.advance(1);
    expect([at(0), at(5)]).toEqual([[], [slot]]);

    for (const [x, y] of [
      [Number.NaN, 0],
      [0, Number.POSITIVE_INFINITY],
    ] as const) {
      // Refused before the lookup: a body that is not there too.
      for (const of of [slot, 900]) {
        expect(thrown(() => wasm.physics_set_collider_offset(of, ID, x, y))).toMatchObject({
          code: "PHYSICS2D:INVALID_COLLIDER",
        });
      }
    }
    expect(thrown(() => wasm.physics_set_collider_offset(900, ID, 0, 0))).toMatchObject({
      code: "PHYSICS2D:BODY_NOT_FOUND",
    });
    expect(thrown(() => wasm.physics_set_collider_offset(slot, 77, 0, 0))).toMatchObject({
      code: "PHYSICS2D:COLLIDER_NOT_FOUND",
    });
    await world.advance(1);
    expect([at(0), at(5)]).toEqual([[], [slot]]);

    // The centre of mass goes with the collider: 0.8 from the pillar, the box tips.
    wasm.physics_set_collider_offset(plank, ID, 0.8, 0);
    await world.advance(60);
    expect(Math.abs(world.state(plank)?.[2] ?? Number.NaN)).toBeGreaterThan(0.3);

    // Without a world, that comes first: before the NaN too.
    const bare = (await openEngine()).wasm;
    expect(thrown(() => bare.physics_set_collider_offset(0, ID, Number.NaN, 0))).toMatchObject({
      code: "PHYSICS2D:NOT_INITIALIZED",
    });
  });
});
