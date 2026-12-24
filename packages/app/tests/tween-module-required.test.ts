// The tween module listed in `modules` is asked for: its runtime stays in the build.
import { describe, expect, it } from "vitest";
import tween from "@gwenjs/core/tween/module";
import type { GwenModuleBare } from "@gwenjs/kit/module";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";
import type { GwenModuleEntry } from "../src/types.js";

/** `required` of the two flags of the default modules, in an app that lists `modules`. */
async function requiredWith(modules: GwenModuleEntry[]): Promise<Record<string, boolean>> {
  const app = new GwenApp();
  await app.setupModules(resolveLoadedConfig({ modules, localModulesDir: false }));
  return Object.fromEntries(
    app.features
      .list()
      .filter((entry) => entry.name === "tweens" || entry.name === "saveStorage")
      .map((entry) => [entry.name, entry.required]),
  );
}

describe("a default module in modules", () => {
  it("only the listed tween module requires its feature", async () => {
    // A variable specifier: the app names the renderer base only as a string.
    const specifier = "@gwenjs/renderer-core/module";
    const renderer: { default: GwenModuleBare } = await import(/* @vite-ignore */ specifier);
    expect({
      none: await requiredWith([]),
      tween: await requiredWith([tween()]),
      renderer: await requiredWith([renderer.default]),
    }).toEqual({
      none: { tweens: false, saveStorage: false },
      tween: { tweens: true, saveStorage: false },
      renderer: { tweens: false, saveStorage: false },
    });
  });
});
