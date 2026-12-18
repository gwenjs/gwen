import { describe, expect, it } from "vitest";
import { defineScene } from "../../src/scene/index.js";
import type { SceneOptions } from "../../src/scene/index.js";

declare module "@gwenjs/schema" {
  interface GwenSceneOptions {
    readonly refusalSatellite?: boolean;
  }
}

function checkOptions(variable: SceneOptions): void {
  // @ts-expect-error -- an overlay is never kept
  defineScene("Refused", () => {}, { keepAlive: true, overlay: "modal" });
  defineScene("KeepAliveAlone", () => {}, { keepAlive: true });
  defineScene("OverlayAlone", () => {}, { overlay: "modal" });
  defineScene("NotKept", () => {}, { keepAlive: false, overlay: "modal" });
  defineScene("Satellite", () => {}, { overlay: "modal", refusalSatellite: true });
  defineScene("FromVariable", () => {}, variable);
}

void checkOptions;

describe("scene options refusal", () => {
  it("keepAlive with overlay is refused, each alone, a satellite key and a SceneOptions variable compile", () => {
    expect(typeof checkOptions).toBe("function");
  });
});
