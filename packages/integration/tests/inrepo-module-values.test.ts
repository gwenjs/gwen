import { describe, expect, it } from "vitest";
import { isGwenModuleBare, isGwenModuleCall, moduleValueName } from "@gwenjs/kit/module";
import { resolveGwenConfig } from "@gwenjs/app/resolve";
import { fileURLToPath } from "node:url";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const CONFIGS = [
  { dir: "../../../examples/hello-3d", module: "@gwenjs/physics3d" },
  { dir: "../../../examples/platformer-2d", module: "@gwenjs/physics2d" },
  { dir: "./fixtures/app-physics2d", module: "@gwenjs/physics2d" },
  { dir: "./fixtures/app-physics2d-uses-3d", module: "@gwenjs/physics2d" },
  { dir: "./fixtures/app-physics3d", module: "@gwenjs/physics3d" },
  { dir: "./fixtures/typed-names", module: "@gwenjs/physics2d" },
] as const;

describe("in-repo module values", () => {
  it("in-repo configs list physics module calls only", async () => {
    for (const { dir, module } of CONFIGS) {
      const resolved = await resolveGwenConfig(here(dir));
      const physics = resolved.modules.filter((entry) => typeof entry === "string");
      expect(physics, dir).toEqual([]);
      const names = resolved.modules.flatMap((entry) =>
        isGwenModuleCall(entry) || isGwenModuleBare(entry) ? [moduleValueName(entry)] : [],
      );
      expect(names, dir).toEqual([module]);
      expect(Object.keys(resolved), dir).not.toContain("physics2d");
      expect(Object.keys(resolved), dir).not.toContain("physics3d");
    }
  });

  it("platformer-2d passes pixelsPerMeter 50 in its call", async () => {
    const resolved = await resolveGwenConfig(here("../../../examples/platformer-2d"));
    const [entry] = resolved.modules;
    expect(isGwenModuleCall(entry) ? entry.options : undefined).toEqual({ pixelsPerMeter: 50 });
  });
});
