/** 1,000 bodies in one call against 1,000 calls of one body, on the real WASM. */
import { afterEach, describe, expect, it } from "vitest";

import * as layout from "../../src/plugin/body-record";
import type { Body } from "../support/body-record";
import { disposeWorlds, openWorld, type World } from "../support/build-world";

afterEach(disposeWorlds);

/** 25 rows of 20 pairs. The boxes of a pair overlap; a fixed row every fifth one stops the rest. */
function scene(world: World): Body[] {
  return Array.from({ length: 1000 }, (_, i): Body => {
    const [row, column] = [Math.floor(i / 40), i % 40];
    const kind = row % 5 === 0 ? 0 : i % 11 === 0 ? 2 : 1;
    const sensor = { kind: 2, a: 0.2, b: 0.6, flags: layout.COLLIDER_FLAG_SENSOR };
    return {
      slot: world.slot(),
      kind,
      pose: [Math.floor(column / 2) * 4 + (column % 2) * 0.9, row * 2.5, (i % 4) * 0.1],
      rotation: [0, (i % 6) * 0.1, 0, 1],
      mass: i % 2 === 0 ? 0 : 3,
      gravityScale: 1 + (i % 3) * 0.25,
      linearDamping: (i % 5) * 0.1,
      angularDamping: (i % 4) * 0.1,
      vx: (i % 5) - 2,
      vz: (i % 3) - 1,
      spin: [0, i % 2, (i % 3) * 0.5],
      fixedRotation: i % 7 === 0,
      ccd: i % 13 === 0,
      colliders: [
        { a: 0.5, b: 0.5, c: 0.5, density: 1 + (i % 4), restitution: 0.3 },
        { kind: 1, a: 0.25, y: 0.6, z: 0.2 },
        ...(i % 3 === 0 ? [sensor] : []),
      ],
    };
  });
}

/** The states after the build and after 60 steps, and every event with its ids. */
async function run(calls: "one" | "many") {
  const world = await openWorld(-9.81, { maxEntities: 1024 });
  const bodies = scene(world);
  if (calls === "one") world.build(bodies);
  else for (const body of bodies) world.build([body]);
  const states = () => bodies.map((body) => world.state(body.slot));
  const built = states();
  const events = world.step(60);
  return { built, stepped: states(), events };
}

describe("physics3d bulk build through the real WASM", () => {
  it("1,000 bodies in one call give the same world as 1,000 calls", async () => {
    const apart = await run("many");
    const bulk = await run("one");
    expect(apart.built).not.toContain(null);
    expect(apart.events.length).toBeGreaterThan(500);
    expect(bulk.built).toEqual(apart.built);
    expect(bulk.stepped).toEqual(apart.stepped);
    expect(bulk.events).toEqual(apart.events);
  }, 60_000);
});
