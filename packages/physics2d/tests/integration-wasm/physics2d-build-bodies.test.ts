/** `physics_build_bodies` on the real WASM: one buffer of words builds 1..N bodies. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import * as layout from "../../src/plugin/body-record";
import { PHYSICS2D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { BODY, encode, type Body } from "../support/body-record";
import {
  BUILD_EXPORTS,
  disposeWorlds,
  openEngine,
  openWorld,
  separately,
  thrown,
} from "../support/build-world";

const CODE = "PHYSICS2D:INVALID_BODY_RECORD";
const CUT = "the record is cut by the end of the buffer";
const SENSOR = layout.COLLIDER_FLAG_SENSOR;

afterEach(disposeWorlds);

describe("physics2d build of bodies through the real WASM", () => {
  it("one call builds a body with a box, a capsule and a sensor, and all three act", async () => {
    const world = await openWorld();
    const ids = new Set<number | undefined>();
    const fall = async () => {
      for (const c of await world.eventsOver(180)) ids.add(c.aColliderId).add(c.bColliderId);
    };
    world.floor();
    const slot = world.slot();
    const box = { a: 0.5, b: 0.5, x: -2 };
    const capsule = { kind: 2, a: 0.5, b: 1, x: 2 };
    const sensor = { kind: 1, a: 2, flags: SENSOR };
    world.build([{ slot, pose: [0, 3], fixedRotation: true, colliders: [box, capsule, sensor] }]);
    await fall();
    // The capsule holds the body; the sensor reaches lower and stops nothing.
    expect(world.y(slot)).toBeCloseTo(1.5, 1);
    expect(ids).toEqual(new Set([1, 2, 3]));
    world.wasm.physics_remove_collider(slot, 1);
    await fall();
    expect(world.y(slot)).toBeCloseTo(0.5, 1);
    expect(ids).toEqual(new Set([0, 1, 2, 3]));
    for (const id of [0, 2]) world.wasm.physics_remove_collider(slot, id);
    for (const id of [0, 1, 2, 3]) {
      const gone = thrown(() => world.wasm.physics_remove_collider(slot, id));
      expect(gone).toMatchObject({ code: "PHYSICS2D:COLLIDER_NOT_FOUND" });
    }
    const again = thrown(() => world.build([{ slot }]));
    expect(again).toMatchObject({ message: "body record 0: the slot already has a body" });
  });

  it("a bad record builds nothing, and the typed error gives its index", async () => {
    const world = await openWorld(0);
    const taken = world.slot();
    world.build([{ slot: taken, kind: 0 }]);
    const reasons: [string, (body: Body, first: number) => Body][] = [
      ["the body kind is outside 0, 1, and 2", (b) => ({ ...b, kind: 3 })],
      ["the shape kind is outside 0, 1, 2, 3, and 4", (b) => ({ ...b, colliders: [{ kind: 5 }] })],
      ["a value is not finite", (b) => ({ ...b, vx: Number.NaN })],
      ["a value must not be negative", (b) => ({ ...b, mass: -1 })],
      ["a value is larger than the accepted magnitude", (b) => ({ ...b, pose: [0, 2e7] })],
      ["the slot already has a body", (b) => ({ ...b, slot: taken })],
      ["the slot is twice in the buffer", (b, first) => ({ ...b, slot: first })],
      [CUT, (b) => ({ ...b, colliderCount: 0xffff_ffff })],
    ];
    for (const [reason, spoil] of reasons) {
      for (const bad of reason.includes("twice") ? [1, 2] : [0, 1, 2]) {
        const slots = [world.slot(), world.slot(), world.slot()];
        const good = slots.map((slot): Body => ({ slot, colliders: [{ kind: 1, a: 1 }] }));
        const first = slots[0] ?? -1;
        const spoiled = good.map((body, index) => (index === bad ? spoil(body, first) : body));
        const error = thrown(() => world.build(spoiled));
        expect(error).toMatchObject({ code: CODE, message: `body record ${bad}: ${reason}` });
        const nodes = slots.map((slot) => world.handle.bridge.engine().has_entity_transform(slot));
        expect([slots.map(world.state), nodes]).toEqual([
          [null, null, null],
          [false, false, false],
        ]);
        world.build(good);
        expect(slots.map(world.state)).not.toContain(null);
      }
    }

    // A refusal keeps the end event that waits for the next step.
    const scene = await openWorld(0);
    const [zone, box] = [scene.slot(), scene.slot()];
    scene.build([
      { slot: zone, kind: 0, pose: [0, 0], colliders: [{ a: 1, b: 1, flags: SENSOR }] },
      { slot: box, pose: [0, 0], colliders: [{ a: 0.5, b: 0.5 }] },
    ]);
    const entered = await scene.eventsOver(2);
    scene.wasm.physics_remove_collider(box, 0);
    expect(thrown(() => scene.build([{ slot: zone }]))).toMatchObject({ code: CODE });
    const left = await scene.eventsOver(2);
    expect([...entered, ...left].map((contact) => contact.started)).toEqual([true, false]);
  });

  it("a record acts as the separate calls", async () => {
    const part = { a: 1, b: 0.25, x: 0.5, friction: 0.9, restitution: 0.8, density: 2 };
    const high = { membership: 0x8000_0000, filter: 0x8000_0000 };
    const moved = { mass: 3, gravityScale: 0.5, linearDamping: 0.7, angularDamping: 0.4 };
    const tumbler = { ...moved, vx: 2, vy: 1, iterations: 4, colliders: [{ ...part, ...high }] };
    /** Runs a tumbling box, a locked one, one outside the floor groups and a one-way platform. */
    async function run(build: "record" | "calls", over: Partial<Body> = {}) {
      const world = await openWorld();
      world.floor(0x8000_0000);
      const slots = Array.from({ length: 5 }, world.slot);
      const [a = 0, b = 0, c = 0, d = 0, e = 0] = slots;
      const oneWay = { a: 2, b: 0.2, flags: layout.COLLIDER_FLAG_ONE_WAY };
      const bodies: Body[] = [
        { ...tumbler, slot: a, pose: [-8, 1], ...over },
        { ...tumbler, slot: b, pose: [0, 1], fixedRotation: true },
        { slot: c, pose: [8, 1], colliders: [{ ...part, membership: 2, filter: 2 }] },
        { slot: d, pose: [16, 3], kind: 0, colliders: [oneWay] },
        { slot: e, pose: [16, 2], vy: 9, colliders: [{ kind: 1, a: 0.3 }] },
      ];
      if (build === "record") world.build(bodies);
      else for (const body of bodies) separately(world, body);
      await world.advance(90);
      return slots.map(world.state);
    }
    const reference = await run("calls");
    expect(await run("record")).toEqual(reference);
    // Each value shows in the scene: its default gives another run.
    for (const name of ["mass", "gravityScale", "linearDamping", "angularDamping"] as const) {
      expect(await run("calls", { [name]: BODY[name] }), name).not.toEqual(reference);
    }

    /** A fast ball and a thin wall moving toward it: does the ball stay on its side? */
    async function stopped(ccd: boolean | undefined) {
      const world = await openWorld(0);
      const [ball, wall] = [world.slot(), world.slot()];
      const thin = { a: 0.05, b: 2 };
      world.build([
        { slot: ball, pose: [0, 0], vx: 300, ccd, colliders: [{ kind: 1, a: 0.1 }] },
        { slot: wall, pose: [7.5, 0], mass: 100, vx: -1, colliders: [thin] },
      ]);
      await world.advance(4);
      return (world.state(ball)?.[0] ?? 0) < (world.state(wall)?.[0] ?? 0);
    }
    expect([await stopped(undefined), await stopped(false), await stopped(true)]).toEqual([
      false,
      false,
      true,
    ]);

    // Kinds and poses.
    const world = await openWorld();
    const slots = Array.from({ length: 5 }, world.slot);
    const [fixed = 0, dynamic = 0, kinematic = 0, posed = 0, bare = 0] = slots;
    world.handle.bridge.engine().add_entity_transform(posed, 7, 8, 0, 1, 1);
    world.build([
      { slot: fixed, kind: 0, pose: [1, 2] },
      { slot: dynamic, kind: 1, pose: [3, 4], mass: 1 },
      { slot: kinematic, kind: 2, pose: [5, 6] },
      { slot: posed, mass: 1 },
      { slot: bare, kind: 0 },
    ]);
    const nodes = slots.map((slot) => world.handle.bridge.engine().has_entity_transform(slot));
    expect(nodes).toEqual([true, true, true, true, true]);
    world.wasm.physics_set_kinematic_position(kinematic, 9, 6, 0);
    await world.advance(30);
    const at = (slot: number) => world.state(slot)?.slice(0, 2);
    expect([at(fixed), at(kinematic), at(bare)]).toEqual([
      [1, 2],
      [9, 6],
      [0, 0],
    ]);
    expect([at(dynamic)?.[0], at(posed)?.[0]]).toEqual([3, 7]);
    expect(world.y(dynamic)).toBeLessThan(3.5);
    expect(world.y(posed)).toBeLessThan(7.5);
  });

  it("room bounds hold", async () => {
    const world = await openWorld();
    const { wasm } = world;
    const slots = Array.from({ length: 4 }, world.slot);
    const [a = 0, b = 0, c = 0, d = 0] = slots;
    const address = world.write(encode([{ slot: a }, { slot: b }, { slot: c }]));
    wasm.physics_build_bodies(3 * layout.BODY_WORDS);
    for (const slot of [a, b, c]) wasm.physics_remove_rigid_body(slot);
    const one = encode([{ slot: d }]);
    expect(world.write(one)).toBe(address);
    wasm.physics_build_bodies(one.length);
    expect(slots.map((slot) => world.state(slot) !== null)).toEqual([false, false, false, true]);
    // No room: the address is null and the buffer stays.
    expect(wasm.physics_reserve_body_buffer(0xffff_ffff)).toBe(0);
    expect(wasm.physics_reserve_body_buffer(one.length)).toBe(address);
    wasm.physics_remove_rigid_body(d);

    const size = layout.BODY_WORDS;
    const cut = (record: number, words: number) => {
      const error = thrown(() => wasm.physics_build_bodies(words));
      expect(error).toMatchObject({ code: CODE, message: `body record ${record}: ${CUT}` });
      expect(slots.map(world.state)).toEqual([null, null, null, null]);
    };
    world.write(encode([{ slot: a }]));
    cut(0, size - 1);
    cut(1, size + 1);
    cut(1, 0xffff_ffff);
    world.write(encode([{ slot: a }, { slot: b }]));
    wasm.physics_reserve_body_buffer(size);
    cut(1, 2 * size);
    world.write(encode([{ slot: a, colliderCount: 0xffff_ffff }]));
    cut(0, size);
    wasm.physics_build_bodies(0);
    expect(slots.map(world.state)).toEqual([null, null, null, null]);
    const bare = await openEngine();
    const noWorld = thrown(() => bare.wasm.physics_build_bodies(0));
    expect(noWorld).toMatchObject({ code: "PHYSICS2D:NOT_INITIALIZED" });

    // Two engines, two buffers: each one survives the growth of its memory.
    const worlds = [await openWorld(0), await openWorld(0)];
    const written = worlds.map((of, index) => {
      const slot = of.slot();
      const words = encode([{ slot, pose: [index + 1, 2], vx: index + 3 }]);
      return { of, slot, words, address: of.write(words) };
    });
    for (const { of, words, address: kept } of written) {
      const before = of.memory.buffer;
      of.handle.bridge.engine().alloc_shared_buffer(before.byteLength);
      expect(of.memory.buffer).not.toBe(before);
      expect(of.wasm.physics_reserve_body_buffer(words.length)).toBe(kept);
      of.wasm.physics_build_bodies(words.length);
    }
    expect(written.map(({ of, slot }) => of.state(slot))).toEqual([
      [1, 2, 0, 3, 0],
      [2, 2, 0, 4, 0],
    ]);

    /** `count` new bodies, body `i` at `(i, 1)` with `vx = i`, and what they must read. */
    const row = (of: typeof world, count: number) => {
      const bodies = Array.from(
        { length: count },
        (_, i): Body => ({ slot: of.slot(), pose: [i, 1], vx: i }),
      );
      const read = () => bodies.map((body) => of.state(body.slot));
      return { bodies, read, expected: bodies.map((_, i) => [i, 1, 0, i, 0]) };
    };
    // A second call with one body more than the first: the buffer grows.
    const grown = await openWorld(0);
    for (const count of [100, 101]) {
      const rows = row(grown, count);
      grown.build(rows.bodies);
      expect(rows.read()).toEqual(rows.expected);
    }
    // `maxEntities` bodies, written right after the memory grew.
    const full = await openWorld(0);
    const all = row(full, 256);
    const words = encode(all.bodies);
    const at = full.wasm.physics_reserve_body_buffer(words.length);
    const before = full.memory.buffer;
    full.handle.bridge.engine().alloc_shared_buffer(before.byteLength);
    expect(full.memory.buffer).not.toBe(before);
    new Uint32Array(full.memory.buffer, at, words.length).set(words);
    full.wasm.physics_build_bodies(words.length);
    expect(all.read()).toEqual(all.expected);
  });

  it("the constants of both record files match", () => {
    const constants = ["physics_common", "physics2d"].flatMap((folder) => {
      const rust = new URL(
        `../../../../crates/gwen-core/src/${folder}/body_record.rs`,
        import.meta.url,
      );
      const source = existsSync(rust) ? readFileSync(rust, "utf8") : "";
      return [...source.matchAll(/^pub const (\w+): \w+ = (\d+);$/gm)];
    });
    const read = Object.fromEntries(constants.map(([, name, value]) => [name, Number(value)]));
    expect(read).toEqual({ ...layout });
  });

  it("layouts match", () => {
    expect(PHYSICS2D_WASM_EXPORTS).toEqual(expect.arrayContaining(BUILD_EXPORTS));
    const src = new URL("../../src/", import.meta.url);
    const importersOf = (specifier: RegExp) =>
      readdirSync(src, { recursive: true, encoding: "utf8" }).filter(
        (file) => file.endsWith(".ts") && specifier.test(readFileSync(new URL(file, src), "utf8")),
      );
    // The encoder and the point colliders, on the actor body only: never the service.
    expect(importersOf(/body-record"/).sort()).toEqual([
      "plugin/actor-body.ts",
      "plugin/points.ts",
    ]);
    expect(importersOf(/\/actor-body"/).sort()).toEqual([
      "composables/use-box-collider.ts",
      "composables/use-capsule-collider.ts",
      "composables/use-character-controller.ts",
      "composables/use-dynamic-body.ts",
      "composables/use-kinematic-body.ts",
      "composables/use-polygon-collider.ts",
      "composables/use-polyline-collider.ts",
      "composables/use-sphere-collider.ts",
      "composables/use-static-body.ts",
      "plugin/points.ts",
    ]);
  });
});
