/**
 * The plugin and config error classes are declared once, in `@gwenjs/schema`.
 */

import { describe, expect, it } from "vitest";
import * as schema from "../src/index.js";

describe("plugin and config errors in schema", () => {
  it("schema exports the plugin and config error classes with today's code, name and fields", () => {
    expect(typeof schema.GwenPluginNotFoundError).toBe("function");
    expect(typeof schema.GwenConfigError).toBe("function");

    const missing = new schema.GwenPluginNotFoundError({ pluginName: "p" });
    expect(missing).toBeInstanceOf(schema.GwenError);
    expect(missing.code).toBe("CORE:PLUGIN_NOT_FOUND");
    expect(missing.name).toBe("GwenPluginNotFoundError");
    expect(missing.pluginName).toBe("p");
    expect(missing.composable).toBeUndefined();
    expect(missing.message).toContain('Plugin or service "p" is not installed.');
    expect(missing.hint).toBe(
      __GWEN_DEV__ ? 'Add the "p" plugin via engine.use() or in gwen.config.ts.' : undefined,
    );

    const named = new schema.GwenPluginNotFoundError({
      pluginName: "q",
      what: "Nothing for q.",
      composable: "engine.inject",
      hint: "Install q.",
    });
    expect(named.composable).toBe("engine.inject");
    expect(named.message).toContain("[engine.inject()] Nothing for q.");
    expect(named.hint).toBe(__GWEN_DEV__ ? "Install q." : undefined);

    const bad = new schema.GwenConfigError("maxEntities", -1, { hint: "Use a positive integer." });
    expect(bad).toBeInstanceOf(schema.GwenError);
    expect(bad.code).toBe("CORE:INVALID_CONFIG");
    expect(bad.name).toBe("GwenConfigError");
    expect(bad.field).toBe("maxEntities");
    expect(bad.value).toBe(-1);
    expect(bad.composable).toBe("createEngine");
    expect(bad.message).toContain('[createEngine()] Invalid config "maxEntities": -1.');
    expect(bad.hint).toBe(__GWEN_DEV__ ? "Use a positive integer." : undefined);
  });
});
