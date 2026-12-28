/**
 * A sensor adds no weight to a 3D body, on the real WASM. Each scene has a twin crate with none.
 */
import { afterEach, describe, expect, it } from "vitest";

import type { BoxColliderOptions, DynamicBodyOptions } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

/** A sensor 4 m wide around the 1 m crate: 64 times its volume. */
const AROUND = { w: 4, h: 4, d: 4 };

const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 100) / 100 + 0;

function useCrate(options: DynamicBodyOptions<"3d">, sensor?: BoxColliderOptions<"3d">) {
  useDynamicBody(options);
  useBoxCollider({ w: 1, h: 1, d: 1 });
  if (sensor) useBoxCollider({ ...sensor, sensor: true });
}

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** A crate with `sensor` and its twin with none, 10 m apart along z. */
async function pair(
  world: World,
  sensor: BoxColliderOptions<"3d">,
  { x = 0, ...options }: DynamicBodyOptions<"3d"> & { x?: number } = {},
) {
  const spawn = (z: number, shape?: BoxColliderOptions<"3d">) =>
    world.spawn(() => void useCrate({ ...options, initialPosition: { x, y: 0, z } }, shape));
  return { crate: await spawn(0, sensor), twin: await spawn(10) };
}

describe("a sensor on a 3D body", () => {
  it("a big sensor around a crate changes no speed after an impulse, with a mass or none", async () => {
    const world = await openActorWorld(0);
    const given = await pair(world, AROUND, { mass: 4 });
    const none = await pair(world, AROUND, { x: 10 });
    await world.advance(1);
    const speedAfter = (id: EntityId) => {
      world.physics.applyImpulse(id, { x: 2 });
      return round(world.velocity(id)?.x);
    };

    expect({
      mass4: { crate: speedAfter(given.crate), twin: speedAfter(given.twin) },
      noMass: { crate: speedAfter(none.crate), twin: speedAfter(none.twin) },
    }).toEqual({
      mass4: { crate: 0.5, twin: 0.5 },
      noMass: { crate: 2, twin: 2 },
    });
  });
});
