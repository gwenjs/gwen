/** `checkHexColor` refuses, in development, a text a renderer would draw wrong. */
import { GwenError } from "@gwenjs/schema";
import { describe, expect, it } from "vitest";
import { checkHexColor } from "../src/index.js";

const BAD = ["#12", "#red", "#c81e5", "#c81e5a80", "rgb(200 30 90)", ""];
const GOOD = ["#fff", "#C81E5a"];

/** What the check throws on `color`. `undefined` when it takes it. */
function thrownOn(color: string): unknown {
  try {
    checkHexColor(color);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("checkHexColor", () => {
  it("takes only hex forms", () => {
    for (const color of GOOD) expect(thrownOn(color), color).toBeUndefined();
    for (const color of BAD) {
      const error = thrownOn(color);
      if (!__GWEN_DEV__) {
        expect(error, color).toBeUndefined();
        continue;
      }
      expect(error, color).toBeInstanceOf(GwenError);
      expect(error, color).toMatchObject({ code: "RENDERER:COLOR_INVALID" });
      for (const words of [`"${color}"`, "#rgb", "#rrggbb"]) {
        expect(String(error), color).toContain(words);
      }
    }
  });
});
