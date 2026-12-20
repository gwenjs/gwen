import { expectTypeOf, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import type { AnyGwenModule } from "@gwenjs/kit/module";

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
  const erased: AnyGwenModule = typed;
  expectTypeOf(erased).toEqualTypeOf<AnyGwenModule>();
  const features: { name: string; off: boolean }[] = [{ name: "sceneStack", off: false }];
  expectTypeOf({ meta: { name: "@acme/bad" }, features, setup() {} }).not.toExtend<AnyGwenModule>();
});
