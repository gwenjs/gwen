import { expect, it } from "vitest";

it("physics2d module meta names the physics2d core build", async () => {
  const loaded = await import("@gwenjs/physics2d/module");
  expect(loaded.default.meta.coreBuild).toEqual({ id: "physics2d" });
  expect(loaded.default.meta.name).toBe("@gwenjs/physics2d");
  expect(loaded.default.meta.configKey).toBe("physics2d");
});
