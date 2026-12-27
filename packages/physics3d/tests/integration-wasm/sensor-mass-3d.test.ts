/**
 * What a sensor does to the mass of a 3D body, on the real WASM: it adds no weight, but its shape
 * counts for the centre of mass and the inertia. Each scene has a twin crate with no sensor.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onUpdate } from "#gwen/system";
import type { BoxColliderOptions, DynamicBodyOptions } from "@gwenjs/physics-core";
import type { EntityId } from "@gwenjs/schema";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import { useStaticBody } from "../../src/composables/use-static-body";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

/** A sensor 4 m wide around the 1 m crate: 64 times its volume. */
const AROUND = { w: 4, h: 4, d: 4 };
/** A 1 m sensor beside the crate: the two shapes have their middle at x = 0.75, past the base. */
const IN_FRONT = { w: 1, h: 1, d: 1, offsetX: 1.5 };

const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 100) / 100 + 0;

function useCrate(options: DynamicBodyOptions<"3d">, sensor?: BoxColliderOptions<"3d">) {
  const body = useDynamicBody(options);
  useBoxCollider({ w: 1, h: 1, d: 1 });
  if (sensor) useBoxCollider({ ...sensor, sensor: true });
  return body;
}

type World = Awaited<ReturnType<typeof openActorWorld>>;

/** A crate with `sensor` and its twin with none, 10 m apart along z. */
async function pair(
  world: World,
  sensor: BoxColliderOptions<"3d">,
  { x = 0, y = 0, ...options }: DynamicBodyOptions<"3d"> & { x?: number; y?: number } = {},
  each: (body: ReturnType<typeof useCrate>) => void = () => {},
) {
  const spawn = (z: number, shape?: BoxColliderOptions<"3d">) =>
    world.spawn(() => each(useCrate({ ...options, initialPosition: { x, y, z } }, shape)));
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

  it("a sensor in front of a crate moves its centre of mass, and the crate tips on the floor", async () => {
    const world = await openActorWorld(-10);
    await world.spawn(() => {
      useStaticBody();
      useBoxCollider({ w: 40, h: 1, d: 40, offsetY: -0.5 });
    });
    // 0.1 m above the floor: at the impulse nothing but the impulse sets the speed along x.
    const { crate, twin } = await pair(world, IN_FRONT, { y: 0.6 });
    await world.advance(1);
    // Away from the sensor.
    const pushed = (id: EntityId) => {
      world.physics.applyImpulse(id, { x: -1 });
      return round(world.velocity(id)?.x);
    };
    const speeds = { crate: pushed(crate), twin: pushed(twin) };
    await world.advance(300);
    const rest = (id: EntityId) => {
      const state = world.physics.getBodyState(id);
      const q = state?.rotation;
      const spin = state?.angularVelocity;
      return {
        rotation: [q?.x, q?.y, q?.z, q?.w].map(round).join(),
        spin: [spin?.x, spin?.y, spin?.z].map(round).join(),
      };
    };

    expect({ speeds, crate: rest(crate), twin: rest(twin) }).toEqual({
      speeds: { crate: -1, twin: -1 },
      // A quarter turn about z: the top of the crate now faces the sensor's side.
      crate: { rotation: "0,0,-0.71,0.71", spin: "0,0,0" },
      twin: { rotation: "0,0,0,1", spin: "0,0,0" },
    });
  });

  it("a big sensor around a crate adds inertia, and the same torque turns it slower", async () => {
    const world = await openActorWorld(0);
    const { crate, twin } = await pair(world, AROUND, {}, (body) =>
      onUpdate(() => body.applyTorque(0, 1, 0)),
    );
    await world.advance(61); // 60 steps of 1 N·m: the last call is not flushed yet.
    const spin = (id: EntityId) => round(world.physics.getAngularVelocity(id)?.y);

    expect({ crate: spin(crate), twin: spin(twin) }).toEqual({ crate: 0.38, twin: 6 });
  });
});
