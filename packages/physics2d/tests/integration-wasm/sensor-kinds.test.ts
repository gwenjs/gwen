/**
 * A 2D sensor reports every kind of body, kinematic and fixed ones included. Two solid bodies of
 * those kinds stay silent. Real `gwen-core` WASM.
 */
import { afterEach, describe, expect, it } from "vitest";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import type { EntityId } from "@gwenjs/schema";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";

const STEP = 1 / 60;

const opened: RealEngineHandle[] = [];
afterEach(async () => {
  for (const handle of opened.splice(0)) await handle.dispose();
});

/** A world driven by the public service. Contacts are read from `physics:collision`. */
async function openWorld() {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32, physicsHz: 60 });
  const { engine } = handle;
  try {
    await engine.use(Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: 0 } }));
    opened.push(handle);
  } finally {
    if (!opened.includes(handle)) await handle.dispose();
  }
  const physics = engine.inject("physics2d");
  const names = new Map<EntityId, string>();
  /** `"started a+b"` or `"stopped a+b"`, one per contact. */
  const seen: string[] = [];
  engine.hooks.hook("physics:collision", (contacts) => {
    for (const { entityA, entityB, started } of contacts) {
      const pair = [names.get(entityA), names.get(entityB)].sort().join("+");
      seen.push(`${started ? "started" : "stopped"} ${pair}`);
    }
  });
  /** A unit box on a new body, at `(x, 0)`. */
  const body = (name: string, kind: "fixed" | "kinematic", x: number, isSensor = false) => {
    const entity = engine.createEntity();
    names.set(entity, name);
    physics.addRigidBody(entity, kind, x, 0);
    physics.addBoxCollider(entity, 0.5, 0.5, { isSensor });
    return entity;
  };
  const advance = () => handle.advance(3, STEP);
  return { physics, body, seen, advance };
}

describe("physics2d sensors against every body kind through the real WASM", () => {
  it("a kinematic hero moved into a fixed coin starts and ends one contact", async () => {
    const world = await openWorld();
    world.body("coin", "fixed", 0, true);
    const hero = world.body("hero", "kinematic", 5);
    await world.advance();
    expect(world.seen, "apart").toEqual([]);

    world.physics.setKinematicPosition(hero, 0, 0);
    await world.advance();
    expect(world.seen, "moved into the coin").toEqual(["started coin+hero"]);

    world.physics.setKinematicPosition(hero, 5, 0);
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
});
