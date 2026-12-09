import { describe, expect, it } from "vitest";
import { createRealEngine } from "./harness.js";

/**
 * The physics members left the core bridge. Physics stays a surface a plugin declares, read with
 * `useWasmSurface(...)` (`.variant`, `.exports`), so the bridge holds neither name on any build.
 */
describe("bridge members removed with the physics surface", () => {
  it("light bridge lacks both members", async () => {
    const handle = await createRealEngine({ variant: "light", maxEntities: 8 });
    try {
      expect({
        hasPhysics: "hasPhysics" in handle.bridge,
        getPhysicsBridge: "getPhysicsBridge" in handle.bridge,
      }).toEqual({ hasPhysics: false, getPhysicsBridge: false });
    } finally {
      await handle.dispose();
    }
  });

  it("physics2d bridge lacks both members", async () => {
    const handle = await createRealEngine({ variant: "physics2d", maxEntities: 8 });
    try {
      expect({
        hasPhysics: "hasPhysics" in handle.bridge,
        getPhysicsBridge: "getPhysicsBridge" in handle.bridge,
      }).toEqual({ hasPhysics: false, getPhysicsBridge: false });
    } finally {
      await handle.dispose();
    }
  });
});
