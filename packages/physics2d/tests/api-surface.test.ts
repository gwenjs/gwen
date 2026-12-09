import { describe, it, expect } from "vitest";
import * as physics2d from "../src/index";
import * as physics2dInternal from "../src/internal";

describe("API surface (RFC-V2-013)", () => {
  it("drops the module-global physics helpers from every entry (#59)", () => {
    for (const name of [
      "_dispatchContactEvent",
      "_clearContactCallbacks",
      "_setCurrentContactEntityId",
    ]) {
      expect(name in physics2d).toBe(false);
      expect(name in physics2dInternal).toBe(false);
    }
  });
});
