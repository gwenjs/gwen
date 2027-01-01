import { describe, expect, it } from "vitest";
import * as internalEntry from "../src/internal.js";

describe("@gwenjs/vite/internal entry", () => {
  it("internal entry exports no plugin factory", () => {
    expect(Object.keys(internalEntry).sort()).toEqual([
      "NOT_COMPILED_WORDS",
      "generateEntryModule",
      "generateScenesModule",
      "notCompiled",
    ]);
  });
});
