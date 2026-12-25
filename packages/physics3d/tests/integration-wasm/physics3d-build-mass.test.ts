/** The mass of a body built from a buffer of words, on the real WASM. An impulse reads it:
 * speed = impulse / mass. */
import { afterEach, describe, expect, it } from "vitest";

import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** Two boxes of 1 kg each at density 1, their centres 2 m apart. */
const boxes = [-1, 1].map((x) => ({ a: 0.5, b: 0.5, c: 0.5, x }));

/** The speed an impulse gives the body of `slot` from rest. */
function speed({ wasm }: World, slot: number, impulse: number): number {
  wasm.physics3d_set_linear_velocity(slot, 0, 0, 0, 0);
  wasm.physics3d_apply_impulse(slot, impulse, 0, 0);
  return wasm.physics3d_get_linear_velocity(slot)[0] ?? Number.NaN;
}

describe("physics3d mass of a built body through the real WASM", () => {
  it("mass 2 with two boxes weighs 2", async () => {
    const world = await openWorld(0);
    const { wasm } = world;
    const [removed, empty] = [world.slot(), world.slot()];
    world.build([
      { slot: removed, pose: [0, 0, 0], mass: 2, colliders: boxes },
      { slot: empty, pose: [0, 10, 0], mass: 2 },
    ]);
    const speeds = () => [removed, empty].map((slot) => speed(world, slot, 2).toFixed(5));
    // Before any step.
    expect(speeds()).toEqual(["1.00000", "1.00000"]);
    wasm.physics3d_remove_collider(removed, 0);
    world.step(1);
    expect(speeds()).toEqual(["1.00000", "1.00000"]);

    // `physics3d_add_body` still adds the mass to the colliders.
    const added = await openWorld(0);
    const other = added.slot();
    added.wasm.physics3d_add_body(other, 0, 0, 0, 1, 2, 0, 0);
    const all = 0xffff_ffff;
    for (const [id, x] of [-1, 1].entries()) {
      added.wasm.physics3d_add_box_collider(
        other,
        0.5,
        0.5,
        0.5,
        x,
        0,
        0,
        false,
        0.5,
        0,
        all,
        all,
        id,
      );
    }
    added.step(1);
    expect(speed(added, other, 2)).toBeCloseTo(0.5, 5);
  });

  it("with no mass, density decides", async () => {
    const world = await openWorld(0);
    const slots = [world.slot(), world.slot()];
    world.build(
      slots.map((slot, i) => ({
        slot,
        pose: [0, i * 10, 0] as const,
        colliders: [{ a: 0.5, b: 0.5, c: 0.5, density: i === 0 ? 1 : 4 }],
      })),
    );
    expect(slots.map((slot) => speed(world, slot, 4).toFixed(5))).toEqual(["4.00000", "1.00000"]);
  });
});
