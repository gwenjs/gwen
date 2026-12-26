/**
 * `definePhysicsModule` registers only the units of `sourceTransforms`; the module entry exports
 * the layer unit factory.
 */

import { expect, it } from "vitest";
import type { GwenKit, GwenSourceTransform } from "@gwenjs/schema";
import * as entry from "../src/module/index.js";
import { definePhysicsModule } from "../src/module/index.js";

interface Options {
  readonly extra: boolean;
}

const FIRST: GwenSourceTransform = { name: "physics3d:a", run: () => [] };
const SECOND: GwenSourceTransform = { name: "physics3d:b", run: () => [] };

function unitsOf(
  sourceTransforms: ((options: Readonly<Options>) => readonly GwenSourceTransform[]) | undefined,
  options: Options,
): string[] {
  const names: string[] = [];
  const kit: GwenKit = {
    addPlugin() {},
    addAutoImports() {},
    addVitePlugin() {},
    addSourceTransform(unit) {
      names.push(unit.name);
    },
    extendViteConfig() {},
    hook() {},
    options: {},
  };
  const base = {
    name: "@gwenjs/physics3d",
    configKey: "physics3d",
    coreBuild: { id: "physics3d" },
    defaults: { extra: false },
    plugin: { src: "@gwenjs/physics3d", export: "Physics3DPlugin" },
    vitePlugin: () => ({ name: "physics3d-vite" }),
    autoImports: [],
  };
  const mod = definePhysicsModule<Options>(
    sourceTransforms === undefined ? base : { ...base, sourceTransforms },
  );
  mod.setup(options, kit);
  return names;
}

it("setup registers only the units of sourceTransforms, and none without the field", () => {
  const seen: Options[] = [];
  const given = unitsOf(
    (options) => {
      seen.push(options);
      return options.extra ? [FIRST, SECOND] : [];
    },
    { extra: true },
  );
  expect(given).toEqual(["physics3d:a", "physics3d:b"]);
  expect(seen).toEqual([{ extra: true }]);
  expect(unitsOf(undefined, { extra: true })).toEqual([]);
  expect(unitsOf(() => [], { extra: true })).toEqual([]);
});

it("the module entry exports createLayerInlineTransform with defineLayers as its only terminal name", () => {
  expect(Object.keys(entry)).toContain("createLayerInlineTransform");
  expect(entry.createLayerInlineTransform("@acme/physics-x").terminalSources).toEqual({
    "@acme/physics-x": ["defineLayers"],
    "@gwenjs/physics-core": ["defineLayers"],
  });
});
