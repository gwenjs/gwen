import { expectTypeOf, test } from "vitest";

import { defineScene } from "../../src/scene/index.js";
import type { SceneFactory } from "../../src/scene/index.js";

// A type-level test cannot read a missing export without a ts-expect-error, which the diff hygiene refuses:
// `SceneDefinition` and `SceneRegistry` not being exported is proven by tests/scene/define-scene-exports.test.ts.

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
