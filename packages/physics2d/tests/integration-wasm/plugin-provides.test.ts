/**
 * Official physics plugins on a real engine: option issues, duplicate
 * provides, and removal of the physics2d key.
 */
import { describe, expect, it } from "vitest";
import {
  defineComponent,
  GwenPluginDependencyError,
  GwenPluginOptionsError,
  GwenPluginProvideError,
} from "#gwen/core";
import { Types } from "@gwenjs/schema";
import { createRealEngine, type RealEngineHandle } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics2DPlugin } from "../../src/plugin/index";
import { createPhysicsKinematicSyncSystem } from "../../src/systems";

const Position2D = defineComponent({
  name: "plugin-provides-position-2d",
  schema: { x: Types.f32, y: Types.f32 },
});

async function withPhysics2D(body: (handle: RealEngineHandle) => Promise<void>): Promise<void> {
  const handle = await createRealEngine({ variant: "physics2d", maxEntities: 32 });
  try {
    await body(handle);
  } finally {
    await handle.dispose();
  }
}

describe("official physics plugin provides", () => {
  it("physics2d with an invalid option rejects CORE:PLUGIN_OPTIONS_INVALID and provides nothing", async () => {
    await withPhysics2D(async (handle) => {
      let caught: unknown;
      try {
        await handle.engine.use(Physics2DPlugin({ pixelsPerMeter: 0 }));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenPluginOptionsError);
      if (!(caught instanceof GwenPluginOptionsError)) return;
      expect(caught.code).toBe("CORE:PLUGIN_OPTIONS_INVALID");
      expect(caught.issues[0]?.path).toBe("pixelsPerMeter");
      expect(handle.engine.tryInject("physics2d")).toBeUndefined();
    });
  });

  it("two physics2d instances with different names reject CORE:PLUGIN_PROVIDE_DUPLICATE", async () => {
    await withPhysics2D(async (handle) => {
      await handle.engine.use(Physics2DPlugin());
      let caught: unknown;
      try {
        await handle.engine.use({ name: "other", provides: ["physics2d"], setup() {} });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenPluginProvideError);
      if (!(caught instanceof GwenPluginProvideError)) return;
      expect(caught.code).toBe("CORE:PLUGIN_PROVIDE_DUPLICATE");
      expect(caught.keys).toEqual(["physics2d"]);
      expect(caught.owner).toBe("@gwenjs/physics2d");
      expect(handle.engine.tryInject("physics2d")).toBeDefined();
    });
  });

  it("unuse(physics2d) removes the key, then the sync system rejects with a dependency error", async () => {
    await withPhysics2D(async (handle) => {
      await handle.engine.use(Physics2DPlugin());
      await handle.engine.unuse("@gwenjs/physics2d");
      expect(handle.engine.tryInject("physics2d")).toBeUndefined();
      let caught: unknown;
      try {
        await handle.engine.use(
          createPhysicsKinematicSyncSystem({ positionComponent: Position2D }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GwenPluginDependencyError);
      if (!(caught instanceof GwenPluginDependencyError)) return;
      expect(caught.code).toBe("CORE:PLUGIN_DEPENDENCY_MISSING");
      expect(caught.missing).toEqual([{ kind: "service", name: "physics2d" }]);
    });
  });
});
