import { expectTypeOf, it } from "vitest";
import { defineGwenModule } from "@gwenjs/kit/module";
import type { GwenModule } from "@gwenjs/kit/module";

it("function features is typed and assigns to GwenModule", () => {
  const typed = defineGwenModule<{ o: boolean }>({
    meta: { name: "@acme/typed", configKey: "typed" },
    defaults: { o: true },
    features(options) {
      expectTypeOf(options).toEqualTypeOf<{ o: boolean }>();
      return options.o ? ["sceneStack"] : [{ name: "sceneStack", off: true }];
    },
    setup() {},
  });
  // Like `setup`, `features` takes the options bivariantly: no cast to erase `{ o: boolean }`.
  const erased: GwenModule = typed;
  expectTypeOf(erased).toEqualTypeOf<GwenModule>();
  // `off` is `true` or absent.
  const features: { name: string; off: boolean }[] = [{ name: "sceneStack", off: false }];
  const offFalse = { meta: { name: "@acme/bad" }, features, setup() {} };
  expectTypeOf(offFalse).not.toExtend<GwenModule>();
});
