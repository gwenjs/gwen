import { stubComponent } from "../helpers/stub-component";
import { afterEach, describe, it, expect } from "vitest";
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
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

const dummyPlugin = (name: string) =>
  ({ name, apiVersion: 1, setup() {} }) as unknown as GwenPlugin;

const REGISTRY = { register: () => {} };

afterEach(stopEngines);
const Position = stubComponent("Position");

describe("defineScene composable API", () => {
  it("useSystem registers systems in the scene", async () => {
    const engine = await boot();
    const installed: string[] = [];
    const plugin = (name: string): GwenPlugin => ({
      name,
      setup() {
        installed.push(name);
      },
    });
    const MyScene = defineScene("Test", () => {
      useSystem(plugin("A"));
      useSystem(plugin("B"));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");

    expect(installed).toEqual(["A", "B"]);
  });

  it("onEnter fires once at entry and onExit at stop with no scene to go to", async () => {
    const engine = await boot();
    const enters: string[] = [];
    const exits: unknown[] = [];
    const MyScene = defineScene("Test", () => {
      onEnter(() => void enters.push("enter"));
      onExit((info) => void exits.push(info));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");
    const atEntry = { enters: [...enters], exits: [...exits] };
    await engine.stop();

    expect({ atEntry, exits }).toEqual({
      atEntry: { enters: ["enter"], exits: [] },
      exits: [{ to: null, kept: false }],
    });
  });

  it("two scenes each fire only their own onEnter and onExit", async () => {
    const engine = await boot();
    const log: string[] = [];
    const Outer = defineScene("Outer", () => {
      onEnter(() => void log.push("outer-enter"));
      onExit(() => void log.push("outer-exit"));
    });
    const Inner = defineScene("Inner", () => {
      onEnter(() => void log.push("inner-enter"));
      onExit(() => void log.push("inner-exit"));
    });

    await startScenes(engine, manifestOf(Outer, Inner), "Outer");
    await navigatorOf(engine).replace("Inner");
    await engine.stop();

    expect(log).toEqual(["outer-enter", "outer-exit", "inner-enter", "inner-exit"]);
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
