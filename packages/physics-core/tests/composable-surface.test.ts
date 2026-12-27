/**
 * Entry checks of physics-core. The prefix rule runs from plugin-conformance
 * (tests/packages/physics-core).
 */

import { describe, expect, it } from "vitest";
import * as api from "../src/index.js";

describe("physics-core entry", () => {
  it("readCollisionEvents is a function", () => {
    expect(typeof api.readCollisionEvents).toBe("function");
  });
});
