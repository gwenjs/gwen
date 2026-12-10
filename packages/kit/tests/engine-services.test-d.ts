import { describe, expectTypeOf, it } from "vitest";
import type { GwenPluginServiceKey, GwenServiceKey } from "@gwenjs/schema";
import type { GwenPluginDeclaration } from "../src/define-plugin.js";

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    "engine-fixture": { readonly n: number };
  }
}

describe("engine services", () => {
  it("definePlugin rejects an engine key in provides", () => {
    // `definePlugin` types `provides` as `readonly GwenPluginServiceKey[]`.
    expectTypeOf<"engine-fixture">().toExtend<GwenServiceKey>();
    expectTypeOf<"engine-fixture">().not.toExtend<GwenPluginServiceKey>();
    type Declared = GwenPluginDeclaration<object, GwenPluginServiceKey>["provides"];
    expectTypeOf<readonly ["engine-fixture"]>().not.toExtend<Declared>();
  });
});
