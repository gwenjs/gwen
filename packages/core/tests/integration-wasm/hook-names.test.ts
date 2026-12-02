import { expect, it } from "vitest";
import type { GwenErrorPayload } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import { GwenHookNameError } from "../../src/engine/engine-errors";
import { defineComponent, Types } from "../../src/schema";
import { Physics2DPlugin } from "../../../physics2d/src/plugin/index";
import { createPhysicsKinematicSyncSystem as createSync2d } from "../../../physics2d/src/systems";
import { Physics3DPlugin } from "../../../physics3d/src/plugin/index";
import { createPhysicsKinematicSyncSystem as createSync3d } from "../../../physics3d/src/systems";

declare const __GWEN_DEV__: boolean;

const Position2D = defineComponent({
  name: "HookNamePos2D",
  schema: { x: Types.f32, y: Types.f32 },
  defaults: { x: 0, y: 0 },
});

const Position3D = defineComponent({
  name: "HookNamePos3D",
  schema: { x: Types.f32, y: Types.f32, z: Types.f32 },
  defaults: { x: 0, y: 0, z: 0 },
});

it("::physics2d and physics3d install and run one frame with no hook-name error", async () => {
  expect(typeof GwenHookNameError).toBe("function");
  const plane = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
  const space = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
  try {
    const codes2: string[] = [];
    const off2 = plane.engine.errors.on((event) => {
      codes2.push(event.code);
    });
    const codes3: string[] = [];
    const off3 = space.engine.errors.on((event) => {
      codes3.push(event.code);
    });
    try {
      await plane.engine.use(Physics2DPlugin());
      await plane.engine.use(createSync2d({ positionComponent: Position2D }));
      await plane.advance(1, 1 / 60);
      await space.engine.use(Physics3DPlugin());
      await space.engine.use(createSync3d({ positionComponent: Position3D })());
      await space.advance(1, 1 / 60);
      expect(codes2.filter((code) => code !== "CORE:QUERY_PER_ENTITY_PATH")).toEqual([]);
      expect(codes3.filter((code) => code !== "CORE:QUERY_PER_ENTITY_PATH")).toEqual([]);
    } finally {
      off2();
      off3();
    }
  } finally {
    await plane.dispose();
    await space.dispose();
  }
});

it.runIf(__GWEN_DEV__)(
  "kinematic sync of physics2d and physics3d raises one per-entity warning per engine in dev",
  async () => {
    const plane = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
    try {
      const space = await createRealEngine({ variant: "physics3d", maxEntities: 32 });
      try {
        const events2: GwenErrorPayload[] = [];
        const off2 = plane.engine.errors.on((event) => {
          if (event.code === "CORE:QUERY_PER_ENTITY_PATH") events2.push(event);
        });
        const events3: GwenErrorPayload[] = [];
        const off3 = space.engine.errors.on((event) => {
          if (event.code === "CORE:QUERY_PER_ENTITY_PATH") events3.push(event);
        });
        try {
          await plane.engine.use(Physics2DPlugin());
          await plane.engine.use(createSync2d({ positionComponent: Position2D }));
          await plane.advance(3, 1 / 60);
          await space.engine.use(Physics3DPlugin());
          await space.engine.use(createSync3d({ positionComponent: Position3D })());
          await space.advance(3, 1 / 60);
          for (const events of [events2, events3]) {
            expect(events).toHaveLength(1);
            expect(events[0]?.context?.["api"]).toBe("createLiveQuery");
            expect(events[0]?.context?.["phase"]).toBe("engine:before-update");
          }
        } finally {
          off2();
          off3();
        }
      } finally {
        await space.dispose();
      }
    } finally {
      await plane.dispose();
    }
  },
);
