/**
 * @file Root and `./module` value exports of `@gwenjs/physics2d`.
 *
 * This package's `tsconfig.json` includes `src` only, so `tsc` does not
 * typecheck this file.
 */

import { describe, expect, it } from "vitest";
import * as entry from "../src/index";

describe("@gwenjs/physics2d root entry", () => {
  it("has no default export and no physics2dVitePlugin", () => {
    expect("default" in entry).toBe(false);
    expect("physics2dVitePlugin" in entry).toBe(false);
  });
});

describe("@gwenjs/physics2d ./module entry", () => {
  it("does not export physics2dVitePlugin from ./module", async () => {
    const loaded = await import("../src/module");
    expect("physics2dVitePlugin" in loaded).toBe(false);
    expect(Object.keys(loaded)).not.toContain("physics2dVitePlugin");
  });
});
