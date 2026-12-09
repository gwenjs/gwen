import { describe, expectTypeOf, it } from "vitest";
import type {
  GwenEngineBase,
  GwenEngineServiceKey,
  GwenEngineServices,
  GwenPluginServiceKey,
  GwenProvides,
  GwenServiceKey,
} from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenEngineServices {
    "engine-fixture": { readonly n: number };
  }
  interface GwenProvides {
    "plugin-fixture": { readonly s: string };
  }
}

declare const engine: GwenEngineBase;

describe("engine services", () => {
  it("engine key types inject and tryInject", () => {
    expectTypeOf(engine.inject("engine-fixture")).toEqualTypeOf<{ readonly n: number }>();
    expectTypeOf(engine.tryInject("engine-fixture")).toEqualTypeOf<
      { readonly n: number } | undefined
    >();
  });

  it("engine keys and plugin keys stay apart", () => {
    expectTypeOf<"engine-fixture">().toExtend<GwenServiceKey>();
    expectTypeOf<"engine-fixture">().toExtend<GwenEngineServiceKey>();
    expectTypeOf<"engine-fixture">().not.toExtend<GwenPluginServiceKey>();
    expectTypeOf<"plugin-fixture">().toExtend<GwenPluginServiceKey>();
    expectTypeOf<"plugin-fixture">().not.toExtend<GwenEngineServiceKey>();
  });

  it("GwenProvides keeps the type of each GwenEngineServices key", () => {
    expectTypeOf<GwenEngineServiceKey>().toEqualTypeOf<keyof GwenEngineServices & string>();
    type Provided = { [K in GwenEngineServiceKey]: GwenProvides[K] };
    type Declared = { [K in GwenEngineServiceKey]: GwenEngineServices[K] };
    expectTypeOf<Provided>().toEqualTypeOf<Declared>();
  });
});
