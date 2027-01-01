/** The pair list of `physics_move_character`: one entry per pair of colliders. Real WASM. */
import { afterEach, describe, expect, it } from "vitest";
import { entityIndex, type EntityId } from "@gwenjs/schema";

import "../../src/augment";
import * as names from "../../src/plugin/wasm-export-names";
import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

const DT = 1 / 60;
const CHUNK = 0x8000_0001;
/** Word 6: the list of the bodies, the list of the pairs. */
const [BODIES, PAIRS] = [2, 4];
const [TOP, BOTTOM, LEFT, RIGHT] = [1, 2, 3, 4];

/** The 11 words of one pair, at `at`. */
function pair(memory: WebAssembly.Memory, at: number) {
  const words = new Uint32Array(memory.buffer, at, 11);
  const floats = new Float32Array(memory.buffer, at, 11);
  return {
    slot: words[0],
    collider: words[1],
    own: words[2],
    normal: [(floats[3] ?? Number.NaN) + 0, (floats[4] ?? Number.NaN) + 0],
    touched: words[5],
    point: [floats[6] ?? Number.NaN, floats[7] ?? Number.NaN],
    velocity: [floats[8] ?? Number.NaN, floats[9] ?? Number.NaN],
    side: words[10],
  };
}

/** The move of `slot` by `(dx, dy)` in `dt`: its 10 first words and its pairs. */
function move(world: World, slot: number, dx: number, dt: number, bits: number, dy = 0) {
  const { wasm, memory } = world;
  const buffer = wasm.physics_get_query_buffer_ptr() >>> 0;
  new Float32Array(memory.buffer, buffer, 7).set([dx, dy, dt, 0.8, 0, 0, bits]);
  const at = wasm.physics_move_character(slot) >>> 0;
  const words = [...new Uint32Array(memory.buffer, at, 10)];
  const [count = 0, list = 0] = words.slice(8);
  const pairs = Array.from({ length: count }, (_, k) => pair(memory, list + 44 * k));
  return { words, pairs };
}

/** A hero 1 by 1 at rest between an entity floor and a tile, a wall of two colliders to its
 * right, a dynamic box against its left side. A block hangs just over where it stops. */
async function scene() {
  const world = await openWorld(-9.81);
  const { engine, wasm } = world;
  const physics = engine.inject("physics2d");
  const body = (kind: "fixed" | "dynamic" | "kinematic", x: number, y: number) => {
    const id = engine.createEntity();
    physics.addRigidBody(id, kind, x, y, { gravityScale: 0 });
    return id;
  };
  const collider = (id: EntityId, colliderId: number, hw: number, hh: number, offsetY = 0) =>
    physics.addBoxCollider(id, hw, hh, { colliderId, offsetY });
  const floor = body("fixed", -5, -0.5);
  collider(floor, 3, 5, 0.5);
  const chunk = wasm.physics_load_tilemap_chunk_body(1, CHUNK, 5, -0.5);
  wasm.physics_add_box_collider(chunk, 5, 0.5, 0, 0.5, 0, undefined, 0xffff_ffff, 0xffff_ffff, 1);
  const wall = body("fixed", 1.2, 0.5);
  collider(wall, 7, 0.2, 0.25, -0.25);
  collider(wall, 8, 0.2, 0.25, 0.25);
  const crate = body("dynamic", -1.01, 0.52);
  collider(crate, 5, 0.5, 0.5);
  physics.setLinearVelocity(crate, 0.3, 0);
  const block = body("fixed", 0.5, 1.17);
  collider(block, 9, 0.2, 0.1);
  const hero = body("kinematic", 0, 0.51);
  collider(hero, 2, 0.5, 0.5);
  await world.advance(1);
  const slots = [floor, crate, wall, block].map(entityIndex);
  return { world, hero: entityIndex(hero), slots };
}

describe("the pair list of a 2D character move", () => {
  it("a move lists each pair of colliders with point, velocity and side", async () => {
    // The list of the pairs comes with exports of its own, which the base lacks.
    expect(Object.keys(names)).toContain("PHYSICS2D_FIT_EXPORTS");
    const { world, hero, slots } = await scene();
    const [floor = 0, crate = 0, wall = 0, block = 0] = slots;
    const { pairs } = move(world, hero, 1, DT, BODIES + PAIRS);
    // What touches at the start, what the move hits, what is only near: the tile is last of
    // its group.
    const listed = pairs.map((p) => [p.slot, p.collider, p.own, p.side, p.touched]);
    expect(listed).toEqual([
      [floor, 3, 2, BOTTOM, 1],
      [crate, 5, 2, LEFT, 1],
      [CHUNK, 1, 2, BOTTOM, 1],
      [wall, 7, 2, RIGHT, 1],
      [wall, 8, 2, RIGHT, 1],
      [block, 9, 2, TOP, 0],
    ]);
    const [under, beside, tile, low, high, over] = pairs;
    expect(over?.normal[0]).toBeCloseTo(0, 3);
    expect(over?.normal[1]).toBeCloseTo(-1, 3);
    expect(over?.point[1]).toBeCloseTo(1.07, 2);
    expect(under?.normal).toEqual([0, 1]);
    expect(beside?.normal).toEqual([1, 0]);
    expect(tile?.normal).toEqual([0, 1]);
    expect(low?.normal).toEqual([-1, 0]);
    expect(high?.normal).toEqual([-1, 0]);
    // The point is on the other one: its top face, or its side.
    for (const ground of [under, tile]) expect(ground?.point[1]).toBeCloseTo(0, 2);
    expect(under?.point[0]).toBeLessThanOrEqual(0);
    expect(tile?.point[0]).toBeGreaterThanOrEqual(0);
    expect(beside?.point[0]).toBeCloseTo(-0.505, 2);
    for (const side of [low, high]) expect(side?.point[0]).toBeCloseTo(1, 2);
    expect(low?.point[1]).toBeLessThanOrEqual(0.5);
    expect(high?.point[1]).toBeGreaterThanOrEqual(0.5);
    // Theirs minus the 60 a second given to the move.
    for (const still of [under, tile, low, high, over]) {
      expect(still?.velocity[0]).toBeCloseTo(-60, 2);
      expect(still?.velocity[1]).toBeCloseTo(0, 2);
    }
    expect(beside?.velocity[0]).toBeCloseTo(-59.7, 2);

    // At dt 0 nothing is taken from theirs. Bit 4 alone writes no list of bodies.
    const paused = move(world, hero, 1, 0, PAIRS);
    expect(paused.words[6]).toBe(new Uint32Array(new Float32Array([PAIRS]).buffer)[0]);
    const speeds = paused.pairs.map((p) => [p.slot, p.velocity[0]?.toFixed(1)]);
    expect(speeds).toContainEqual([crate, "0.3"]);
    expect(speeds).toContainEqual([floor, "0.0"]);
    expect(paused.pairs.every((p) => p.velocity.every(Number.isFinite))).toBe(true);

    // Without a negative gravity.y top is -Y: what is under the hero is on its top side.
    const flat = await openWorld(0);
    const service = flat.engine.inject("physics2d");
    const [below, above] = [flat.engine.createEntity(), flat.engine.createEntity()];
    service.addRigidBody(below, "fixed", 0, -0.5);
    service.addBoxCollider(below, 5, 0.5, { colliderId: 3 });
    service.addRigidBody(above, "kinematic", 0, 0.51);
    service.addBoxCollider(above, 0.5, 0.5, { colliderId: 2 });
    await flat.advance(1);
    const turned = move(flat, entityIndex(above), 0, DT, PAIRS).pairs;
    expect(turned.map((p) => [p.collider, p.side])).toEqual([[3, TOP]]);

    // A walk into a tile, then a fall on an entity: the hits are one group, by slot, tiles last,
    // whatever the order of the casts.
    const air = await openWorld(-9.81);
    const fall = air.engine.inject("physics2d");
    const [shelf, walker] = [air.engine.createEntity(), air.engine.createEntity()];
    fall.addRigidBody(shelf, "fixed", 0, 0.2);
    fall.addBoxCollider(shelf, 5, 0.5, { colliderId: 3 });
    const tiles = air.wasm.physics_load_tilemap_chunk_body(1, CHUNK, 1.2, 1.7);
    const every = 0xffff_ffff;
    air.wasm.physics_add_box_collider(tiles, 0.5, 1, 0, 0.5, 0, undefined, every, every, 1);
    fall.addRigidBody(walker, "kinematic", 0, 1.5);
    fall.addBoxCollider(walker, 0.5, 0.5, { colliderId: 2 });
    await air.advance(1);
    const hits = move(air, entityIndex(walker), 0.4, DT, PAIRS, -0.5).pairs;
    expect(hits.map((p) => [p.slot, p.side, p.touched])).toEqual([
      [entityIndex(shelf), BOTTOM, 1],
      [CHUNK, RIGHT, 1],
    ]);
  });

  it("two engines keep their own pair lists", async () => {
    expect(Object.keys(names)).toContain("PHYSICS2D_FIT_EXPORTS");
    const one = await scene();
    const two = await scene();
    const first = move(one.world, one.hero, 1, DT, PAIRS);
    const kept = first.words[9] ?? 0;
    const second = move(two.world, two.hero, -1, DT, PAIRS);
    // The other way: another list, and the first one is where it was.
    expect(second.pairs).not.toEqual(first.pairs);
    const again = first.pairs.map((_, k) => pair(one.world.memory, kept + 44 * k));
    expect(again).toEqual(first.pairs);
  });
});
