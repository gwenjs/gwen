import { describe, it, expect } from "vitest";
import { linkGroups } from "@gwenjs/physics-core";
import type { AutoImport, GwenKit } from "@gwenjs/schema";
import * as physics3d from "../src/index";
import * as physics3dInternal from "../src/internal";
import physicsModule from "../src/module";

/** What the module asks the build to auto-import. */
async function autoImports(): Promise<AutoImport[]> {
  const imported: AutoImport[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports: (imports) => void imported.push(...imports),
    addVitePlugin() {},
    addSourceTransform() {},
    useFeature() {},
    extendViteConfig() {},
    hook() {},
    options: {},
  };
  await physicsModule.setup({}, kit);
  return imported;
}

describe("API surface (RFC-V2-013)", () => {
  it("drops the module-global physics helpers from every entry (#59)", () => {
    expect("_clearBvhCache" in physics3d).toBe(false);
    expect("_clearBvhCache" in physics3dInternal).toBe(false);
  });

  it("linkGroups is auto-imported", async () => {
    expect(Object.entries(physics3d)).toContainEqual(["linkGroups", linkGroups]);
    expect(await autoImports()).toContainEqual({ name: "linkGroups", from: "@gwenjs/physics3d" });
  });
});
