import { describe, expect, it } from "vitest";
import type { GwenModule } from "@gwenjs/schema";
import { GwenApp } from "../src/app.js";
import { GwenAppConfigError } from "../src/config-error.js";
import { resolveLoadedConfig } from "../src/config.js";

describe("renderer-core screen module", () => {
  it("one screen plugin when renderer-core is listed", async () => {
    const loaded = resolveLoadedConfig({ modules: ["@gwenjs/renderer-core"] });
    expect(Reflect.get(loaded, "screen")).toBeUndefined();

    // A variable specifier: the app names the renderer base only as a string.
    const specifier = "@gwenjs/renderer-core/module";
    const renderer: { default: GwenModule } = await import(/* @vite-ignore */ specifier);
    const app = new GwenApp();
    let conflict: GwenAppConfigError | undefined;
    try {
      await app.setupModules(loaded, async (name) => {
        if (name !== "@gwenjs/renderer-core") {
          throw new Error(`unexpected module ${name}`);
        }
        return renderer.default;
      });
    } catch (error) {
      if (!(error instanceof GwenAppConfigError) || error.code !== "APP:CONFIG_CONFLICT") {
        throw error;
      }
      conflict = error;
    }
    expect(conflict).toBeUndefined();
    expect(
      app.bootstrapDeclarations.map((entry) => entry.name).filter((name) => name === "gwen:screen"),
    ).toEqual(["gwen:screen"]);
  });
});
