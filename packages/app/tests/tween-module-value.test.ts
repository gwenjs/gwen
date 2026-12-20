import { describe, expect, it } from "vitest";
import tween from "@gwenjs/core/tween/module";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";

describe("the tween module as a value", () => {
  it("tween value 512 replaces the default and declares one gwen:tween", async () => {
    expect(typeof tween).toBe("function");
    const app = new GwenApp();
    const config = resolveLoadedConfig({
      modules: [tween({ poolSize: 512 })],
      localModulesDir: false,
    });
    await app.setupModules(config);
    const declared = app.pluginDeclarations.filter((entry) => entry.name === "gwen:tween");
    expect(declared.map((entry) => entry.options)).toEqual([{ poolSize: 512 }]);
  });
});
