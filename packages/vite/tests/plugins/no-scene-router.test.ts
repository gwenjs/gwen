/** `gwen()` has no scene router option and registers no scene router name unit. */
import type { PluginOption } from "vite";
import { describe, expect, expectTypeOf, it } from "vitest";
import { gwen } from "../../src/index.js";
import type { GwenViteOptions } from "../../src/index.js";
import { gwenVitePlugin } from "../../src/plugins/index.js";
import type { GwenTransformPipelineApi } from "../../src/pipeline/transform-pipeline.js";

function isApi(value: unknown): value is GwenTransformPipelineApi {
  return typeof value === "object" && value !== null && "names" in value;
}

function unitNames(option: PluginOption): string[] {
  if (option === null || option === undefined || option === false) return [];
  if (option instanceof Promise) return [];
  if (Array.isArray(option)) return option.flatMap(unitNames);
  if (option.name !== "gwen:transform-pipeline" || !("api" in option)) return [];
  const api: unknown = option.api;
  return isApi(api) ? [...api.names] : [];
}

describe("the scene router option and unit are gone", () => {
  it("sceneRouter is a type error and gwen() registers no scene-router-name unit", () => {
    expectTypeOf<GwenViteOptions>().not.toHaveProperty("sceneRouter");
    for (const option of [gwen(), gwenVitePlugin()]) {
      const names = unitNames(option);
      expect(names).toContain("gwen:layout-name");
      expect(names.filter((name) => name.includes("router"))).toEqual([]);
    }
  });
});
