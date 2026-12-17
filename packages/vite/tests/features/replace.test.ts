import { describe, expect, it } from "vitest";
import { flagEdits } from "../../src/features/replace.js";

const DEFINES = { __GWEN_SCENE_STACK__: "false" };

describe("flagEdits", () => {
  it("flagEdits replaces the identifier only and gives undefined with no flag", () => {
    const code = [
      "declare const __GWEN_SCENE_STACK__: boolean;",
      "// __GWEN_SCENE_STACK__ in a comment",
      'const name = "__GWEN_SCENE_STACK__";',
      'const a = typeof __GWEN_SCENE_STACK__ !== "undefined" ? __GWEN_SCENE_STACK__ : true;',
      "",
    ].join("\n");
    const result = flagEdits("x.ts", code, DEFINES);
    expect(result?.code).toBe(
      [
        "declare const __GWEN_SCENE_STACK__: boolean;",
        "// __GWEN_SCENE_STACK__ in a comment",
        'const name = "__GWEN_SCENE_STACK__";',
        'const a = typeof false !== "undefined" ? false : true;',
        "",
      ].join("\n"),
    );
    expect(flagEdits("x.ts", "export const one = 1;\n", DEFINES)).toBeUndefined();
  });
});
