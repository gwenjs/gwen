import { describe, expect, it } from "vitest";
import type { GwenKit, PluginDeclaration } from "@gwenjs/schema";
import { ColliderOverlayPlugin } from "../src/debug.js";
import { RenderHostPlugin, ScreenPlugin } from "../src/index.js";

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

function declarationKit(declared: PluginDeclaration[]): GwenKit {
  const target = {
    options: {},
    addPlugin(declaration: PluginDeclaration): void {
      declared.push(declaration);
    },
  };
  const proxy = new Proxy(target, {
    get(target, key) {
      if (typeof key !== "string") return undefined;
      if (key === "options") return target.options;
      if (key === "addPlugin") return target.addPlugin;
      return () => undefined;
    },
  });
  if (!isKit(proxy)) {
    throw new Error("recording kit is missing options");
  }
  return proxy;
}

describe("@gwenjs/renderer-core module declarations", () => {
  it("the module declares gwen:viewports and gwen:screen", async () => {
    const loaded = await import("@gwenjs/renderer-core/module");
    const declared: PluginDeclaration[] = [];
    await loaded.default.setup({}, declarationKit(declared));
    expect(declared).toEqual([
      {
        src: "@gwenjs/renderer-core",
        export: "RenderHostPlugin",
        name: "gwen:viewports",
        optionsFrom: { viewports: "viewports" },
        provides: ["viewportManager", "cameraManager", "layerManager"],
      },
      {
        src: "@gwenjs/renderer-core",
        export: "ScreenPlugin",
        name: "gwen:screen",
        provides: ["screenService"],
      },
      expect.objectContaining({ name: "gwen:collider-overlay", devOnly: true }),
    ]);
    // The declared names and services are the ones the plugins carry.
    expect(declared.map((entry) => entry.name)).toEqual([
      RenderHostPlugin({}).name,
      ScreenPlugin({}).name,
      ColliderOverlayPlugin().name,
    ]);
    expect(declared.map((entry) => entry.provides ?? [])).toEqual([
      RenderHostPlugin({}).provides,
      ScreenPlugin({}).provides,
      ColliderOverlayPlugin().provides,
    ]);
    expect(loaded.default.meta.configKey).toBeUndefined();
  });

  it("overlay provides colliderOverlay", async () => {
    const loaded = await import("@gwenjs/renderer-core/module");
    const declared: PluginDeclaration[] = [];
    await loaded.default.setup({}, declarationKit(declared));
    const overlay = declared.find((entry) => entry.name === "gwen:collider-overlay");
    expect([overlay?.provides, ColliderOverlayPlugin().provides]).toEqual([
      ["colliderOverlay"],
      ["colliderOverlay"],
    ]);
  });

  it("declares the overlay devOnly", async () => {
    const loaded = await import("@gwenjs/renderer-core/module");
    const declared: PluginDeclaration[] = [];
    await loaded.default.setup({}, declarationKit(declared));
    expect(declared.find((entry) => entry.name === "gwen:collider-overlay")).toEqual({
      src: "@gwenjs/renderer-core/debug",
      export: "ColliderOverlayPlugin",
      name: "gwen:collider-overlay",
      devOnly: true,
      provides: ["colliderOverlay"],
      requires: { services: ["layerManager"] },
    });
  });
});
