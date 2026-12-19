import { describe, expect, it } from "vitest";
import type { GwenKit } from "@gwenjs/schema";
import sceneModule from "../../src/scene/module.js";
import tweenModule from "../../src/tween/module.js";

function isKit(value: object): value is GwenKit {
  return "options" in value;
}

function recordingKit(stored: unknown[]): GwenKit {
  const target = { options: {} };
  const proxy = new Proxy(target, {
    get(receiver, key) {
      if (typeof key !== "string") return undefined;
      if (key === "options") return receiver.options;
      if (key === "addPlugin") {
        return (decl: unknown) => {
          stored.push(decl);
        };
      }
      return () => undefined;
    },
  });
  if (!isKit(proxy)) throw new Error("recording kit is missing options");
  return proxy;
}

async function recorded(setup: (kit: GwenKit) => void | Promise<void>): Promise<unknown> {
  const stored: unknown[] = [];
  try {
    await setup(recordingKit(stored));
  } catch (error) {
    return error;
  }
  return stored;
}

describe("built-in scene and tween modules", () => {
  it("scene and tween modules declare bootstrap", async () => {
    expect(await recorded((kit) => sceneModule.setup({}, kit))).toEqual([
      {
        src: "@gwenjs/core/bootstrap",
        export: "SceneEnginePlugin",
        name: "gwen:scene",
        provides: ["scene:hook-registry"],
      },
    ]);
    expect(await recorded((kit) => tweenModule.setup({ poolSize: 256 }, kit))).toEqual([
      {
        src: "@gwenjs/core/bootstrap",
        export: "TweenPlugin",
        name: "gwen:tween",
        options: { poolSize: 256 },
        provides: ["tween:manager"],
      },
    ]);
  });

  it("the scene module declares no plugin", async () => {
    expect(await recorded((kit) => sceneModule.setup({}, kit))).toEqual([]);
  });

  it("the declared name and provides equal those of the plugin instances", async () => {
    const mod = await import("../../src/bootstrap.js");
    expect(await recorded((kit) => sceneModule.setup({}, kit))).toMatchObject([
      { name: mod.SceneEnginePlugin().name, provides: mod.SceneEnginePlugin().provides },
    ]);
    expect(await recorded((kit) => tweenModule.setup({ poolSize: 256 }, kit))).toMatchObject([
      { name: mod.TweenPlugin().name, provides: mod.TweenPlugin().provides },
    ]);
  });

  it("the declared exports exist", async () => {
    const mod = await import("../../src/bootstrap.js");
    expect(typeof mod.SceneEnginePlugin).toBe("function");
    expect(typeof mod.TweenPlugin).toBe("function");
    if (typeof mod.SceneEnginePlugin !== "function" || typeof mod.TweenPlugin !== "function") {
      throw new Error("expected plugin factories");
    }
    const scene = mod.SceneEnginePlugin();
    const tween = mod.TweenPlugin();
    expect(scene.name.length).toBeGreaterThan(0);
    expect(tween.name.length).toBeGreaterThan(0);
  });
});
