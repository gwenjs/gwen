/**
 * One-way platforms on the real WASM: a body passes a flagged collider from below, along the
 * local +Y of the platform, and stands on it from above.
 */
import { afterEach, describe, expect, it } from "vitest";

import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import type { Body } from "../support/body-record";
import { disposeWorlds, openWorld, type World } from "../support/build-world";
import { ALL } from "../support/collider-world";

/** One-way needs no new name: the shape setter of the same change says the WASM holds it. */
const SHAPE = "physics3d_set_collider_shape";
const ONE_WAY = 2;
const PLATE = { a: 2, b: 0.1, c: 2 };
const CORNERS = [-2, 0, -2, 2, 0, -2, 2, 0, 2, -2, 0, 2];
const TRIANGLES = [0, 2, 1, 0, 3, 2];

type Vec = readonly [number, number, number];
type Turn = readonly [number, number, number, number];
type By = "record" | "box" | "sphere" | "capsule";

afterEach(disposeWorlds);

/** A ball of radius 0.25 and mass 1. */
function ball(world: World, pose: Vec, [vx, vy, vz]: Vec, rotation?: Turn): number {
  const slot = world.slot();
  const colliders = [{ kind: 1, a: 0.25 }];
  const body: Body = { slot, mass: 1, pose, vx, vy, vz, fixedRotation: true, colliders };
  world.build([rotation ? { ...body, rotation } : body]);
  return slot;
}

/** A fixed body at `x` with one collider of id 0, built by `by`. `oneWay` absent: no argument. */
function platform(world: World, x: number, by: By, oneWay?: number): number {
  const { wasm } = world;
  const slot = world.slot();
  if (by === "record") {
    const colliders = [{ ...PLATE, flags: oneWay ? ONE_WAY : 0 }];
    world.build([{ slot, kind: 0, pose: [x, 0, 0], colliders }]);
    return slot;
  }
  world.build([{ slot, kind: 0, pose: [x, 0, 0] }]);
  const rest = [0, 0, 0, false, 0.5, 0, ALL, ALL, 0, oneWay] as const;
  if (by === "box") wasm.physics3d_add_box_collider(slot, PLATE.a, PLATE.b, PLATE.c, ...rest);
  else if (by === "sphere") wasm.physics3d_add_sphere_collider(slot, 1, ...rest);
  else wasm.physics3d_add_capsule_collider(slot, 0.5, 0.5, ...rest);
  return slot;
}

/** The highest point of each body over `frames` steps. */
function peaks(world: World, slots: readonly number[], frames: number): number[] {
  const high = slots.map((slot) => world.y(slot));
  for (let frame = 0; frame < frames; frame += 1) {
    world.step(1);
    slots.forEach((slot, at) => (high[at] = Math.max(high[at] ?? 0, world.y(slot))));
  }
  return high;
}

const turned = (axis: "x" | "z", angle: number): Turn => {
  const [s, c] = [Math.sin(angle / 2), Math.cos(angle / 2)];
  return axis === "x" ? [s, 0, 0, c] : [0, 0, s, c];
};

/** The local +Y of a body turned by `angle` about `axis`, and an axis across it. */
const frame = (axis: "x" | "z", angle: number): { up: Vec; across: Vec } =>
  axis === "x"
    ? { up: [0, Math.cos(angle), Math.sin(angle)], across: [10, 0, 0] }
    : { up: [-Math.sin(angle), Math.cos(angle), 0], across: [0, 0, 10] };

describe("physics3d one-way platforms through the real WASM", () => {
  it("a body crosses a one-way platform from below and stands on it from above", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    // How the platform is built, then its half height along Y.
    for (const [by, half] of [
      ["record", 0.1],
      ["box", 0.1],
      ["sphere", 1],
      ["capsule", 1],
    ] as const) {
      const world = await openWorld();
      // One-way, then a call without the argument, then the argument at 0.
      const flags = [1, undefined, 0];
      const slots = flags.map((flag, at) => {
        const x = 8 * at;
        platform(world, x, by, flag);
        return ball(world, [x, -2, 0], [0, 10, 0]);
      });
      const [through = 0, ...stopped] = peaks(world, slots, 180);
      expect(through).toBeGreaterThan(half + 1);
      expect(world.y(slots[0] ?? 0)).toBeCloseTo(half + 0.25, 1);
      for (const peak of stopped) expect(peak).toBeLessThan(-half - 0.2);
    }
  });

  it("the solid side turns", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    const quarter = Math.PI / 2;
    const platforms = [
      ["z", 0],
      ["z", 0.5],
      ["z", quarter],
      ["x", 0.5],
      ["x", quarter],
    ] as const;
    /** Which side of the event the platform was, over every case: the body is turned in each. */
    const sides = new Set<string>();
    for (const [axis, angle] of platforms) {
      for (const bodyTurn of [turned("z", quarter), turned("x", quarter)]) {
        for (const platformFirst of [true, false]) {
          const world = await openWorld(0);
          const { up, across } = frame(axis, angle);
          const along = (scale: number, from: Vec): Vec => [
            from[0] + scale * up[0],
            from[1] + scale * up[1],
            from[2] + scale * up[2],
          ];
          const origins = [[0, 0, 0], across] as const;
          const plates = () =>
            origins.map((pose) => {
              const slot = world.slot();
              const colliders = [{ ...PLATE, flags: ONE_WAY }];
              const rotation = turned(axis, angle);
              world.build([{ slot, kind: 0, pose, rotation, colliders }]);
              return slot;
            });
          // One ball from the solid side, one from the other.
          const balls = () =>
            origins.map((origin, at) => {
              const start = at === 0 ? 1.5 : -1.5;
              const speed = at === 0 ? -3 : 3;
              return ball(world, along(start, origin), along(speed, [0, 0, 0]), bodyTurn);
            });
          let slots: number[];
          let plate: number[];
          if (platformFirst) {
            plate = plates();
            slots = balls();
          } else {
            slots = balls();
            plate = plates();
          }
          const events = world.step(60);
          for (const event of events) {
            if (event.slotA === plate[0]) sides.add("first");
            if (event.slotB === plate[0]) sides.add("second");
          }
          // The height and the speed of each ball along the platform's local +Y.
          const read = slots.map((slot, at) => {
            const [x = 0, y = 0, z = 0, , , , , vx = 0, vy = 0, vz = 0] = world.state(slot) ?? [];
            const [ox, oy, oz] = origins[at] ?? [0, 0, 0];
            return {
              height: (x - ox) * up[0] + (y - oy) * up[1] + (z - oz) * up[2],
              speed: vx * up[0] + vy * up[1] + vz * up[2],
            };
          });
          const [stopped, crossed] = read;
          expect(stopped?.height).toBeCloseTo(0.35, 1);
          expect(stopped?.speed).toBeCloseTo(0, 1);
          expect(crossed?.height).toBeCloseTo(1.5, 1);
          expect(crossed?.speed).toBeCloseTo(3, 1);
        }
      }
    }
    expect([...sides].sort()).toEqual(["first", "second"]);
  });

  it("the sibling stays solid", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    for (const by of ["record", "box"] as const) {
      const world = await openWorld(0);
      const { wasm } = world;
      const slot = world.slot();
      const plate = { a: 1, b: 0.1, c: 1 };
      if (by === "record") {
        const colliders = [
          { ...plate, x: -3, flags: ONE_WAY },
          { ...plate, x: 3 },
        ];
        world.build([{ slot, kind: 0, pose: [0, 0, 0], colliders }]);
      } else {
        world.build([{ slot, kind: 0, pose: [0, 0, 0] }]);
        wasm.physics3d_add_box_collider(slot, 1, 0.1, 1, -3, 0, 0, false, 0.5, 0, ALL, ALL, 0, 1);
        wasm.physics3d_add_box_collider(slot, 1, 0.1, 1, 3, 0, 0, false, 0.5, 0, ALL, ALL, 1);
      }
      const slots = [-3, 3].map((x) => ball(world, [x, -2, 0], [0, 5, 0]));
      const [through = 0, stopped = 0] = peaks(world, slots, 60);
      expect(through).toBeGreaterThan(2);
      expect(stopped).toBeLessThan(-0.3);
    }
  });

  it("a freed key is solid", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SHAPE);
    for (const by of ["collider", "body", "rebuild"] as const) {
      const world = await openWorld(0);
      const { wasm } = world;
      const slot = platform(world, 0, "record", 1);
      const cross = () => {
        const moving = ball(world, [0, -2, 0], [0, 5, 0]);
        const [peak = 0] = peaks(world, [moving], 60);
        wasm.physics3d_remove_body(moving);
        return peak;
      };
      expect(cross()).toBeGreaterThan(2);
      // The next collider under slot and id 0 is made without the flag.
      if (by === "collider") {
        wasm.physics3d_remove_collider(slot, 0);
        wasm.physics3d_add_box_collider(slot, 2, 0.1, 2, 0, 0, 0, false, 0.5, 0, ALL, ALL, 0);
      } else if (by === "body") {
        wasm.physics3d_remove_body(slot);
        world.build([{ slot, kind: 0, pose: [0, 0, 0], colliders: [PLATE] }]);
      } else {
        const corners = new Float32Array(CORNERS);
        const triangles = new Uint32Array(TRIANGLES);
        wasm.physics3d_rebuild_mesh_collider(
          slot,
          0,
          corners,
          triangles,
          0,
          0,
          0,
          false,
          0.5,
          0,
          ALL,
          ALL,
        );
      }
      expect(cross()).toBeLessThan(-0.2);
    }
  });
});
