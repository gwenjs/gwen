/** `physics_collider_fits`: whether a solid overlaps one collider where it is. Real WASM. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex } from "@gwenjs/schema";

import "../../src/augment";
import * as names from "../../src/plugin/wasm-export-names";
import { disposeWorlds, openEngine, openWorld, thrown } from "../support/build-world";

afterEach(disposeWorlds);

/** The probe collider, and what stands 0.5 above the middle of a floor case. */
const PROBE = 1;

describe("collider fits", () => {
  it("only a solid overlap stops a fit", async () => {
    // The export has a list of its own, which the base lacks.
    expect(Object.keys(names)).toContain("PHYSICS2D_FIT_EXPORTS");
    const world = await openWorld(0);
    const { engine, wasm } = world;
    const physics = engine.inject("physics2d");
    let places = 0;
    /** A kinematic box of 1 by 1, its bottom `depth` under the top of its own floor. */
    const probe = (depth: number) => {
      const x = (places += 1) * 10;
      const floor = engine.createEntity();
      physics.addRigidBody(floor, "fixed", x, -0.5);
      physics.addBoxCollider(floor, 2, 0.5);
      const id = engine.createEntity();
      physics.addRigidBody(id, "kinematic", x, 0.5 - depth);
      physics.addBoxCollider(id, 0.5, 0.5, { colliderId: PROBE });
      return { slot: entityIndex(id), id, x };
    };
    /** A body of `kind` whose collider overlaps the top half of the probe at `x`. */
    const beside = (x: number, options: { isSensor?: boolean; oneWay?: boolean } = {}) => {
      const other = engine.createEntity();
      physics.addRigidBody(other, "fixed", x, 1.2);
      physics.addBoxCollider(other, 0.5, 0.5, { colliderId: 9, ...options });
      return other;
    };
    const rests = probe(0);
    const shallow = probe(0.008);
    const deep = probe(0.012);
    const sensed = probe(0);
    beside(sensed.x, { isSensor: true });
    const ledge = probe(0);
    beside(ledge.x, { oneWay: true });
    const own = probe(0);
    physics.addBoxCollider(own.id, 0.5, 0.5, { colliderId: 2 });
    const left = probe(0);
    const wall = entityIndex(beside(left.x));
    // The wall is in group 2, and neither lists the other: one side would be enough.
    wasm.physics_set_collider_groups(wall, 9, 2, ~1 >>> 0);
    wasm.physics_set_collider_groups(left.slot, PROBE, 1, ~2 >>> 0);
    const floorOfLeft = probe(0);
    const blocked = probe(0);
    beside(blocked.x);
    const off = probe(0);
    beside(off.x);
    const gone = probe(0);
    wasm.physics_set_collider_enabled(entityIndex(beside(gone.x)), 9, false);
    await world.advance(1);
    wasm.physics_set_collider_enabled(off.slot, PROBE, false);

    const fits = (of: { slot: number }) => wasm.physics_collider_fits(of.slot, PROBE);
    expect({
      rests: fits(rests),
      shallow: fits(shallow),
      deep: fits(deep),
      sensor: fits(sensed),
      oneWay: fits(ledge),
      ownBody: fits(own),
      leftGroup: fits(left),
      onAFloor: fits(floorOfLeft),
      solid: fits(blocked),
      solidWhileOff: fits(off),
      solidThatIsOff: fits(gone),
    }).toEqual({
      rests: true,
      shallow: true,
      deep: false,
      sensor: true,
      oneWay: true,
      ownBody: true,
      leftGroup: true,
      onAFloor: true,
      solid: false,
      solidWhileOff: false,
      solidThatIsOff: true,
    });
    expect(thrown(() => wasm.physics_collider_fits(900, PROBE))).toMatchObject({
      code: "PHYSICS2D:BODY_NOT_FOUND",
    });
    expect(thrown(() => wasm.physics_collider_fits(rests.slot, 77))).toMatchObject({
      code: "PHYSICS2D:COLLIDER_NOT_FOUND",
    });
    const bare = (await openEngine()).wasm;
    expect(thrown(() => bare.physics_collider_fits(0, PROBE))).toMatchObject({
      code: "PHYSICS2D:NOT_INITIALIZED",
    });

    // The 0.01 is in metres: 1 unit with 100 units to the metre.
    const wide = await openWorld(0, { ppm: 100 });
    const service = wide.engine.inject("physics2d");
    const sunk = [0.8, 1.2].map((depth, k) => {
      const [floor, id] = [wide.engine.createEntity(), wide.engine.createEntity()];
      service.addRigidBody(floor, "fixed", k * 1000, -50);
      service.addBoxCollider(floor, 200, 50);
      service.addRigidBody(id, "kinematic", k * 1000, 50 - depth);
      service.addBoxCollider(id, 50, 50, { colliderId: PROBE });
      return entityIndex(id);
    });
    await wide.advance(1);
    expect(sunk.map((slot) => wide.wasm.physics_collider_fits(slot, PROBE))).toEqual([true, false]);
  });
});
