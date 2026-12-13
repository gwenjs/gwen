import { describe, expect, it } from "vitest";
import * as resolveEntry from "../src/resolve.js";

describe("@gwenjs/app/resolve entry", () => {
  it("resolve entry drops resolveLoadedConfig, keeps resolveGwenConfig", () => {
    const names = Object.keys(resolveEntry);
    expect(names).not.toContain("resolveLoadedConfig");
    expect(typeof resolveEntry.resolveGwenConfig).toBe("function");
  });
});
