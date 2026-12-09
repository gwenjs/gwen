import { describe, expect, it } from "vitest";
import * as kit from "../src/index";

describe("uncheckedAt", () => {
  it("the kit root exports uncheckedAt", () => {
    expect(typeof kit.uncheckedAt).toBe("function");
  });

  it("reads a plain array and a typed array by index", () => {
    expect(typeof kit.uncheckedAt).toBe("function");
    expect(kit.uncheckedAt(["a", "b"], 1)).toBe("b");
    expect(kit.uncheckedAt(Float32Array.of(1.5, 2.5, 3.5), 2)).toBe(3.5);
  });

  it("an index past the end reads undefined and does not throw", () => {
    expect(typeof kit.uncheckedAt).toBe("function");
    expect(() => kit.uncheckedAt([1], 4)).not.toThrow();
    expect(kit.uncheckedAt(Float32Array.of(1), 3)).toBeUndefined();
  });
});
