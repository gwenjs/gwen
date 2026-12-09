import { describe, expect, it } from "vitest";
import { defineGwenModule } from "../src/module";

function caughtBy(definition: unknown): unknown {
  try {
    Reflect.apply(defineGwenModule, undefined, [definition]);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("defineGwenModule() — meta.coreBuild", () => {
  it("rejects a coreBuild without a non-empty string id", () => {
    const invalid: Readonly<Record<string, unknown>> = {
      "empty object": {},
      "empty id": { id: "" },
      "numeric id": { id: 3 },
      "boolean id": { id: true },
      null: null,
      string: "physics2d",
      number: 3,
      array: [],
    };
    for (const [label, coreBuild] of Object.entries(invalid)) {
      const error = caughtBy({ meta: { name: "ok", coreBuild }, setup() {} });
      expect(error, label).toMatchObject({
        code: "KIT:MODULE_INVALID",
        fields: ["meta.coreBuild.id"],
        message: expect.stringContaining('Module "ok" is invalid: meta.coreBuild.id.'),
      });
    }
  });
});
