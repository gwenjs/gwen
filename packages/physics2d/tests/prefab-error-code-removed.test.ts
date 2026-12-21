import { describe, expect, it } from "vitest";

import { Physics2DErrorCodes } from "../src/errors";

describe("physics2d error codes", () => {
  it("INVALID_PREFAB_EXTENSION is not a Physics2DErrorCodes entry", () => {
    expect("INVALID_PREFAB_EXTENSION" in Physics2DErrorCodes).toBe(false);
  });
});
