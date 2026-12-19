import { expectTypeOf, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import type { GwenModule } from "@gwenjs/kit/module";

it("function features is typed and assignable", () => {
  const typed = defineGwenModule<{ o: boolean }>({
    meta: { name: "@acme/typed" },
    features(options) {
      expectTypeOf(options).toEqualTypeOf<{ o: boolean }>();
      return options.o ? ["sceneStack"] : [{ name: "sceneStack", off: true }];
    },
    setup() {},
  });
  // Like `setup`, `features` takes the options bivariantly: no cast.
  const erased: GwenModule = typed;
  expectTypeOf(erased).toEqualTypeOf<GwenModule>();
  const features: { name: string; off: boolean }[] = [{ name: "sceneStack", off: false }];
  expectTypeOf({ meta: { name: "@acme/bad" }, features, setup() {} }).not.toExtend<GwenModule>();
});
