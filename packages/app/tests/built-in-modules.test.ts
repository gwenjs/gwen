/**
 * @file Tests for built-in modules loaded by GwenApp.setupModules()
 */

import { describe, it, expect } from "vitest";
import { GwenApp } from "../src/app.js";
import { resolveLoadedConfig } from "../src/config.js";

describe("GwenApp.setupModules — built-in modules", () => {
  it("registers auto-imports from all built-in modules", async () => {
    const app = new GwenApp();
    await app.setupModules(resolveLoadedConfig({}));

    const names = app.autoImports.map((i) => i.name);
    expect(names).toContain("defineSystem");
    expect(names).toContain("defineActor");
    expect(names).toContain("defineScene");
  });

  it("declares TweenPlugin via the tween module", async () => {
    const app = new GwenApp();
    await app.setupModules(resolveLoadedConfig({}));

    expect(app.pluginDeclarations).toContainEqual({
      src: "@gwenjs/core/bootstrap",
      export: "TweenPlugin",
      name: "gwen:tween",
      options: { poolSize: 256 },
      provides: ["tween:manager"],
    });
  });

  it("forwards tween poolSize to TweenPlugin via configKey", async () => {
    const app = new GwenApp();
    // A module section is no key of `GwenUserConfig` any more. A config file still carries one for
    // a string entry until step D3 rejects them, so this value reaches `resolveLoadedConfig` unchecked.
    const user = { modules: [], tween: { poolSize: 512 } };
    await app.setupModules(resolveLoadedConfig(user));

    expect(app.pluginDeclarations).toContainEqual({
      src: "@gwenjs/core/bootstrap",
      export: "TweenPlugin",
      name: "gwen:tween",
      options: { poolSize: 512 },
      provides: ["tween:manager"],
    });
  });

  it("declares no scene engine plugin and no router auto-import", async () => {
    const app = new GwenApp();
    await app.setupModules(resolveLoadedConfig({}));

    const names = app.autoImports.map((i) => i.name);
    const kept = ["deny", "redirect", "useScenes", "useOwnerScene"];
    expect({
      plugins: app.pluginDeclarations.filter((d) => d.name === "gwen:scene"),
      router: names.filter((n) => n === "useSceneRouter" || n === "defineSceneRouter"),
      kept: kept.filter((n) => names.includes(n)),
    }).toEqual({ plugins: [], router: [], kept });
  });
});
