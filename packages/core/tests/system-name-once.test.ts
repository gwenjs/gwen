/** A package can define hundreds of systems with no name: one line of a dev run says it. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { defineSystem } from "../src/system/runtime/define-system";

afterEach(() => vi.restoreAllMocks());

describe("defineSystem without a name", () => {
  it("nameless systems are said once, never in production", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    for (let index = 0; index < 300; index += 1) defineSystem(() => {});

    const lines = warn.mock.calls.map(([line]) => String(line));
    if (__GWEN_DEV__) {
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("defineSystem() called without a name");
      expect(lines[0]).toContain("This line is said once");
    } else {
      expect(lines).toEqual([]);
    }
  });
});
