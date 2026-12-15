import { describe, expect, it } from "vitest";

describe("integration gc project", () => {
  it("the gc project exposes globalThis.gc", () => {
    expect(typeof globalThis.gc).toBe("function");
  });
});
