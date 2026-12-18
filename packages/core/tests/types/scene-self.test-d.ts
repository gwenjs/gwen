import { describe, expect, expectTypeOf, it } from "vitest";
import { defineScene } from "../../src/scene/index.js";

declare module "@gwenjs/schema" {
  interface GwenSceneParams {
    TypedLevel: { index: number };
  }
}

function checkTypedParams(): void {
  defineScene("TypedLevel", ({ onEnter }) =>
    onEnter((params) => {
      expectTypeOf(params).toEqualTypeOf<{ index: number }>();
    }),
  );
}

function checkLooseParams(): void {
  defineScene("UndeclaredLevel", ({ onEnter }) =>
    onEnter((params) => {
      expectTypeOf(params).toEqualTypeOf<Record<string, unknown> | undefined>();
    }),
  );
}

void checkTypedParams;
void checkLooseParams;

describe("scene self argument", () => {
  it("onEnter params take the type declared for the scene", () => {
    expect(typeof checkTypedParams).toBe("function");
  });

  it("a scene with no declared params keeps loose params", () => {
    expect(typeof checkLooseParams).toBe("function");
  });
});
