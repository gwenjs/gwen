/**
 * ServiceContainer without an engine.
 * Each test stores a real logger and reads it back.
 */

import { describe, expect, it } from "vitest";
import { createLogger } from "../../src/logger/index";
import { GwenPluginNotFoundError } from "../../src/core/error-classes/plugin";
import { GwenError } from "@gwenjs/schema";
import { ServiceContainer } from "../../src/engine/service-container";

describe("ServiceContainer", () => {
  it("constructs without createEngine and provide then inject returns that logger", () => {
    const container = new ServiceContainer({
      assertState() {},
    });
    const logger = createLogger("svc");

    container.provide("logger", logger);

    expect(container.inject("logger")).toBe(logger);
  });

  it("constructs without createEngine and a second provide replaces the logger", () => {
    const container = new ServiceContainer({
      assertState() {},
    });
    const first = createLogger("svc-a");
    const second = createLogger("svc-b");
    container.provide("logger", first);

    container.provide("logger", second);

    expect(container.inject("logger")).toBe(second);
  });

  it("constructs without createEngine and inject of an absent key throws plugin not found", () => {
    const container = new ServiceContainer({
      assertState() {},
    });

    let caught: unknown;
    try {
      container.inject("logger");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GwenPluginNotFoundError);
    if (!(caught instanceof GwenPluginNotFoundError)) throw caught;
    expect(caught.code).toBe("CORE:PLUGIN_NOT_FOUND");
    expect(caught.pluginName).toBe("logger");
    expect(caught.composable).toBe("engine.inject");
    expect(caught.hint).toBe(
      __GWEN_DEV__ ? 'Install a plugin that declares provides: ["logger"].' : undefined,
    );
    expect(caught.docsUrl).toBe("https://gwenjs.github.io/gwen/api/errors#core-plugin-not-found");
    expect(caught.message).toContain('No plugin provides service "logger".');
    expect(caught.message).not.toContain("Plugin()");
  });

  it("constructs without createEngine and tryInject of an absent key returns undefined", () => {
    const container = new ServiceContainer({
      assertState() {},
    });

    expect(container.tryInject("logger")).toBeUndefined();
  });

  it("constructs without createEngine and tryInject returns the provided logger", () => {
    const container = new ServiceContainer({
      assertState() {},
    });
    const logger = createLogger("svc");

    container.provide("logger", logger);

    expect(container.tryInject("logger")).toBe(logger);
  });

  it("constructs without createEngine and provide while faulted does not store the logger", () => {
    const gate = new GwenError(
      "CORE:INVALID_STATE_TRANSITION",
      "Not allowed while the engine is faulted.",
    );
    const container = new ServiceContainer({
      assertState() {
        throw gate;
      },
    });
    const logger = createLogger("svc");

    let caught: unknown;
    try {
      container.provide("logger", logger);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBe(gate);
    expect(container.tryInject("logger")).toBeUndefined();
  });

  it("constructs without createEngine and a second container does not see the first logger", () => {
    const first = new ServiceContainer({
      assertState() {},
    });
    const second = new ServiceContainer({
      assertState() {},
    });
    const logger = createLogger("svc");
    first.provide("logger", logger);

    expect(second.tryInject("logger")).toBeUndefined();
    expect(first.inject("logger")).toBe(logger);
  });

  it("transform:2d is engine-owned: a write reports engine-owned and delete keeps the reader", () => {
    const container = new ServiceContainer({
      assertState() {},
    });
    const reader = {
      track: () => {
        throw new Error("unused");
      },
      release: () => {},
      read: () => false,
    };
    expect(container.write("transform:2d", reader)).toEqual({ kind: "engine-owned" });
    expect(container.has("transform:2d")).toBe(true);
    expect(container.delete("transform:2d", reader)).toBe(false);
    expect(container.has("transform:2d")).toBe(true);
  });

  it("transform:3d is engine-owned: a write reports engine-owned and delete keeps the reader", () => {
    const container = new ServiceContainer({
      assertState() {},
    });
    const reader = {
      track: () => {
        throw new Error("unused");
      },
      release: () => {},
      read: () => false,
    };
    expect(container.write("transform:3d", reader)).toEqual({ kind: "engine-owned" });
    expect(container.has("transform:3d")).toBe(true);
    expect(container.delete("transform:3d", reader)).toBe(false);
    expect(container.has("transform:3d")).toBe(true);
  });
});
