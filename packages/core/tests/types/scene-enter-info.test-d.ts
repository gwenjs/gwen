/** @file `onEnter` always gets `info`, so its type is required. */
import { describe, expectTypeOf, it } from "vitest";
import type { GwenSceneName, SceneEnterInfo } from "@gwenjs/schema";
import { defineScene, onEnter } from "../../src/scene/index.js";

describe("onEnter info", () => {
  it("onEnter info is required on the composable", () => {
    defineScene("InfoComposable", () => {
      onEnter((_params, info) => {
        expectTypeOf(info).toEqualTypeOf<SceneEnterInfo>();
      });
      // Destructure `info` with no `?.`.
      onEnter((_params, { from, fresh }) => {
        expectTypeOf(from).toEqualTypeOf<GwenSceneName | null>();
        expectTypeOf(fresh).toEqualTypeOf<boolean>();
      });
      // Boundary: a callback that takes fewer arguments still fits.
      onEnter(() => {});
      onEnter((_params) => {});
    });
  });

  it("onEnter info is required on the factory argument", () => {
    defineScene("InfoSelf", ({ onEnter: enter }) => {
      enter((_params, info) => {
        expectTypeOf(info).toEqualTypeOf<SceneEnterInfo>();
      });
      // Boundary: a callback that takes fewer arguments still fits.
      enter(() => {});
      enter((_params) => {});
    });
  });
});
