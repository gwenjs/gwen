import type { GwenUserConfig } from "@gwenjs/app";
import { expectTypeOf, it } from "vitest";
import type { GwenViteOptions } from "../src/types.js";

it("optimizer of gwen.config.ts has the type of the gwen() option", () => {
  expectTypeOf<GwenUserConfig["optimizer"]>().toEqualTypeOf<GwenViteOptions["optimizer"]>();
});
