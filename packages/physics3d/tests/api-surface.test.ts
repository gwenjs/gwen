import { describe, it, expect } from "vitest";
import * as physics3d from "../src/index";
import * as physics3dInternal from "../src/internal";

describe("API surface (RFC-V2-013)", () => {
  it("drops the module-global physics helpers from every entry (#59)", () => {
    expect("_clearBvhCache" in physics3d).toBe(false);
    expect("_clearBvhCache" in physics3dInternal).toBe(false);
  });
});
