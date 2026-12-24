/** @file `hotReplaceActor` is public on `@gwenjs/core/testing`. */

import { describe, expect, it } from "vitest";
import { hotReplaceActor } from "../../src/hmr-entry.js";
import * as testing from "../../src/testing.js";

describe("the testing entry and the hot swap", () => {
  it("the testing entry exports hotReplaceActor", () => {
    const surface: Record<string, unknown> = testing;
    expect(typeof surface.hotReplaceActor).toBe("function");
    expect(surface.hotReplaceActor).toBe(hotReplaceActor);
  });
});
