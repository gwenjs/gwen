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
    expect(names).toContain("useSceneRouter");
  });

  it("declares SceneEnginePlugin via the scene module", async () => {
    const app = new GwenApp();
    await app.setupModules(resolveLoadedConfig({}));

    expect(app.pluginDeclarations).toContainEqual({
      src: "@gwenjs/core/bootstrap",
      export: "SceneEnginePlugin",
      name: "gwen:scene",
      provides: ["scene:hook-registry"],
    });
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
    await app.setupModules(
      resolveLoadedConfig({
        tween: { poolSize: 512 },
      }),
    );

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
    expect({
      sceneEnginePlugins: app.pluginDeclarations.filter((d) => d.name === "gwen:scene"),
      router: names.filter((name) => name === "useSceneRouter" || name === "defineSceneRouter"),
      kept: ["deny", "redirect", "useScenes", "useOwnerScene"].filter((n) => names.includes(n)),
    }).toEqual({
      sceneEnginePlugins: [],
      router: [],
      kept: ["deny", "redirect", "useScenes", "useOwnerScene"],
    });
  });
});
