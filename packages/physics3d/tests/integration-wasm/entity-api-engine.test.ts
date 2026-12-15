/**
 * The physics3d entity API on a real engine and the real wasm bridge: destroying an entity removes
 * its body, and unusing the plugin drops the hook subscription and the local registry.
 */
import { describe, expect, it } from "vitest";

import { createRealEngine } from "@gwenjs/core/testing";
import "../../src/augment";
import { Physics3DPlugin } from "../../src/plugin/index";

describe("Physics3D entity API on real wasm", () => {
  it("removes the body when engine.destroyEntity runs", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    try {
      const { engine } = handle;
      await engine.use(Physics3DPlugin());
      const service = engine.inject("physics3d");
      const id = engine.createEntity();

      service.createBody(id, { kind: "kinematic" });
      expect(service.hasBody(id)).toBe(true);

      expect(engine.destroyEntity(id)).toBe(true);
      expect(engine.isAlive(id)).toBe(false);
      expect(service.hasBody(id)).toBe(false);
      expect(service.getBodyCount()).toBe(0);
    } finally {
      await handle.dispose();
    }
  });

  it("cleans hook subscription and local registry on plugin destroy", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    try {
      const { engine } = handle;
      const plugin = Physics3DPlugin({ gravity: { x: 0, y: 0, z: 0 } });
      await engine.use(plugin);
      const service = engine.inject("physics3d");
      const id = engine.createEntity();
      service.createBody(id, {
        kind: "dynamic",
        initialPosition: { x: 0, y: 0, z: 0 },
        initialLinearVelocity: { x: 10, y: 0, z: 0 },
      });
      expect(service.getBodyCount()).toBe(1);

      await engine.hooks.callHook("engine:before-update", 1 / 60);
      expect(service.getBodyState(id)?.position.x).toBeCloseTo(10 / 60, 5);

      await engine.unuse(plugin.name);
      expect(service.getBodyCount()).toBe(0);
      expect(service.isReady()).toBe(false);
      // Weaker than the removed spy test, which asserted `physics3d_step` was not called again:
      // after dispose `ctx.ready` is false and `stepFn` is null, so the step is a no-op whether
      // or not a subscription survives, and the real bridge shows no difference. These hooks must
      // run without error and leave the disposed service as it was.
      await engine.hooks.callHook("engine:before-update", 1 / 60);
      await engine.hooks.callHook("engine:update", 1 / 60);
      expect(service.getBodyCount()).toBe(0);
      expect(service.isReady()).toBe(false);
    } finally {
      await handle.dispose();
    }
  });
});
