import { expect, it } from "vitest";

it("physics3d module meta names the physics3d core build", async () => {
  const loaded = await import("@gwenjs/physics3d/module");
  expect(loaded.default.meta.coreBuild).toEqual({ id: "physics3d" });
  expect(loaded.default.meta.name).toBe("@gwenjs/physics3d");
  expect(loaded.default.meta.configKey).toBe("physics3d");
});
