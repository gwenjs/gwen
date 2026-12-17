import { describe, expectTypeOf, it } from "vitest";
import type {
  GwenPluginEngine,
  GwenSceneName,
  GwenSceneOptions,
  SceneOverlayKind,
  SceneStackEntry,
} from "@gwenjs/schema";

/** `true` when the object literal type `T` would compile as a `GwenSceneOptions` literal. */
type AcceptedLiteral<T> = T extends GwenSceneOptions
  ? [Exclude<keyof T, keyof GwenSceneOptions>] extends [never]
    ? true
    : false
  : false;

declare const engine: GwenPluginEngine;

describe("scene options types", () => {
  it("a satellite key is refused without its augmentation", () => {
    expectTypeOf<AcceptedLiteral<{ overlay: "modal" }>>().toEqualTypeOf<true>();
    expectTypeOf<
      AcceptedLiteral<{ overlay: "modal"; freezeCoveredUi: true }>
    >().toEqualTypeOf<false>();
    expectTypeOf<AcceptedLiteral<{ freezeCoveredUi: true }>>().toEqualTypeOf<false>();
    expectTypeOf<"freezeCoveredUi">().not.toExtend<keyof GwenSceneOptions>();
    expectTypeOf<GwenSceneOptions>().not.toHaveProperty("freezeCoveredUi");
  });

  it("core option keys are typed, guard and preload included", () => {
    expectTypeOf<AcceptedLiteral<{ overlay: true }>>().toEqualTypeOf<false>();
    expectTypeOf<AcceptedLiteral<{ overlay: "modale" }>>().toEqualTypeOf<false>();
    expectTypeOf<AcceptedLiteral<{ preload: 1 }>>().toEqualTypeOf<false>();
    expectTypeOf<AcceptedLiteral<{ canEnter: () => "no" }>>().toEqualTypeOf<false>();
    expectTypeOf<AcceptedLiteral<{ keepAlive: "yes" }>>().toEqualTypeOf<false>();
    expectTypeOf<AcceptedLiteral<{ clock: "wall" }>>().toEqualTypeOf<false>();

    expectTypeOf<AcceptedLiteral<{}>>().toEqualTypeOf<true>();
    expectTypeOf<AcceptedLiteral<{ keepAlive: true }>>().toEqualTypeOf<true>();
    expectTypeOf<AcceptedLiteral<{ clock: "real" }>>().toEqualTypeOf<true>();
    expectTypeOf<AcceptedLiteral<{ clock: "sim" }>>().toEqualTypeOf<true>();
    expectTypeOf<AcceptedLiteral<{ overlay: "passthrough" }>>().toEqualTypeOf<true>();
    expectTypeOf<AcceptedLiteral<{ canEnter: () => true }>>().toEqualTypeOf<true>();
    expectTypeOf<
      AcceptedLiteral<{ canEnter: () => Promise<{ kind: "deny"; message: string }> }>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      AcceptedLiteral<{ canEnter: () => Promise<{ kind: "redirect"; scene: GwenSceneName }> }>
    >().toEqualTypeOf<true>();

    const guarded: GwenSceneOptions = { canEnter: async () => ({ kind: "deny", message: "no" }) };
    const redirected: GwenSceneOptions = {
      canEnter: async () => ({ kind: "redirect", scene: "Menu" }),
    };
    const preloaded: GwenSceneOptions = {
      preload: (e) => {
        expectTypeOf(e.to).toEqualTypeOf<GwenSceneName>();
        expectTypeOf(e.from).toEqualTypeOf<GwenSceneName | null>();
      },
    };
    expectTypeOf(guarded).toEqualTypeOf<GwenSceneOptions>();
    expectTypeOf(redirected).toEqualTypeOf<GwenSceneOptions>();
    expectTypeOf(preloaded).toEqualTypeOf<GwenSceneOptions>();
    expectTypeOf<GwenSceneOptions["overlay"]>().toEqualTypeOf<SceneOverlayKind | undefined>();
    expectTypeOf<GwenSceneOptions["keepAlive"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<GwenSceneOptions["clock"]>().toEqualTypeOf<"sim" | "real" | undefined>();
  });

  it("scene:stack entries expose options without augmentation, empty entries read undefined", () => {
    engine.hooks.hook("scene:stack", (_stack, entries) => {
      expectTypeOf(entries[0]?.options).toEqualTypeOf<GwenSceneOptions | undefined>();
      expectTypeOf(entries[0]?.options.overlay).toEqualTypeOf<SceneOverlayKind | undefined>();
      expectTypeOf(entries[0]?.options).not.toHaveProperty("freezeCoveredUi");
    });
    expectTypeOf<SceneStackEntry["options"]>().toEqualTypeOf<GwenSceneOptions>();
    expectTypeOf<SceneStackEntry["options"]>().not.toHaveProperty("freezeCoveredUi");
  });

  it("keyof GwenSceneOptions is the five core keys", () => {
    expectTypeOf<keyof GwenSceneOptions>().toEqualTypeOf<
      "keepAlive" | "overlay" | "clock" | "preload" | "canEnter"
    >();
  });
});
