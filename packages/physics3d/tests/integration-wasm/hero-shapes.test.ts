/**
 * A 3D hero whose collider sits off its body: real WASM, real `defineActor`, dev and production.
 * The hero is a capsule of radius 0.3 and height 1, 1.6 m from end to end.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCapsuleCollider } from "../../src/composables/use-capsule-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useStaticBody } from "../../src/composables/use-static-body";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

interface Block {
  at: [number, number, number];
  size: [number, number, number];
}

/** A floor, its top at `y = 0`. */
const FLOOR: Block = { at: [0, -0.5, 0], size: [8, 1, 8] };

/** Where the body of the hero is after `frames` at `vx`, under gravity. */
async function after(
  offset: { offsetX?: number; offsetY: number },
  blocks: Block[],
  vx: number,
  frames: number,
): Promise<{ x: number; y: number }> {
  const world = await openActorWorld(-10, 60);
  for (const [i, block] of [FLOOR, ...blocks].entries()) {
    await world.spawn(() => {
      useTransform3D().setPosition(...block.at);
      useStaticBody();
      useBoxCollider({ w: block.size[0], h: block.size[1], d: block.size[2] });
    }, `Block${i}`);
  }
  await world.advance(1);
  const hero = await world.spawn(() => {
    useTransform3D().setPosition(0, 1.5, 0);
    const controller = useCharacterController();
    useCapsuleCollider({ radius: 0.3, height: 1, ...offset });
    const velocity = { x: 0, y: 0, z: 0 };
    let frame = 0;
    onUpdate((dt) => {
      velocity.x = frame++ < 90 ? 0 : vx;
      velocity.y = controller.grounded ? -20 * dt : velocity.y - 20 * dt;
      controller.move(velocity, dt);
    });
  }, "Hero");
  await world.advance(90 + frames);
  const at = world.physics.getBodyState(hero)?.position;
  return { x: at?.x ?? Number.NaN, y: at?.y ?? Number.NaN };
}

describe("a hero whose collider sits off its body", () => {
  it("a hero with its origin at its feet rests on the floor", async () => {
    const at = await after({ offsetY: 0.8 }, [], 0, 0);
    expect(at.y).toBeCloseTo(0.02, 2);
  });

  it("stops where a collider to one side touches a wall", async () => {
    // The face of the wall is at 3: less the offset, the radius and the skin.
    const wall: Block = { at: [3.5, 2, 0], size: [1, 4, 10] };
    const at = await after({ offsetX: 1, offsetY: 0.8 }, [wall], 3, 90);
    expect(at.x).toBeCloseTo(1.68, 2);
  });

  it("climbs a step with its feet", async () => {
    const step: Block = { at: [3, 0.15, 0], size: [4, 0.3, 4] };
    const at = await after({ offsetY: 0.8 }, [step], 3, 60);
    expect(at.x).toBeGreaterThan(2.5);
    expect(at.y).toBeCloseTo(0.32, 1);
  });
});
