import { describe, expectTypeOf, it } from "vitest";
import type { GwenServiceKey } from "@gwenjs/schema";
import { definePlugin } from "@gwenjs/kit/plugin";

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    "engine-fixture": { readonly n: number };
  }
}

describe("engine services", () => {
  it("definePlugin rejects an engine key in provides", () => {
    expectTypeOf<"engine-fixture">().toExtend<GwenServiceKey>();
    const make = () => ({ name: "P", setup() {} });
    // @ts-expect-error an engine key is not a plugin key
    definePlugin({ provides: ["engine-fixture"] }, make);
  });
});
