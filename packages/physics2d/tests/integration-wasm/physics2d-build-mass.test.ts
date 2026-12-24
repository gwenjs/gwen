/** The mass of a body built from a buffer of words, on the real WASM. An impulse reads it:
 * speed = impulse / mass. */
import { afterEach, describe, expect, it } from "vitest";

import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** Two boxes of 1 kg each at density 1, their centres 2 m apart. */
const boxes = (unit: number) => [-1, 1].map((x) => ({ a: 0.5 * unit, b: 0.5 * unit, x: x * unit }));

/** The speed an impulse gives the body of `slot` from rest. */
function speed({ wasm, state }: World, slot: number, impulse: number): number {
  wasm.physics_set_linear_velocity(slot, 0, 0);
  wasm.physics_apply_impulse(slot, impulse, 0);
  return state(slot)?.[3] ?? Number.NaN;
}

describe("physics2d mass of a built body through the real WASM", () => {
  it("mass 2 with two boxes weighs 2", async () => {
    const world = await openWorld(0);
    const { wasm } = world;
    const slots = Array.from({ length: 4 }, world.slot);
    const [removed = 0, disabled = 0, reshaped = 0, empty = 0] = slots;
    world.build([
      { slot: removed, pose: [0, 0], mass: 2, colliders: boxes(1) },
      { slot: disabled, pose: [0, 10], mass: 2, colliders: boxes(1) },
      { slot: reshaped, pose: [0, 20], mass: 2, colliders: boxes(1) },
      { slot: empty, pose: [0, 30], mass: 2 },
    ]);
    const speeds = () => slots.map((slot) => speed(world, slot, 2).toFixed(5));
    const one = ["1.00000", "1.00000", "1.00000", "1.00000"];
    // Before any step.
    expect(speeds()).toEqual(one);
    wasm.physics_remove_collider(removed, 0);
    wasm.physics_set_collider_enabled(disabled, 1, false);
    wasm.physics_set_collider_shape(reshaped, 1, 0, 2, 2);
    await world.advance(1);
    expect(speeds()).toEqual(one);

    // A ball hits the right box from below: the body turns.
    const [hit, ball] = [world.slot(), world.slot()];
    world.build([
      { slot: hit, pose: [0, 40], mass: 2, colliders: boxes(1) },
      { slot: ball, pose: [1.4, 38.5], mass: 1, vy: 5, colliders: [{ kind: 1, a: 0.25 }] },
    ]);
    await world.advance(60);
    expect(world.state(hit)?.[2]).toBeGreaterThan(0.1);

    // The mass is in kg: a length unit of 50 does not scale it.
    const wide = await openWorld(0, { ppm: 50 });
    const slot = wide.slot();
    wide.build([{ slot, mass: 2, colliders: boxes(50) }]);
    expect(speed(wide, slot, 2)).toBeCloseTo(1, 5);

    // `physics_add_rigid_body` still adds the mass to the colliders, from the first step.
    const added = await openWorld(0);
    const other = added.slot();
    const raw = added.wasm.physics_add_rigid_body(other, 0, 0, 1, 2, 1, 0, 0, 0, 0);
    const all = 0xffff_ffff;
    for (const x of [-1, 1]) {
      added.wasm.physics_add_box_collider(raw, 0.5, 0.5, 0, 0.5, 0, 1, all, all, x + 1, x, 0, 0);
    }
    await added.advance(1);
    expect(speed(added, other, 2)).toBeCloseTo(0.5, 5);
  });

  it("with no mass, density decides", async () => {
    for (const ppm of [1, 50]) {
      const world = await openWorld(0, { ppm });
      const slots = [world.slot(), world.slot()];
      const half = 0.5 * ppm;
      world.build(
        slots.map((slot, i) => ({
          slot,
          pose: [0, i * 10 * ppm] as const,
          colliders: [{ a: half, b: half, density: i === 0 ? 1 : 4 }],
        })),
      );
      const speeds = slots.map((slot) => speed(world, slot, 4).toFixed(5));
      expect(speeds, `length unit ${ppm}`).toEqual(["4.00000", "1.00000"]);
    }
  });
});
