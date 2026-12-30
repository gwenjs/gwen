/**
 * The live collider setters on the real WASM. A body at rest on a ground slides, bounces, falls
 * through or is held, according to what a setter changed on its collider or on the ground.
 */
import { afterEach, describe, expect, it } from "vitest";

import { setEntityDormant } from "@gwenjs/core/testing";
import { defineComponent } from "#gwen/core";
import { entityIndex, Types } from "@gwenjs/schema";

import { PHYSICS3D_WASM_EXPORTS } from "../../src/plugin/wasm-export-names";
import { disposeWorlds, openWorld } from "../support/build-world";
import { ALL, CASES, openRest, type Case } from "../support/collider-world";

const MATERIAL = "physics3d_set_collider_material";
const GROUPS = "physics3d_set_collider_groups";
const ENABLED = "physics3d_set_collider_enabled";
const SENSOR = "physics3d_set_collider_sensor";
/** `physics3d_get_sensor_state` with one contact: active, count 1. */
const INSIDE = (1n << 32n) | 1n;
/** Dormancy lives on the row of an entity, so the dormant entity needs a component. */
const Row = defineComponent({ name: "ColliderSetRow", schema: { v: Types.u32 } });

afterEach(disposeWorlds);

/** Sideways gravity: the box holds at friction 1 against 0, and slides at 0 against 0. */
async function slides(at: Case, mesh = false): Promise<void> {
  const onBody = at.target === "body" ? 1 : 0;
  const body = [{ a: 0.5, b: 0.5, c: 0.5, friction: onBody }];
  const ground = { friction: 1 - onBody };
  const scene = await openRest({ ...at, mesh, gravityX: 2, body, ground });
  const friction = (value: number) => {
    scene.wasm.physics3d_set_collider_material(scene.slot, 0, value, 0);
  };
  expect(scene.vx()).toBeCloseTo(0, 2);
  friction(0);
  const slid = scene.step(60);
  expect(scene.vx()).toBeGreaterThan(1.5);
  friction(1);
  const stopped = scene.step(60);
  expect(scene.vx()).toBeCloseTo(0, 2);
  const held = scene.x();
  scene.step(30);
  expect(scene.x()).toBeCloseTo(held, 2);
  expect([...slid, ...stopped]).toEqual([]);
}

describe("physics3d live collider setters", () => {
  it("friction", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(MATERIAL);
    for (const at of CASES) await slides(at);
  });

  it("restitution", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(MATERIAL);
    // The setter goes both ways. The pushed ball rises fast at 1, and not at all at 0.
    const changes = [
      { from: 0, to: 1, above: 3, below: 5 },
      { from: 1, to: 0, above: -5, below: 0.5 },
    ];
    for (const at of CASES) {
      for (const { from, to, above, below } of changes) {
        // The other collider has 1: the contact is bouncy only when the target has 1 too.
        const onBody = at.target === "body";
        const body = [{ kind: 1, a: 0.5, restitution: onBody ? from : 1 }];
        const ground = { restitution: onBody ? 1 : from };
        const scene = await openRest({ ...at, body, ground });
        // Right after `openRest`: the ball is still asleep, or still awake, as `at` says.
        scene.wasm.physics3d_set_collider_material(scene.slot, 0, 0.5, to);
        scene.wasm.physics3d_set_linear_velocity(scene.body, 0, -4, 0, 0);
        const rises = Array.from({ length: 10 }, () => {
          scene.step(1);
          return scene.vy();
        });
        const rise = Math.max(...rises);
        expect(rise).toBeGreaterThan(above);
        expect(rise).toBeLessThan(below);
      }
    }
  });

  it("mesh ground", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(MATERIAL);
    for (const at of CASES) await slides(at, true);
  });

  it("groups", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(GROUPS);
    // The other collider lists group 4 only. The target first holds it by its own list alone,
    // then by its group alone: each word is cut in turn.
    const other = { membership: 2, filter: 4 };
    for (const at of CASES) {
      for (const [start, cut] of [
        [
          { membership: 1, filter: 2 },
          { membership: 1, filter: 4 },
        ],
        [
          { membership: 4, filter: 1 },
          { membership: 1, filter: 1 },
        ],
      ] as const) {
        const [mine, ground] = at.target === "body" ? [start, other] : [other, start];
        const body = [{ a: 0.5, b: 0.5, c: 0.5, ...mine }];
        const scene = await openRest({ ...at, body, ground });
        scene.wasm.physics3d_set_collider_groups(scene.slot, 0, cut.membership, cut.filter);
        scene.step(60);
        expect(scene.y()).toBeLessThan(-1);
        scene.wasm.physics3d_set_collider_groups(scene.slot, 0, start.membership, start.filter);
        scene.lift();
        scene.step(60);
        expect(scene.y()).toBeCloseTo(0.5, 1);
      }
    }
  });

  it("enabled", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(ENABLED);
    for (const at of CASES) {
      const scene = await openRest(at);
      scene.wasm.physics3d_set_collider_enabled(scene.slot, 0, false);
      scene.step(60);
      expect(scene.y()).toBeLessThan(-1);
      scene.wasm.physics3d_set_collider_enabled(scene.slot, 0, true);
      scene.lift();
      scene.step(60);
      expect(scene.y()).toBeCloseTo(0.5, 1);
    }
  });

  it("sensor", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SENSOR);
    for (const at of CASES) {
      const scene = await openRest(at);
      scene.wasm.physics3d_set_collider_sensor(scene.slot, 0, true);
      const through = scene.step(60);
      // The contact ends, the overlap starts, and ends once the body has fallen out.
      expect(through.map((event) => event.started)).toEqual([false, true, false]);
      // Free fall for one second: nothing pushes the body.
      expect(scene.vy()).toBeCloseTo(-9.81, 0);
      scene.wasm.physics3d_set_collider_sensor(scene.slot, 0, false);
      scene.lift();
      const back = scene.step(60);
      expect(back.map((event) => event.started)).toEqual([true]);
      expect(scene.y()).toBeCloseTo(0.5, 1);
    }
  });

  it("sensor state", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(SENSOR);
    expect(PHYSICS3D_WASM_EXPORTS).toContain(ENABLED);
    for (const asleep of [false, true]) {
      for (const by of ["sensor", "enabled"] as const) {
        const world = await openWorld(0);
        const { wasm } = world;
        const [zone, ball] = [world.slot(), world.slot()];
        const room = { a: 5, b: 5, c: 5, flags: 1 };
        world.build([
          { slot: zone, kind: 0, pose: [0, 0, 0], colliders: [room] },
          { slot: ball, mass: 1, pose: [0, 0, 0], colliders: [{ kind: 1, a: 0.5 }] },
        ]);
        world.step(asleep ? 240 : 1);
        expect(wasm.physics3d_is_body_sleeping(ball)).toBe(asleep);
        const state = () => wasm.physics3d_get_sensor_state(zone, 0);
        const set = (on: boolean) => {
          if (by === "sensor") wasm.physics3d_set_collider_sensor(zone, 0, on);
          else wasm.physics3d_set_collider_enabled(zone, 0, on);
        };
        expect(state()).toBe(INSIDE);
        set(false);
        // The setter clears nothing: the end of the overlap does, at the next step.
        expect(state()).toBe(INSIDE);
        world.step(1);
        expect(state()).toBe(0n);
        set(true);
        world.step(1);
        expect(state()).toBe(INSIDE);
        set(false);
        set(true);
        expect(state()).toBe(INSIDE);
        world.step(1);
        expect(state()).toBe(INSIDE);
        set(true);
        world.step(1);
        expect(state()).toBe(INSIDE);
      }
    }

    // The zone over another sensor: the end of a solid contact is not the end of that overlap.
    const world = await openWorld(0);
    const { wasm } = world;
    const [zone, other, ball] = [world.slot(), world.slot(), world.slot()];
    const room = { a: 5, b: 5, c: 5, flags: 1 };
    const inner = { kind: 1, a: 0.5, flags: 1 };
    world.build([
      { slot: zone, kind: 0, pose: [0, 0, 0], colliders: [room] },
      { slot: other, mass: 1, pose: [0, 0, 0], colliders: [inner] },
      { slot: ball, mass: 1, pose: [0, 20, 0], colliders: [{ kind: 1, a: 0.5 }] },
    ]);
    const state = () => wasm.physics3d_get_sensor_state(zone, 0);
    /** Puts the ball at height `y`, at rest, and tells what starts and ends on the zone. */
    const move = (y: number) => {
      wasm.physics3d_set_body_state(ball, 0, y, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0);
      return world
        .step(1)
        .filter((event) => [event.slotA, event.slotB].includes(ball))
        .map((event) => event.started);
    };
    world.step(1);
    expect(state()).toBe(INSIDE);
    wasm.physics3d_set_collider_sensor(zone, 0, false);
    expect(move(5.45)).toEqual([true]);
    expect(move(20)).toEqual([false]);
    expect(state()).toBe(INSIDE);
    wasm.physics3d_set_collider_sensor(zone, 0, true);
    world.step(2);
    expect(state()).toBe(INSIDE);
  });

  it("sibling stays", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toEqual(
      expect.arrayContaining([MATERIAL, GROUPS, ENABLED, SENSOR]),
    );
    const awake = { target: "body", asleep: false } as const;
    const pair = [-1, 1].map((x) => ({ a: 0.5, b: 0.5, c: 0.5, x }));
    const drops = [
      ({ wasm, body }: Scene) => wasm.physics3d_set_collider_groups(body, 1, 0, 0),
      ({ wasm, body }: Scene) => wasm.physics3d_set_collider_enabled(body, 1, false),
      ({ wasm, body }: Scene) => wasm.physics3d_set_collider_sensor(body, 1, true),
    ];
    for (const drop of drops) {
      const scene = await openRest({ ...awake, body: pair });
      drop(scene);
      scene.step(60);
      // The sibling still holds the body, and holds nothing once it is off too.
      expect(scene.y()).toBeCloseTo(0.5, 1);
      scene.wasm.physics3d_set_collider_enabled(scene.body, 0, false);
      scene.step(60);
      expect(scene.y()).toBeLessThan(-1);
    }

    // One change, then each of the three other setters there and back: the change stays.
    const setters = ["material", "groups", "enabled", "sensor"] as const;
    for (const kept of setters) {
      const body = [{ a: 0.5, b: 0.5, c: 0.5, friction: 1 }];
      const scene = await openRest({ ...awake, gravityX: 2, body, ground: { friction: 0 } });
      const { wasm, body: slot } = scene;
      const change = {
        material: () => wasm.physics3d_set_collider_material(slot, 0, 0, 0),
        groups: () => wasm.physics3d_set_collider_groups(slot, 0, 0, 0),
        enabled: () => wasm.physics3d_set_collider_enabled(slot, 0, false),
        sensor: () => wasm.physics3d_set_collider_sensor(slot, 0, true),
      };
      const roundTrip = {
        material: () => {
          wasm.physics3d_set_collider_material(slot, 0, 0.9, 0);
          wasm.physics3d_set_collider_material(slot, 0, 1, 0);
        },
        groups: () => {
          wasm.physics3d_set_collider_groups(slot, 0, ALL, 0);
          wasm.physics3d_set_collider_groups(slot, 0, ALL, ALL);
        },
        enabled: () => {
          wasm.physics3d_set_collider_enabled(slot, 0, false);
          wasm.physics3d_set_collider_enabled(slot, 0, true);
        },
        sensor: () => {
          wasm.physics3d_set_collider_sensor(slot, 0, true);
          wasm.physics3d_set_collider_sensor(slot, 0, false);
        },
      };
      change[kept]();
      for (const other of setters) if (other !== kept) roundTrip[other]();
      scene.step(60);
      if (kept === "material") expect(scene.vx()).toBeGreaterThan(1.5);
      else expect(scene.y()).toBeLessThan(-1);
    }
  });

  it("dormant entity", async () => {
    expect(PHYSICS3D_WASM_EXPORTS).toContain(ENABLED);
    const world = await openWorld();
    const { engine, wasm } = world;
    world.floor();
    const id = engine.createEntity();
    engine.addComponent(id, Row, { v: 1 });
    const slot = entityIndex(id);
    const colliders = [{ a: 0.5, b: 0.5, c: 0.5 }];
    world.build([{ slot, mass: 1, pose: [0, 3, 0], vx: 3, fixedRotation: true, colliders }]);
    expect(setEntityDormant(engine, id, true)).toBe(true);
    // The step marks the collider off with its body: the toggle below starts from there.
    world.step(1);
    wasm.physics3d_set_collider_enabled(slot, 0, false);
    wasm.physics3d_set_collider_enabled(slot, 0, true);
    const ball = world.slot();
    world.build([{ slot: ball, mass: 1, pose: [0, 5, 0], colliders: [{ kind: 1, a: 0.5 }] }]);
    const events = world.step(90);
    // The ball falls through the place of the dormant box, down to the floor.
    expect(world.y(ball)).toBeCloseTo(0.5, 1);
    expect(events.filter((event) => event.slotA === slot || event.slotB === slot)).toEqual([]);
    expect(world.y(slot)).toBe(3);
    wasm.physics3d_remove_body(ball);
    expect(setEntityDormant(engine, id, false)).toBe(true);
    expect(world.state(slot)?.[7]).toBe(3);
    world.step(90);
    expect(world.y(slot)).toBeCloseTo(0.5, 1);
  });
});

type Scene = Awaited<ReturnType<typeof openRest>>;
