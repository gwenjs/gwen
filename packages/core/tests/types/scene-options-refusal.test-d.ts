import { describe, expect, expectTypeOf, it } from "vitest";
import { defineScene } from "../../src/scene/index.js";
import type { SceneOptions } from "../../src/scene/index.js";

declare module "@gwenjs/schema" {
  interface GwenSceneOptions {
    readonly refusalSatellite?: boolean;
  }
}

/** The `options` parameter of `defineScene` once `Options` is the inferred type of the literal. */
type OptionsParam<Options extends SceneOptions> = Parameters<
  typeof defineScene<"Scene", Options>
>[2];

function checkOptions(): void {
  // Refused: an overlay is never kept.
  expectTypeOf<{ readonly keepAlive: true; readonly overlay: "modal" }>().not.toExtend<
    OptionsParam<{ readonly keepAlive: true; readonly overlay: "modal" }>
  >();
  expectTypeOf<{ readonly keepAlive: true; readonly overlay: "passthrough" }>().not.toExtend<
    OptionsParam<{ readonly keepAlive: true; readonly overlay: "passthrough" }>
  >();
  // Refused: a key that is not an option (a typo of `keepAlive`, an unknown key).
  expectTypeOf<{ readonly overlay: "modal"; readonly keepalive: true }>().not.toExtend<
    OptionsParam<{ readonly overlay: "modal"; readonly keepalive: true }>
  >();
  expectTypeOf<{ readonly keepAlive: true; readonly typo: 1 }>().not.toExtend<
    OptionsParam<{ readonly keepAlive: true; readonly typo: 1 }>
  >();
  // Accepted.
  expectTypeOf<{ readonly keepAlive: true }>().toExtend<
    OptionsParam<{ readonly keepAlive: true }>
  >();
  expectTypeOf<{ readonly overlay: "modal" }>().toExtend<
    OptionsParam<{ readonly overlay: "modal" }>
  >();
  expectTypeOf<{ readonly keepAlive: false; readonly overlay: "modal" }>().toExtend<
    OptionsParam<{ readonly keepAlive: false; readonly overlay: "modal" }>
  >();
  expectTypeOf<{ readonly overlay: "modal"; readonly refusalSatellite: true }>().toExtend<
    OptionsParam<{ readonly overlay: "modal"; readonly refusalSatellite: true }>
  >();
  expectTypeOf<SceneOptions>().toExtend<OptionsParam<SceneOptions>>();
}

void checkOptions;

describe("scene options refusal", () => {
  it("keepAlive with overlay is refused, each alone, a satellite key and a SceneOptions variable compile", () => {
    expect(typeof checkOptions).toBe("function");
  });
});
