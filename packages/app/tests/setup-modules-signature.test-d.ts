import { expectTypeOf, it } from "vitest";
import { GwenApp } from "../src/app.js";
import type { ResolvedGwenConfig } from "../src/config.js";

type Params = Parameters<GwenApp["setupModules"]>;

it("setupModules takes a config and options only", () => {
  expectTypeOf<Params["length"]>().toEqualTypeOf<1 | 2>();
  expectTypeOf<Params[0]>().toEqualTypeOf<ResolvedGwenConfig>();
  expectTypeOf<Params[1]>().toEqualTypeOf<{ root?: string } | undefined>();
});
