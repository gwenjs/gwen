/**
 * Plain JS: a consumer without types hands `createBody` a number instead of an `EntityId`.
 * The service must throw a `GwenError` itself and keep no body, with no helper between the call and the service.
 */
import { describe, expect, it } from "vitest";

import { GwenError } from "@gwenjs/schema";
import { createRealEngine } from "@gwenjs/core/testing";
import { Physics3DPlugin } from "../../src/plugin/index";

describe("Physics3D entity API guards on real wasm, called from JS", () => {
  it("throws GwenError when createBody receives a number id", async () => {
    const handle = await createRealEngine({ variant: "physics3d", maxEntities: 16 });
    try {
      const { engine } = handle;
      await engine.use(Physics3DPlugin());
      const service = engine.inject("physics3d");
      expect(() => {
        service.createBody(1);
      }).toThrow(GwenError);
      expect(() => {
        service.createBody(1);
      }).toThrow(expect.objectContaining({ code: "CORE:INVALID_ENTITY_ID" }));
      expect(service.getBodyCount()).toBe(0);
    } finally {
      await handle.dispose();
    }
  });
});
