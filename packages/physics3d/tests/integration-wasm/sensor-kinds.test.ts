/**
 * A 3D sensor reports every kind of body, kinematic and fixed ones included. Two solid bodies of
 * those kinds stay silent. Real `gwen-core` WASM.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import type { EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";
import { disposeWorlds, openWorld as openBuildWorld } from "../support/build-world";

const BOX = { type: "box" as const, halfX: 0.5, halfY: 0.5, halfZ: 0.5 };
const at = (x: number) => ({ x, y: 0, z: 0 });
const STEP = 1 / 60;

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
  await disposeWorlds();
});

/** A world driven by the public service. Contacts are read from `physics:collision`. */
async function openWorld() {
  const handle = await createRealEngine({ variant: "physics3d", maxEntities: 32, physicsHz: 60 });
  const { engine } = handle;
  try {
    await engine.use(Physics3DPlugin({ gravity: at(0) }));
    opened.push(handle);
  } finally {
    if (!opened.includes(handle)) await handle.dispose();
  }
  const physics = engine.inject("physics3d");
  const names = new Map<EntityId, string>();
  /** `"started a+b"` or `"stopped a+b"`, one per contact. */
  const seen: string[] = [];
  engine.hooks.hook("physics:collision", (contacts) => {
    for (const { entityA, entityB, started } of contacts) {
      const pair = [names.get(entityA), names.get(entityB)].sort().join("+");
      seen.push(`${started ? "started" : "stopped"} ${pair}`);
    }
  });
  const body = (name: string, kind: "fixed" | "kinematic", x: number, isSensor = false) => {
    const entity = engine.createEntity();
    names.set(entity, name);
    physics.createBody(entity, { kind, initialPosition: at(x) });
    physics.addCollider(entity, { shape: BOX, isSensor });
    return entity;
  };
  const advance = () => handle.advance(3, STEP);
  return { physics, body, seen, advance };
}

describe("physics3d sensors against every body kind through the real WASM", () => {
  it("a kinematic hero moved into a fixed coin starts and ends one contact", async () => {
    const world = await openWorld();
    world.body("coin", "fixed", 0, true);
    const hero = world.body("hero", "kinematic", 5);
    await world.advance();
    expect(world.seen, "apart").toEqual([]);

    world.physics.setKinematicPosition(hero, at(0));
    await world.advance();
    expect(world.seen, "moved into the coin").toEqual(["started coin+hero"]);

    world.physics.setKinematicPosition(hero, at(5));
    await world.advance();
    expect(world.seen, "moved away").toEqual(["started coin+hero", "stopped coin+hero"]);
  });

  it("a sensor on a kinematic hero reports fixed and kinematic bodies", async () => {
    const world = await openWorld();
    world.body("hero", "kinematic", 0, true);
    world.body("wall", "fixed", 0);
    world.body("platform", "kinematic", 0);
    await world.advance();
    expect(world.seen.sort()).toEqual(["started hero+platform", "started hero+wall"]);
  });

  it("only the sensor reports among still bodies", async () => {
    const world = await openWorld();
    world.body("left", "kinematic", 0);
    world.body("right", "kinematic", 0);
    world.body("wall", "fixed", 10);
    world.body("platform", "kinematic", 10);
    world.body("coin", "fixed", 20, true);
    world.body("visitor", "kinematic", 20);
    await world.advance();
    expect(world.seen, "the solid pairs must stay silent").toEqual(["started coin+visitor"]);
  });

  it("a live sensor switch starts and ends one still pair", async () => {
    const world = await openBuildWorld(0);
    const box = world.slot();
    const hero = world.slot();
    const stranger = world.slot();
    // The box collides with the layer of the hero. Neither it nor the stranger lists the other.
    const part = (membership: number, filter: number) => [
      { a: 0.5, b: 0.5, c: 0.5, membership, filter },
    ];
    world.build([
      { slot: box, kind: 0, pose: [0, 0, 0], colliders: part(0b001, 0b010) },
      { slot: hero, kind: 2, pose: [0, 0, 0], colliders: part(0b010, 0b001) },
      { slot: stranger, kind: 2, pose: [0, 0, 0], colliders: part(0b100, 0b000) },
    ]);
    const pair = (started: boolean, a: number, b: number) =>
      `${started ? "started" : "stopped"} ${Math.min(a, b)}+${Math.max(a, b)}`;
    const step = () => world.step(1).map((e) => pair(e.started, e.slotA, e.slotB));
    const setSensor = (on: boolean) => world.wasm.physics3d_set_collider_sensor(box, 0, on);

    const log = [step()];
    setSensor(true);
    log.push(step());
    setSensor(true);
    log.push(step());
    setSensor(false);
    log.push(step());
    setSensor(false);
    log.push(step());
    setSensor(true);
    log.push(step());
    expect(log).toEqual([
      [], // solid: nothing
      [pair(true, box, hero)], // made a sensor, nothing moved
      [], // made a sensor again
      [pair(false, box, hero)], // made solid
      [], // made solid again
      [pair(true, box, hero)], // a sensor once more
    ]);
  });
});
