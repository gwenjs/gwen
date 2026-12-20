import { afterEach, describe, it, expect } from "vitest";
import { onEnter, onExit, useSystem } from "../../src/scene/runtime/scene-context";
import { GwenContextError } from "../../src/engine/context";
import { defineScene } from "../../src/scene/runtime/define-scene";
import { startScenes } from "../../src/bootstrap.js";
import { boot, manifestOf, navigatorOf, stopEngines } from "./support/scene-nav-harness.js";

afterEach(stopEngines);

describe("scene-context — ContextSlot<SceneSetupContext>", () => {
  it("onEnter throws outside defineScene", () => {
    expect(() => onEnter(() => {})).toThrow(GwenContextError);
  });

  it("onExit throws outside defineScene", () => {
    expect(() => onExit(() => {})).toThrow(GwenContextError);
  });

  it("useSystem throws outside defineScene", () => {
    expect(() => useSystem({ name: "x", setup() {} })).toThrow(GwenContextError);
  });

  it("onEnter and onExit callbacks fire from inside defineScene", async () => {
    const engine = await boot();
    const log: string[] = [];
    const MyScene = defineScene("Test", () => {
      onEnter(() => void log.push("enter"));
      onExit(() => void log.push("exit"));
    });

    await startScenes(engine, manifestOf(MyScene), "Test");
    const atEntry = [...log];
    await engine.stop();

    expect({ atEntry, log }).toEqual({ atEntry: ["enter"], log: ["enter", "exit"] });
  });

  it("two scenes each fire only their own callbacks", async () => {
    const engine = await boot();
    const log: string[] = [];
    const exits: unknown[] = [];

    const OuterScene = defineScene("Outer", () => {
      onEnter(() => void log.push("outer-enter"));
      onExit((info) => {
        log.push("outer-exit");
        exits.push(info);
      });
    });
    const InnerScene = defineScene("Inner", () => {
      onEnter(() => void log.push("inner-enter"));
      onExit((info) => {
        log.push("inner-exit");
        exits.push(info);
      });
    });

    await startScenes(engine, manifestOf(OuterScene, InnerScene), "Outer");
    await navigatorOf(engine).replace("Inner");
    await engine.stop();

    expect({ log, exits }).toEqual({
      log: ["outer-enter", "outer-exit", "inner-enter", "inner-exit"],
      exits: [
        { to: "Inner", kept: false },
        { to: null, kept: false },
      ],
    });
  });
});
