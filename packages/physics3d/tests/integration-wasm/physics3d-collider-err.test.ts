/**
 * What the live collider setters refuse, and what they leave alone, on the real WASM: an unknown
 * target, a material that is not finite, another engine, and a value the collider has already.
 */
import { afterEach, describe, expect, it } from "vitest";

import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { disposeWorlds, openEngine, openWorld, thrown, type World } from "../support/build-world";
import { ALL, openRest } from "../support/collider-world";

const MATERIAL = "physics3d_set_collider_material";
const SETTERS = [
  MATERIAL,
  "physics3d_set_collider_groups",
  "physics3d_set_collider_enabled",
  "physics3d_set_collider_sensor",
];

afterEach(disposeWorlds);

/** Each setter once, on collider `id` of `slot`, with a value a new box does not have. */
function calls(wasm: World["wasm"], slot: number, id: number): (() => void)[] {
  return [
    () => wasm.physics3d_set_collider_material(slot, id, 0, 0),
    () => wasm.physics3d_set_collider_groups(slot, id, ALL, 0),
    () => wasm.physics3d_set_collider_enabled(slot, id, false),
    () => wasm.physics3d_set_collider_sensor(slot, id, true),
  ];
}

/** A box asleep on the ground, held against a sideways gravity by its friction alone. */
function openHeld() {
  const body = [{ a: 0.5, b: 0.5, c: 0.5, friction: 1 }];
  const at = { target: "body", asleep: true } as const;
  return openRest({ ...at, gravityX: 2, body, ground: { friction: 0 } });
}

describe("physics3d live collider setters, refusals and limits", () => {
  it("missing target", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toEqual(expect.arrayContaining(SETTERS));
    const scene = await openHeld();
    const before = scene.world.state(scene.body);
    for (const [slot, id] of [
      [scene.body, 7],
      [200, 0],
    ] as const) {
      for (const call of calls(scene.wasm, slot, id)) {
        expect(thrown(call)).toMatchObject({
          code: "PHYSICS3D:COLLIDER_NOT_FOUND",
          message: `no collider ${id} is registered for slot ${slot}`,
        });
      }
    }
    expect(scene.step(30)).toEqual([]);
    expect([scene.asleep(), scene.world.state(scene.body)]).toEqual([true, before]);

    const bare = await openEngine();
    for (const call of calls(bare.wasm, 0, 0)) {
      expect(thrown(call)).toMatchObject({ code: "PHYSICS3D:NOT_INITIALIZED" });
    }
  });

  it("not finite", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(MATERIAL);
    const scene = await openHeld();
    const before = scene.world.state(scene.body);
    // The known collider, then an unknown one: the value is refused before the lookup.
    for (const id of [0, 7]) {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        for (const [friction, restitution] of [
          [bad, 0],
          [0, bad],
        ] as const) {
          const call = () =>
            scene.wasm.physics3d_set_collider_material(scene.body, id, friction, restitution);
          expect(thrown(call)).toMatchObject({ code: "PHYSICS3D:INVALID_COLLIDER" });
        }
      }
    }
    expect(scene.step(30)).toEqual([]);
    expect([scene.asleep(), scene.world.state(scene.body)]).toEqual([true, before]);
  });

  it("built bodies", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toEqual(expect.arrayContaining(SETTERS));
    const world = await openWorld();
    world.floor();
    const slot = world.slot();
    const colliders = [-1, 1].map((x) => ({ a: 0.5, b: 0.5, c: 0.5, x }));
    world.build([{ slot, mass: 1, pose: [0, 0.5, 0], fixedRotation: true, colliders }]);
    world.step(30);
    for (const id of [0, 1]) {
      expect(calls(world.wasm, slot, id).map(thrown)).toEqual(Array(4).fill(undefined));
    }
    const missing = thrown(() => world.wasm.physics3d_set_collider_sensor(slot, 2, true));
    expect(missing).toMatchObject({ code: "PHYSICS3D:COLLIDER_NOT_FOUND" });
    world.wasm.physics3d_wake_all();
    world.step(60);
    expect(world.y(slot)).toBeLessThan(-1);
  });

  it("two engines", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toEqual(expect.arrayContaining(SETTERS));
    for (const index of [0, 1, 2, 3]) {
      const [changed, kept] = [await openHeld(), await openHeld()];
      expect(kept.body).toBe(changed.body);
      calls(changed.wasm, changed.body, 0)[index]?.();
      changed.step(60);
      kept.step(60);
      const moved = index === 0 ? changed.vx() > 1.5 : changed.y() < -1;
      expect(moved).toBe(true);
      expect([kept.asleep(), kept.x(), kept.y()]).toEqual([
        true,
        expect.closeTo(0, 2),
        expect.closeTo(0.5, 1),
      ]);
    }
  });

  it("same value", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toEqual(expect.arrayContaining(SETTERS));
    // Collider 1 starts away from the defaults, collider 0 holds the body with the defaults.
    const pair = [-1, 1].map((x) => ({ a: 0.5, b: 0.5, c: 0.5, x }));
    for (const target of ["body", "ground"] as const) {
      const scene = await openRest({ target, asleep: false, body: pair });
      const { wasm, body } = scene;
      wasm.physics3d_set_collider_material(body, 1, 0.25, 0.75);
      wasm.physics3d_set_collider_groups(body, 1, 2, 4);
      wasm.physics3d_set_collider_sensor(body, 1, true);
      wasm.physics3d_set_collider_enabled(body, 1, false);
      scene.step(240);
      expect(scene.asleep()).toBe(true);
      const before = scene.world.state(body);

      wasm.physics3d_set_collider_material(body, 1, 0.25, 0.75);
      wasm.physics3d_set_collider_groups(body, 1, 2, 4);
      wasm.physics3d_set_collider_sensor(body, 1, true);
      wasm.physics3d_set_collider_enabled(body, 1, false);
      // Collider 0 of the target, with the values it was built with.
      const restitution = 0;
      wasm.physics3d_set_collider_material(scene.slot, 0, 0.5, restitution);
      wasm.physics3d_set_collider_groups(scene.slot, 0, ALL, ALL);
      wasm.physics3d_set_collider_sensor(scene.slot, 0, false);
      wasm.physics3d_set_collider_enabled(scene.slot, 0, true);
      expect(scene.step(1)).toEqual([]);
      expect([scene.asleep(), scene.world.state(body)]).toEqual([true, before]);
    }
  });
});
