/** The 3D actor body on the local backend: the bridge has no body export. */
import { afterEach, describe, expect, it } from "vitest";

import {
  box,
  disposeActorWorlds,
  openActorWorld,
  thrown,
  useBody,
  useRecord,
  useShape,
} from "../support/actor-world";

afterEach(disposeActorWorlds);

describe("the 3D actor body on the local backend", () => {
  it("local build", async () => {
    const world = await openActorWorld(0, true);
    let shape: ReturnType<typeof useShape> | undefined;
    let record: ReturnType<typeof useRecord> | undefined;
    const id = await world.spawn(() => {
      record = useBody("dynamic", { initialLinearVelocity: { x: 3 } });
      shape = useShape(box());
      useShape(box(2));
    });
    expect(world.physics.getBodyState(id)?.linearVelocity.x).toBe(3);
    expect(world.physics.removeCollider(id, 1)).toBe(true);
    const failed = thrown(() => {
      if (shape) shape.enabled = false;
      shape?.setMaterial({ restitution: 1 });
      record?.disable();
      record?.enable();
      shape?.remove();
    });
    expect([failed, world.physics.hasBody(id)]).toEqual([undefined, true]);
  });
});
