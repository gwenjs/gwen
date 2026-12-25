import { describe, expect, it } from "vitest";

import { defineComponent } from "#gwen/core";
import { Types, type EntityId } from "@gwenjs/schema";
import { defineActor, definePrefab, useActor } from "#gwen/actor";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import { Physics2DPlugin, useBoxCollider, useDynamicBody } from "@gwenjs/physics2d";

const DT = 1 / 60;

const Marker = defineComponent({
  name: "Physics2dWasmGravityMarker",
  schema: { v: Types.u32 },
  defaults: { v: 0 },
});

const Prefab = definePrefab([{ def: Marker, defaults: { v: 0 } }]);

const Ball = defineActor(Prefab, () => {
  useDynamicBody();
  useBoxCollider({ w: 1, h: 1 });
  return {};
});

async function withBody(
  run: (handle: RealEngineHandle, id: EntityId) => Promise<void>,
): Promise<void> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 64 });
  try {
    const { engine } = handle;
    await engine.use(
      Physics2DPlugin({ pixelsPerMeter: 1, gravity: { x: 0, y: 20 }, maxEntities: 64 }),
    );
    await engine.use(Ball.plugin);
    const id = engine.run(() => useActor(Ball).spawn());
    await run(handle, id);
  } finally {
    await handle.dispose();
  }
}

function yOf(handle: RealEngineHandle, id: EntityId): number {
  const found = handle.engine.inject("physics2d").getPosition(id);
  if (found === null) {
    throw new Error("expected a physics2d body position");
  }
  return found.y;
}

describe("physics2d real wasm gravity", () => {
  it("zero frames leave the 2D body in place", async () => {
    await withBody(async (handle, id) => {
      const before = yOf(handle, id);
      await handle.advance(0, DT);
      expect(yOf(handle, id)).toBe(before);
    });
  });

  it("a dynamic body falls along gravity on the real 2D engine", async () => {
    await withBody(async (handle, id) => {
      const before = yOf(handle, id);
      await handle.advance(30, DT);
      expect(yOf(handle, id)).toBeGreaterThan(before);
    });
  });
});
