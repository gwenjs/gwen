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
});
