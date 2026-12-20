import { expectTypeOf, test } from "vitest";

import { defineScene } from "../../src/scene/index.js";
import type { SceneFactory } from "../../src/scene/index.js";

/** Whether `Scene` has a call signature. */
type IsCallable<Scene> = Scene extends (...args: never[]) => unknown ? true : false;

test("a SceneFactory is not callable and the two old types are not exported", () => {
  const scene = defineScene("TypeData", () => {});

  expectTypeOf(scene).not.toBeFunction();
  expectTypeOf<IsCallable<SceneFactory>>().toEqualTypeOf<false>();
  expectTypeOf<IsCallable<SceneFactory<"TypeData">>>().toEqualTypeOf<false>();
  expectTypeOf(scene).toEqualTypeOf<SceneFactory<"TypeData">>();
  expectTypeOf(scene).toHaveProperty("sceneName");
  expectTypeOf(scene).toHaveProperty("factory");
});
