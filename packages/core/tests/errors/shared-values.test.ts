/**
 * The core error codes are one object, declared in `@gwenjs/schema` and re-exported by core.
 */

import { describe, expect, it } from "vitest";
import {
  CoreErrorCodes as schemaCodes,
  GwenConfigError as SchemaConfigError,
  GwenPluginNotFoundError as SchemaPluginNotFoundError,
} from "@gwenjs/schema";
import { createEngine } from "@gwenjs/core/node";
import { ServiceContainer } from "../../src/engine/service-container";
import {
  CoreErrorCodes as coreCodes,
  GwenConfigError,
  GwenPluginNotFoundError,
} from "../../src/index";

async function rejection(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("core error codes shared with schema", () => {
  it("CoreErrorCodes is one object from schema and from core", () => {
    expect(coreCodes).toBe(schemaCodes);
    const schemaByKey = new Map(Object.entries(schemaCodes));
    for (const [key, code] of Object.entries(coreCodes)) {
      expect(schemaByKey.get(key)).toBe(code);
    }
  });

  it("a thrown GwenConfigError carries the schema code", async () => {
    expect(schemaCodes).toBeDefined();
    const error = await rejection(() => createEngine({ maxEntities: -1 }));
    expect(error).toBeInstanceOf(GwenConfigError);
    expect(error).toHaveProperty("code", schemaCodes.INVALID_CONFIG);
  });
});

describe("error classes shared with schema", () => {
  it("GwenPluginNotFoundError is one class from schema and from core", () => {
    expect(typeof SchemaPluginNotFoundError).toBe("function");
    expect(GwenPluginNotFoundError).toBe(SchemaPluginNotFoundError);
  });

  it("GwenConfigError is one class from schema and from core", () => {
    expect(typeof SchemaConfigError).toBe("function");
    expect(GwenConfigError).toBe(SchemaConfigError);
  });

  it("inject of a missing key throws an instance of the schema GwenPluginNotFoundError", () => {
    expect(typeof SchemaPluginNotFoundError).toBe("function");
    const container = new ServiceContainer({ assertState() {} });
    let caught: unknown;
    try {
      container.inject("logger");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SchemaPluginNotFoundError);
    expect(caught).toHaveProperty("code", "CORE:PLUGIN_NOT_FOUND");
    expect(caught).toHaveProperty("pluginName", "logger");
    expect(caught).toHaveProperty("composable", "engine.inject");
    expect(caught).toHaveProperty(
      "hint",
      __GWEN_DEV__ ? 'Install a plugin that declares provides: ["logger"].' : undefined,
    );
    expect(caught).toHaveProperty(
      "message",
      expect.stringContaining('No plugin provides service "logger".'),
    );
  });

  it("an invalid engine config throws an instance of the schema GwenConfigError", async () => {
    expect(typeof SchemaConfigError).toBe("function");
    const error = await rejection(() => createEngine({ maxEntities: -1 }));
    expect(error).toBeInstanceOf(SchemaConfigError);
    expect(error).toHaveProperty("code", "CORE:INVALID_CONFIG");
    expect(error).toHaveProperty("field", "maxEntities");
    expect(error).toHaveProperty("message", expect.stringContaining("Invalid config"));
  });
});
