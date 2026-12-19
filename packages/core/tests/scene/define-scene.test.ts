import { stubComponent } from "../helpers/stub-component";
import { describe, it, expect, vi } from "vitest";
import { defineScene } from "../../src/scene/runtime/define-scene";
import {
  useSystem,
  onEnter,
  onExit,
  onPreload,
  onTransitionExit,
  onTransitionEnter,
} from "../../src/scene/runtime/scene-context";
import { GwenContextError } from "../../src/engine/context";
import { createEngine } from "../../src/node.js";
import { startScenes } from "../../src/bootstrap.js";
import { definePrefab } from "../../src/actor/runtime/define-prefab";
import { defineActor } from "../../src/actor/runtime/define-actor";
import { useActor } from "../../src/actor/runtime/use-actor";
import { SCENE_REGISTRAR_KEY } from "../../src/actor/runtime/scene-registrar-key";
import type { GwenPlugin } from "../../src/engine/engine-types.js";
import type { SceneRegistrar } from "../../src/actor/runtime/scene-registrar-key";

const dummyPlugin = (name: string) =>
  ({ name, apiVersion: 1, setup() {} }) as unknown as GwenPlugin;

const REGISTRY = { register: () => {} };
const Position = stubComponent("Position");

describe("defineScene composable API", () => {
  it("useSystem registers systems in the SceneDefinition", () => {
    const A = dummyPlugin("A");
    const B = dummyPlugin("B");
    const MyScene = defineScene("Test", () => {
      useSystem(A);
      useSystem(B);
    });
    const def = MyScene(REGISTRY);
    expect(def.systems).toHaveLength(2);
    expect(def.systems.some((p) => p.name === "A")).toBe(true);
    expect(def.systems.some((p) => p.name === "B")).toBe(true);
  });

  it("onEnter callback is captured and stored", () => {
    const cb = vi.fn();
    const MyScene = defineScene("Test", () => {
      onEnter(cb);
    });
    const def = MyScene(REGISTRY);
    expect(def.onEnter).toBe(cb);
  });

  it("onExit callback is captured and stored", () => {
    const cb = vi.fn();
    const MyScene = defineScene("Test", () => {
      onExit(cb);
    });
    const def = MyScene(REGISTRY);
    expect(def.onExit).toBe(cb);
  });

  it("factory result is cached — calling SceneFactory twice returns the same SceneDefinition", () => {
    let callCount = 0;
    const MyScene = defineScene("Test", () => {
      callCount++;
    });
    const def1 = MyScene(REGISTRY);
    const def2 = MyScene(REGISTRY);
    expect(def1).toBe(def2);
    expect(callCount).toBe(1);
  });

  it("SceneFactory has a sceneName property", () => {
    const MyScene = defineScene("MyScene", () => {});
    expect((MyScene as any).sceneName).toBe("MyScene");
  });

  it("useSystem throws GwenContextError if called outside a factory", () => {
    expect(() => useSystem(dummyPlugin("A"))).toThrow(GwenContextError);
  });

  it("onEnter throws GwenContextError if called outside a factory", () => {
    expect(() => onEnter(() => {})).toThrow(GwenContextError);
  });

  it("onExit throws GwenContextError if called outside a factory", () => {
    expect(() => onExit(() => {})).toThrow(GwenContextError);
  });

  it("onTransitionExit throws GwenContextError if called outside a factory", () => {
    expect(() => onTransitionExit(() => {})).toThrow(GwenContextError);
  });

  it("onTransitionEnter throws GwenContextError if called outside a factory", () => {
    expect(() => onTransitionEnter(() => {})).toThrow(GwenContextError);
  });

  it("onPreload throws GwenContextError CORE:OUTSIDE_SCENE_CONTEXT naming onPreload outside a factory", () => {
    let error: unknown;
    try {
      onPreload(() => {});
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(GwenContextError);
    if (!(error instanceof GwenContextError)) return;
    expect(error.code).toBe("CORE:OUTSIDE_SCENE_CONTEXT");
    expect(error.composable).toBe("onPreload");
  });

  it("onPreload accumulates in call order and is stored on the definition", () => {
    const a = (): void => {};
    const b = (): void => {};
    const WithPreload = defineScene("WithPreload", () => {
      onPreload(a);
      onPreload(b);
    });
    const def = WithPreload(REGISTRY);
    expect(def.onPreload).toEqual([a, b]);

    const WithoutPreload = defineScene("WithoutPreload", () => {});
    expect("onPreload" in WithoutPreload(REGISTRY)).toBe(false);
  });

  it("onTransitionExit callback is captured and stored", () => {
    const cb = vi.fn();
    const MyScene = defineScene("Test", () => {
      onTransitionExit(cb);
    });
    const def = MyScene(REGISTRY);
    expect(def.onTransitionExit).toBe(cb);
  });

  it("onTransitionEnter callback is captured and stored", () => {
    const cb = vi.fn();
    const MyScene = defineScene("Test", () => {
      onTransitionEnter(cb);
    });
    const def = MyScene(REGISTRY);
    expect(def.onTransitionEnter).toBe(cb);
  });

  it("useActor can register actor plugins through engine-backed scene context", async () => {
    const engine = await createEngine();
    try {
      await startScenes(
        engine,
        (registry) => registry.register(defineScene("Home", () => {})),
        "Home",
      );
      const prefab = definePrefab([{ def: Position, defaults: { x: 0, y: 0 } }]);
      const Actor = defineActor(prefab, () => ({}));
      const systems: GwenPlugin[] = [];
      const registrar: SceneRegistrar = {
        register: (p) => {
          if (!systems.includes(p)) systems.push(p);
        },
      };

      engine.run(() => {
        engine.provide(SCENE_REGISTRAR_KEY, registrar);
        useActor(Actor);
      });

      expect(systems).toContain(Actor._plugin);
    } finally {
      await engine.stop();
    }
  });
});
