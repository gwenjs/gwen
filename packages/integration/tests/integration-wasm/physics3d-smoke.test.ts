import { describe, expect, it } from "vitest";

import { Types, type EntityId } from "@gwenjs/schema";
import { defineComponent } from "#gwen/core";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { Physics3DPlugin, useDynamicBody } from "@gwenjs/physics3d";

const DT = 1 / 60;

const Marker = defineComponent({
  name: "IntegrationPhysics3dSmokeMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

const Ball = defineActor(Prefab, () => {
  useDynamicBody({
    initialPosition: { x: 0, y: 5, z: 0 },
    initialLinearVelocity: { x: 0, y: 0, z: 0 },
  });
  return {};
});

function yOf(handle: RealEngineHandle, id: EntityId): number {
  const state = handle.engine.inject("physics3d").getBodyState(id);
  if (state === undefined) {
    throw new Error("expected a physics3d body position");
  }
  return state.position.y;
}

describe("integration physics3d smoke", () => {
  it("a dynamic body falls on the real 3D engine", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 64 });
    try {
      const { engine } = handle;
      await engine.use(Physics3DPlugin({ gravity: { x: 0, y: -20, z: 0 }, maxEntities: 64 }));
      await engine.use(Ball.plugin);
      const id = engine.run(() => useActor(Ball).spawn());
      const before = yOf(handle, id);
      await handle.advance(0, DT);
      expect(yOf(handle, id)).toBe(before);
      await handle.advance(30, DT);
      expect(yOf(handle, id)).not.toBe(before);
    } finally {
      await handle.dispose();
    }
  });
});
