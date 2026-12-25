/**
 * `body.applyTorque()` of `useDynamicBody` on the real WASM: it turns the body by torque x stepped
 * time, and an unsent push does not outlive the body.
 */
import { afterEach, describe, expect, it } from "vitest";

import { onUpdate } from "#gwen/system";
import { useDynamicBody } from "../../src/composables/use-dynamic-body";
import type { DynamicBodyHandle } from "../../src/types/bodies";
import { box, disposeActorWorlds, openActorWorld, useShape } from "../support/actor-world";

afterEach(disposeActorWorlds);

/** N·m. A 1 m cube of 1 kg has an inertia of 1/6 kg·m²: each step of 1/60 s adds 0.1 rad/s. */
const TORQUE = 1;
const round = (value: number | undefined) => Math.round((value ?? Number.NaN) * 100) / 100 + 0;

describe("body.applyTorque()", () => {
  it("torque in onUpdate turns by torque x stepped time", async () => {
    const world = await openActorWorld(0);
    let updates = 0;
    let turning = true;
    const id = await world.spawn(() => {
      const body = useDynamicBody({ mass: 1 });
      useShape(box());
      onUpdate(() => {
        updates += 1;
        if (turning) body.applyTorque(0, TORQUE, 0);
      });
    });
    const seen: [number, number][] = [];
    const frame = async (dt: number) => {
      await world.handle.advance(1, dt);
      seen.push([updates, round(world.physics.getAngularVelocity(id)?.y)]);
    };

    await frame(1 / 60); // One step: nothing is flushed yet.
    await frame(1 / 240); // No step.
    await frame(1 / 60); // One step.
    await frame(1 / 20); // Three steps of time: two run, the third is dropped.
    turning = false;
    await frame(1 / 60); // The last call is flushed.
    await frame(1 / 60);

    expect(seen).toEqual([
      [1, 0],
      [1, 0],
      [2, 0.1],
      [4, 0.3],
      [5, 0.4],
      [6, 0.4],
    ]);
  });

  it("release or disable drops the unsent push", async () => {
    const world = await openActorWorld(0);
    const bodies: DynamicBodyHandle[] = [];
    const setup = (x: number) => () => {
      bodies.push(useDynamicBody({ mass: 1, initialPosition: { x, y: 0, z: 0 } }));
      useShape(box());
    };
    /** Spin about y, and speed along x. */
    const motion = (id: Parameters<typeof world.velocity>[0]) => ({
      spin: round(world.physics.getAngularVelocity(id)?.y),
      speed: round(world.velocity(id)?.x),
    });
    const last = () => bodies[bodies.length - 1];
    /** A torque and a force that no step has used. */
    const push = () => {
      const body = last();
      body?.applyTorque(0, TORQUE, 0);
      body?.applyForce(60, 0, 0);
    };

    const control = await world.spawn(setup(0));
    await world.advance(1);
    push();
    await world.advance(1);

    const disabled = await world.spawn(setup(10));
    await world.advance(1);
    push();
    last()?.disable();
    last()?.enable();
    await world.advance(3);

    // Pushed and released in the actor's last update: no step is left to use it.
    let release: (() => void) | undefined;
    const pool = await world.pooled(() => {
      setup(20)();
      onUpdate(() => {
        release?.();
        release = undefined;
      });
    });
    const first = pool.acquire();
    await world.advance(1);
    release = () => {
      push();
      pool.release(first);
    };
    await world.advance(1);
    const released = pool.acquire();
    await world.advance(3);

    expect({
      control: motion(control),
      disabled: motion(disabled),
      released: motion(released),
    }).toEqual({
      control: { spin: 0.1, speed: 1 },
      disabled: { spin: 0, speed: 0 },
      released: { spin: 0, speed: 0 },
    });
  });
});
