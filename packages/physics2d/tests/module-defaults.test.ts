import { describe, expect, it } from "vitest";

describe("@gwenjs/physics2d module", () => {
  it("module defaults are the plugin defaults", async () => {
    const config = await import("../src/config");
    expect(config.PHYSICS2D_DEFAULTS).toBeDefined();
    const loaded = await import("@gwenjs/physics2d/module");
    expect(loaded.default.defaults).toBe(config.PHYSICS2D_DEFAULTS);
    expect(Object.isFrozen(loaded.default.defaults)).toBe(true);
  });
});
