import { describe, expectTypeOf, it } from "vitest";
import { defineGwenModule } from "../src/module";

describe("defineGwenModule meta.coreBuild", () => {
  it("defineGwenModule accepts meta.coreBuild with a string id", () => {
    const mod = defineGwenModule({
      meta: { name: "x", coreBuild: { id: "physics2d" } },
      setup() {},
    });
    expectTypeOf(mod.meta.coreBuild).toEqualTypeOf<{ id: string } | undefined>();
  });

  it("meta.coreBuild rejects a numeric id and a bare string", () => {
    const numeric = { name: "x", coreBuild: { id: 3 } };
    const bare = { name: "x", coreBuild: "physics2d" };
    // @ts-expect-error a numeric id is not a string
    defineGwenModule({ meta: numeric, setup() {} });
    // @ts-expect-error a bare string is not an object with an id
    defineGwenModule({ meta: bare, setup() {} });
  });

  it("meta.coreBuild is optional and typed id or undefined", () => {
    const mod = defineGwenModule({ meta: { name: "x" }, setup() {} });
    expectTypeOf(mod.meta.coreBuild).toEqualTypeOf<{ id: string } | undefined>();
  });
});
