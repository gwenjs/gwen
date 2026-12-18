import { GWEN_ENGINE_FEATURES } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { ENGINE_FEATURES } from "../../src/features/names.js";

describe("ENGINE_FEATURES", () => {
  it("every name of the table is a member of GWEN_ENGINE_FEATURES", () => {
    expect(ENGINE_FEATURES.length).toBeGreaterThan(0);
    for (const entry of ENGINE_FEATURES) {
      expect(GWEN_ENGINE_FEATURES, entry.name).toContain(entry.name);
    }
  });

  it("the vite table names equal GWEN_ENGINE_FEATURES", () => {
    const names = ENGINE_FEATURES.map((entry) => entry.name).sort();
    const row = ENGINE_FEATURES.find((entry) => entry.name === "sceneNavigation");

    expect(names).toEqual([...GWEN_ENGINE_FEATURES].sort());
    expect(row).toMatchObject({ flag: "__GWEN_SCENE_NAV__", owner: "engine" });
  });
});
