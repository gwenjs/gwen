import { describe, expect, it } from "vitest";
import * as app from "../src/index.js";

describe("render host in the app root entry", () => {
  it("the app root no longer exports RenderHostPlugin and ScreenPlugin", () => {
    expect(Object.keys(app)).not.toContain("RenderHostPlugin");
    expect(Object.keys(app)).not.toContain("ScreenPlugin");
    expect(Object.keys(app)).not.toContain("createViewportsPlugin");
    expect(Object.keys(app)).not.toContain("createScreenPlugin");
  });
});
