/**
 * A 3D box hero on a floor 100 m wide: real WASM, real `defineActor`, dev and production.
 * The hero is 0.8 x 2 x 0.8 m, so it rests at y 1.02: its half height and its skin.
 */
import { afterEach, describe, expect, it } from "vitest";

import { useTransform3D } from "#gwen/actor";
import { onUpdate } from "#gwen/system";
import { useBoxCollider } from "../../src/composables/use-box-collider";
import { useCharacterController } from "../../src/composables/use-character-controller";
import { useStaticBody } from "../../src/composables/use-static-body";
import { disposeActorWorlds, openActorWorld } from "../support/actor-world";

afterEach(disposeActorWorlds);

/** Step height and snap distance: neither, each alone, and both. */
const CASES = [
  { stepHeight: 0, snapToGround: 0 },
  { stepHeight: 0.35, snapToGround: 0 },
  { stepHeight: 0, snapToGround: 0.2 },
  { stepHeight: 0.35, snapToGround: 0.2 },
];

/** Where the hero is after 60 pictures, with gravity added at each one, on the ground too. */
async function heightAfter(options: (typeof CASES)[number]): Promise<number> {
  const world = await openActorWorld(-10, 60);
  await world.spawn(() => {
    useTransform3D().setPosition(0, -0.5, 0);
    useStaticBody();
    useBoxCollider({ w: 100, h: 1, d: 100 });
  }, "Floor");
  await world.advance(1);
  // It starts above its rest height: a hero that does not move fails too.
  const hero = await world.spawn(() => {
    useTransform3D().setPosition(0, 1.5, 0);
    const controller = useCharacterController(options);
    useBoxCollider({ w: 0.8, h: 2, d: 0.8 });
    const velocity = { x: 0, y: 0, z: 0 };
    onUpdate((dt) => {
      velocity.y = controller.grounded ? -20 * dt : velocity.y - 20 * dt;
      controller.move(velocity, dt);
    });
  }, "Hero");
  await world.advance(60);
  return world.physics.getBodyState(hero)?.position.y ?? Number.NaN;
}

describe("a big floor in 3D", () => {
  it("a box hero stays on a floor of 100 m", async () => {
    const off: { options: (typeof CASES)[number]; y: number }[] = [];
    for (const options of CASES) {
      const y = await heightAfter(options);
      // Negated, so a height that is not a number fails the case too.
      if (!(Math.abs(y - 1.02) <= 0.01)) off.push({ options, y });
      await disposeActorWorlds();
    }
    expect(off).toEqual([]);
  });
});
