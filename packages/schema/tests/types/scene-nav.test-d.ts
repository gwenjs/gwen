import { describe, expectTypeOf, it } from "vitest";
import type {
  GwenEngineServices,
  GwenPluginEngine,
  GwenSceneName,
  GwenSceneNavigator,
  NavigationRefusal,
  NavigationResult,
  SceneOverlayKind,
  SceneStackEntry,
} from "@gwenjs/schema";

declare module "@gwenjs/schema" {
  interface GwenSceneParams {
    VerifLevel: { index: number };
    VerifTown: { door?: string } | undefined;
  }
}

declare const scenes: GwenSceneNavigator;
declare const result: NavigationResult;
declare const engine: GwenPluginEngine;

describe("scene navigation types", () => {
  it("scene params are required, optional or loose", () => {
    expectTypeOf(scenes.push("VerifLevel", { index: 2 })).toEqualTypeOf<
      Promise<NavigationResult>
    >();
    expectTypeOf(scenes.replace("VerifLevel", { index: 2 }, { clearHistory: true })).toEqualTypeOf<
      Promise<NavigationResult>
    >();
    // Required: the params argument is not optional, and its shape is the declared one.
    expectTypeOf(scenes.push<"VerifLevel">).parameters.toEqualTypeOf<
      [name: "VerifLevel", params: { index: number }]
    >();
    expectTypeOf(scenes.replace<"VerifLevel">).parameters.toEqualTypeOf<
      [name: "VerifLevel", params: { index: number }, options?: { readonly clearHistory?: boolean }]
    >();
    expectTypeOf<{ index: string }>().not.toExtend<
      Parameters<typeof scenes.push<"VerifLevel">>[1]
    >();
    expectTypeOf<{ indx: number }>().not.toExtend<
      Parameters<typeof scenes.push<"VerifLevel">>[1]
    >();
    // Optional: the argument may be left out.
    expectTypeOf(scenes.push<"VerifTown">).parameters.toEqualTypeOf<
      [name: "VerifTown", params?: { door?: string } | undefined]
    >();
    expectTypeOf<{ door: number }>().not.toExtend<Parameters<typeof scenes.push<"VerifTown">>[1]>();
    expectTypeOf(scenes.replace<"VerifTown">).parameters.toEqualTypeOf<
      [
        name: "VerifTown",
        params?: { door?: string } | undefined,
        options?: { readonly clearHistory?: boolean },
      ]
    >();
    // Undeclared: a loose record.
    expectTypeOf(scenes.push<"VerifOther">).parameters.toEqualTypeOf<
      [name: "VerifOther", params?: Record<string, unknown>]
    >();
    expectTypeOf(scenes.replace<"VerifOther">).parameters.toEqualTypeOf<
      [
        name: "VerifOther",
        params?: Record<string, unknown>,
        options?: { readonly clearHistory?: boolean },
      ]
    >();
  });

  it("SceneOverlayKind is modal or passthrough, never a boolean", () => {
    expectTypeOf<SceneOverlayKind>().toEqualTypeOf<"modal" | "passthrough">();
    expectTypeOf<true>().not.toExtend<SceneOverlayKind>();
    expectTypeOf<false>().not.toExtend<SceneOverlayKind>();
  });

  it("NavigationResult narrows on ok and refusals are seven", () => {
    expectTypeOf<NavigationResult>().not.toHaveProperty("reason");
    expectTypeOf<NavigationResult>().not.toHaveProperty("scene");
    if (result.ok) {
      expectTypeOf(result.scene).toEqualTypeOf<GwenSceneName>();
      expectTypeOf(result.from).toEqualTypeOf<GwenSceneName | null>();
      expectTypeOf(result).not.toHaveProperty("reason");
    } else {
      expectTypeOf(result.reason).toEqualTypeOf<NavigationRefusal>();
      expectTypeOf(result.message).toEqualTypeOf<string | undefined>();
      expectTypeOf(result).not.toHaveProperty("scene");
    }
    expectTypeOf<NavigationRefusal>().toEqualTypeOf<
      | "denied"
      | "superseded"
      | "stopped"
      | "empty-history"
      | "already-open"
      | "not-open"
      | "too-deep"
    >();
  });

  it("scene hooks are typed", () => {
    engine.hooks.hook("scene:stack", (stack, entries) => {
      expectTypeOf(stack).toEqualTypeOf<readonly GwenSceneName[]>();
      expectTypeOf(entries).toEqualTypeOf<readonly SceneStackEntry[]>();
      expectTypeOf(entries[0]?.kind).toEqualTypeOf<"scene" | "modal" | "passthrough" | undefined>();
    });
    engine.hooks.hook("scene:sleep", (name, entities) => {
      expectTypeOf(name).toEqualTypeOf<GwenSceneName>();
      expectTypeOf(entities.size).toBeNumber();
    });
    engine.hooks.hook("scene:wake", (name, entities) => {
      expectTypeOf(name).toEqualTypeOf<GwenSceneName>();
      expectTypeOf(entities.size).toBeNumber();
    });
    engine.hooks.hook("scene:error", (payload) => {
      expectTypeOf(payload.scene).toEqualTypeOf<GwenSceneName>();
      expectTypeOf(payload.error).toBeUnknown();
    });
  });

  it("scenes service is a navigator and tryInject may return undefined", () => {
    expectTypeOf<GwenEngineServices["scenes"]>().toEqualTypeOf<GwenSceneNavigator>();
    expectTypeOf(engine.inject("scenes")).toEqualTypeOf<GwenSceneNavigator>();
    expectTypeOf(engine.tryInject("scenes")).toEqualTypeOf<GwenSceneNavigator | undefined>();
  });
});
