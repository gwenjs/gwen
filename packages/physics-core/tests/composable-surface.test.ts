/**
 * Entry checks of physics-core. The prefix rule runs from plugin-conformance
 * (tests/packages/physics-core). `LAYER_ERROR_CODES` is data, so it is not an allow
 * entry there: a non-function name is stale.
 */

import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

/** Reason kept beside the suite. Passing this name in `allow` would be reported stale. */
const DATA: Readonly<Record<string, string>> = {
  LAYER_ERROR_CODES:
    "pure data; the caller maps these codes onto a dimension package, and they carry no PHYSICS prefix",
};

describe("physics-core entry", () => {
  it("readCollisionEvents is a function", () => {
    expect(typeof api.readCollisionEvents).toBe("function");
  });

  it("clearEngineContacts is a function", () => {
    expect(typeof api.clearEngineContacts).toBe("function");
  });

  it("LAYER_ERROR_CODES is data", () => {
    expect(typeof api.LAYER_ERROR_CODES).toBe("object");
    expect(api.LAYER_ERROR_CODES.LAYER_LIMIT).toBe("LAYER_LIMIT");
    expect(api.LAYER_ERROR_CODES.LAYER_UNKNOWN).toBe("LAYER_UNKNOWN");
    expect(api.LAYER_ERROR_CODES.LAYER_BIT_RANGE).toBe("LAYER_BIT_RANGE");
    expect(DATA.LAYER_ERROR_CODES.length).toBeGreaterThan(0);
  });
});
