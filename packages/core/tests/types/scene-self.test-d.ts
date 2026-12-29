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

function checkSelfParams(): void {
  defineScene("TypedLevel", (self) => {
    expectTypeOf(self.params).toEqualTypeOf<{ index: number }>();
    self.onEnter((params) => {
      expectTypeOf(self.params).toEqualTypeOf<typeof params>();
    });
  });
  defineScene("UndeclaredLevel", (self) => {
    expectTypeOf(self.params).toEqualTypeOf<Record<string, unknown> | undefined>();
    self.onEnter((params) => {
      expectTypeOf(self.params).toEqualTypeOf<typeof params>();
    });
  });
}

void checkTypedParams;
void checkLooseParams;
void checkSelfParams;

describe("scene self argument", () => {
  it("onEnter params take the type declared for the scene", () => {
    expect(typeof checkTypedParams).toBe("function");
  });

  it("a scene with no declared params keeps loose params", () => {
    expect(typeof checkLooseParams).toBe("function");
  });

  it("self.params has the type of the onEnter params", () => {
    expect(typeof checkSelfParams).toBe("function");
  });
});
