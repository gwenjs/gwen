/**
 * Tests @gwenjs/vite
 * The units `optimizer: false` removes, in `gwen()` and in `gwenVitePlugin()`.
 */

import type { PluginOption } from "vite";
import { expect, it } from "vitest";
import { gwen } from "../src/index.js";
import type { GwenTransformPipelineApi } from "../src/pipeline/transform-pipeline.js";
import { gwenVitePlugin } from "../src/plugins/index.js";

const HOISTING = ["gwen:query-hoist", "gwen:hoist-chunk-columns"];

function unitNames(option: PluginOption): readonly string[] {
  if (typeof option !== "object" || option === null || option instanceof Promise) return [];
  if (Array.isArray(option)) return option.flatMap(unitNames);
  if (option.name !== "gwen:transform-pipeline" || !("api" in option)) return [];
  const api: GwenTransformPipelineApi = option.api;
  return api.names;
}

it("false removes only two units", () => {
  for (const factory of [gwen, gwenVitePlugin]) {
    const on = unitNames(factory({ optimizer: true }));
    const off = unitNames(factory({ optimizer: false }));

    expect(on.filter((name) => HOISTING.includes(name))).toEqual(HOISTING);
    expect(off).toEqual(on.filter((name) => !HOISTING.includes(name)));
  }
});
