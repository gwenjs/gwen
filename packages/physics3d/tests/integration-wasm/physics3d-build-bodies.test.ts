/** `physics3d_build_bodies` on the real WASM: one buffer of words builds 1..N bodies. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import * as layout from "../../src/plugin/body-record";
import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { encode, type Body } from "../support/body-record";
import {
  BUILD_EXPORTS,
  disposeWorlds,
  openEngine,
  openWorld,
  thrown,
  type World,
} from "../support/build-world";

const CODE = "PHYSICS3D:INVALID_BODY_RECORD";
const CUT = "the record is cut by the end of the buffer";
const SENSOR = layout.COLLIDER_FLAG_SENSOR;
const ALL = 0xffff_ffff;

afterEach(disposeWorlds);

/** Keeps each call of a real export, around the export itself. */
function watched<A extends unknown[], R>(seen: string[], name: string, real: (...args: A) => R) {
  return (...args: A): R => {
    seen.push(name);
    return real(...args);
  };
}

/** The calls of the build export and of the old body and collider exports, from now on. */
function counted({ wasm }: World) {
  const build: string[] = [];
  const old: string[] = [];
  wasm.physics3d_build_bodies = watched(build, "build", wasm.physics3d_build_bodies.bind(wasm));
  wasm.physics3d_add_body = watched(old, "body", wasm.physics3d_add_body.bind(wasm));
  wasm.physics3d_add_box_collider = watched(old, "box", wasm.physics3d_add_box_collider.bind(wasm));
  wasm.physics3d_add_sphere_collider = watched(
    old,
    "sphere",
    wasm.physics3d_add_sphere_collider.bind(wasm),
  );
  wasm.physics3d_add_compound_collider = watched(
    old,
    "compound",
    wasm.physics3d_add_compound_collider.bind(wasm),
  );
  return { build, old };
}

describe("physics3d build of bodies through the real WASM", () => {
  it("a car is built in one call", async () => {
    const world = await openWorld();
    world.floor();
    const calls = counted(world);
    const slot = world.slot();
    const chassis = { a: 1, b: 0.25, c: 2 };
    const wheels = [-1, 1].flatMap((x) =>
      [-1.5, 1.5].map((z) => ({ kind: 1, a: 0.4, x, y: -0.3, z })),
    );
    world.build([{ slot, pose: [0, 2, 0], colliders: [chassis, ...wheels] }]);
    expect([calls.build, calls.old]).toEqual([["build"], []]);
    world.step(120);
    // It stands on its wheels.
    expect(world.y(slot)).toBeCloseTo(0.7, 1);
    const missing = thrown(() => world.wasm.physics3d_remove_collider(slot, 5));
    expect(missing).toMatchObject({ code: "PHYSICS3D:COLLIDER_NOT_FOUND" });
    const removed = [0, 1, 2, 3, 4].map((id) => world.wasm.physics3d_remove_collider(slot, id));
    expect(removed).toEqual([true, true, true, true, true]);
  });

  it("one call builds a body with a box, a capsule and a sensor, and all three act", async () => {
    const world = await openWorld();
    world.floor();
    const slot = world.slot();
    /** The collider ids of the body in the contacts that start. */
    const fall = () =>
      new Set(
        world
          .step(180)
          .filter((c) => c.started && (c.slotA === slot || c.slotB === slot))
          .map((c) => (c.slotA === slot ? c.aColliderId : c.bColliderId)),
      );
    const box = { a: 0.5, b: 0.5, c: 0.5, x: -2 };
    const capsule = { kind: 2, a: 0.5, b: 1, x: 2 };
    const sensor = { kind: 1, a: 2, flags: SENSOR };
    const colliders = [box, capsule, sensor];
    world.build([{ slot, pose: [0, 3, 0], fixedRotation: true, colliders }]);
    // The capsule holds the body; the sensor reaches lower and stops nothing.
    expect(fall()).toEqual(new Set([1, 2]));
    expect(world.y(slot)).toBeCloseTo(1.5, 1);
    world.wasm.physics3d_remove_collider(slot, 1);
    world.wasm.physics3d_wake_all();
    expect(fall()).toEqual(new Set([0]));
    expect(world.y(slot)).toBeCloseTo(0.5, 1);
  });

  it("a bad record builds nothing, and the typed error gives its index", async () => {
    const world = await openWorld(0);
    const taken = world.slot();
    world.build([{ slot: taken, kind: 0 }]);
    const reasons: [string, (body: Body, first: number) => Body][] = [
      ["the body kind is outside 0, 1, and 2", (b) => ({ ...b, kind: 3 })],
      ["the shape kind is outside 0, 1, and 2", (b) => ({ ...b, colliders: [{ kind: 3 }] })],
      ["a value is not finite", (b) => ({ ...b, vz: Number.NaN })],
      ["a value must not be negative", (b) => ({ ...b, mass: -1 })],
      ["a value is larger than the accepted magnitude", (b) => ({ ...b, pose: [0, 0, 2e7] })],
      ["the rotation has no length", (b) => ({ ...b, pose: [0, 0, 0], rotation: [0, 0, 0, 0] })],
      ["the slot already has a body", (b) => ({ ...b, slot: taken })],
      ["the slot is twice in the buffer", (b, first) => ({ ...b, slot: first })],
      [CUT, (b) => ({ ...b, colliderCount: ALL })],
    ];
    for (const [reason, spoil] of reasons) {
      for (const bad of reason.includes("twice") ? [1, 2] : [0, 1, 2]) {
        const slots = [world.slot(), world.slot(), world.slot()];
        const good = slots.map((slot): Body => ({ slot, colliders: [{ kind: 1, a: 1 }] }));
        const first = slots[0] ?? -1;
        const spoiled = good.map((body, index) => (index === bad ? spoil(body, first) : body));
        const error = thrown(() => world.build(spoiled));
        expect(error).toMatchObject({ code: CODE, message: `body record ${bad}: ${reason}` });
        const nodes = slots.map((slot) => world.handle.bridge.engine().transform3d_has(slot));
        expect([slots.map(world.state), nodes]).toEqual([
          [null, null, null],
          [false, false, false],
        ]);
        world.build(good);
        expect(slots.map(world.state)).not.toContain(null);
        for (const slot of slots) world.wasm.physics3d_remove_body(slot);
      }
    }
    const bare = await openEngine();
    const noWorld = thrown(() => bare.wasm.physics3d_build_bodies(0));
    expect(noWorld).toMatchObject({ code: "PHYSICS3D:NOT_INITIALIZED" });
  });

  it("room bounds hold", async () => {
    const world = await openWorld();
    const { wasm } = world;
    const slots = Array.from({ length: 4 }, world.slot);
    const [a = 0, b = 0, c = 0, d = 0] = slots;
    const address = world.write(encode([{ slot: a }, { slot: b }, { slot: c }]));
    wasm.physics3d_build_bodies(3 * layout.BODY_WORDS);
    for (const slot of [a, b, c]) wasm.physics3d_remove_body(slot);
    const one = encode([{ slot: d, pose: [1, 2, 3] }]);
    expect(world.write(one)).toBe(address);
    wasm.physics3d_build_bodies(one.length);
    expect(slots.map((slot) => world.state(slot) !== null)).toEqual([false, false, false, true]);
    // A build keeps the words.
    expect(new Uint32Array(world.memory.buffer, address, one.length)).toEqual(one);
    // No room: the address is 0 and the buffer stays.
    expect(wasm.physics3d_reserve_body_buffer(ALL)).toBe(0);
    expect(wasm.physics3d_reserve_body_buffer(one.length)).toBe(address);
    wasm.physics3d_remove_body(d);

    const size = layout.BODY_WORDS;
    const cut = (record: number, words: number) => {
      const error = thrown(() => wasm.physics3d_build_bodies(words));
      expect(error).toMatchObject({ code: CODE, message: `body record ${record}: ${CUT}` });
      expect(slots.map(world.state)).toEqual([null, null, null, null]);
    };
    world.write(encode([{ slot: a }]));
    cut(0, size - 1);
    cut(1, size + 1);
    cut(1, ALL);
    world.write(encode([{ slot: a }, { slot: b }]));
    wasm.physics3d_reserve_body_buffer(size);
    cut(1, 2 * size);
    world.write(encode([{ slot: a, colliderCount: ALL }]));
    cut(0, size);
    wasm.physics3d_build_bodies(0);
    expect(slots.map(world.state)).toEqual([null, null, null, null]);

    // Two engines, two buffers: each one survives the growth of its memory.
    const worlds = [await openWorld(0), await openWorld(0)];
    const written = worlds.map((of, index) => {
      const slot = of.slot();
      const words = encode([{ slot, pose: [index + 1, 2, 3], vx: index + 4 }]);
      return { of, slot, words, address: of.write(words) };
    });
    for (const { of, words, address: kept } of written) {
      const before = of.memory.buffer;
      of.handle.bridge.engine().alloc_shared_buffer(before.byteLength);
      expect(of.memory.buffer).not.toBe(before);
      expect(of.wasm.physics3d_reserve_body_buffer(words.length)).toBe(kept);
      of.wasm.physics3d_build_bodies(words.length);
    }
    expect(written.map(({ of, slot }) => of.state(slot))).toEqual([
      [1, 2, 3, 0, 0, 0, 1, 4, 0, 0, 0, 0, 0],
      [2, 2, 3, 0, 0, 0, 1, 5, 0, 0, 0, 0, 0],
    ]);

    // A second call with one body more than the first grows the buffer, up to `maxEntities`.
    const grown = await openWorld(0, { maxEntities: 512 });
    for (const count of [100, 101, 256]) {
      const bodies = Array.from(
        { length: count },
        (_, i): Body => ({ slot: grown.slot(), pose: [i, 1, 0] }),
      );
      grown.build(bodies);
      const read = bodies.map((body) => grown.state(body.slot)?.[0]);
      expect(read).toEqual(bodies.map((_, i) => i));
    }
  });

  it("a built body takes a mesh and a heightfield", async () => {
    const world = await openWorld();
    const [mesh, field, onMesh, onField] = Array.from({ length: 4 }, world.slot);
    if (mesh === undefined || field === undefined) throw new Error("no slot");
    if (onMesh === undefined || onField === undefined) throw new Error("no slot");
    const ball = { kind: 1, a: 0.5 };
    world.build([
      { slot: mesh, kind: 0, pose: [0, 0, 0] },
      { slot: field, kind: 0, pose: [10, 0, 0] },
      { slot: onMesh, pose: [0.5, 2, 0.5], colliders: [ball] },
      { slot: onField, pose: [10.5, 2, 0.5], colliders: [ball] },
    ]);
    const vertices = new Float32Array([-2, 0, -2, 2, 0, -2, 2, 0, 2, -2, 0, 2]);
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
    world.wasm.physics3d_add_mesh_collider(
      mesh,
      vertices,
      indices,
      0,
      0,
      0,
      false,
      0.5,
      0,
      ALL,
      ALL,
      0,
    );
    const flat = new Float32Array(4);
    world.wasm.physics3d_add_heightfield_collider(field, flat, 2, 2, 4, 1, 4, 0.5, 0, ALL, ALL, 0);
    world.step(120);
    expect(world.y(onMesh)).toBeCloseTo(0.5, 1);
    expect(world.y(onField)).toBeCloseTo(0.5, 1);
  });

  it("layouts match", () => {
    expect(PHYSICS3D_WASM_EXPORTS).toEqual(expect.arrayContaining(BUILD_EXPORTS));
    /** The constants of one Rust file of `crates/gwen-core/src`. */
    const rust = (file: string) => {
      const url = new URL(`../../../../crates/gwen-core/src/${file}`, import.meta.url);
      const source = existsSync(url) ? readFileSync(url, "utf8") : "";
      const constants = [...source.matchAll(/^pub const (\w+): \w+ = (\d+);$/gm)];
      return Object.fromEntries(constants.map(([, name, value]) => [name, Number(value)]));
    };
    // The 3D file shadows the two sizes of the shared one.
    const read = { ...rust("physics_common/body_record.rs"), ...rust("physics3d/body_record.rs") };
    expect(read).toEqual({ ...layout });
    const src = new URL("../../src/", import.meta.url);
    const importers = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
      (file) =>
        file.endsWith(".ts") && /body-record"/.test(readFileSync(new URL(file, src), "utf8")),
    );
    expect(importers).toEqual(["plugin/actor-body.ts"]);
  });
});
