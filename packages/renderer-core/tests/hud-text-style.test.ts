/** `HUD_TEXT_STYLE`: the sheet the renderers give a text of `useHudText`. */
import { expect, it } from "vitest";
import * as api from "../src/index.js";

it("the sheet of a HUD text, letter for letter", () => {
  expect(api.HUD_TEXT_STYLE).toBe(
    ":where([data-gwen-hud]){font:22px monospace;white-space:pre;color:#fff;text-shadow:1px 1px #000,-1px -1px #000,1px -1px #000,-1px 1px #000,0 0 3px #000}",
  );
});
