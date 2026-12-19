import { describe, expect, it } from "vitest";
import { defineGwenModule } from "../src/module";

describe("defineGwenModule as a factory", () => {
  it("a defined module is callable and keeps its definition", () => {
    const setup = (): void => {};
    const meta = { name: "@test/fixture", configKey: "fixture" };
    const defaults = { level: 3 };
    const fixture = defineGwenModule<{ level: number }>({ meta, defaults, setup });

    expect(typeof fixture).toBe("function");
    expect(fixture.meta).toBe(meta);
    expect(fixture.defaults).toBe(defaults);
    expect(fixture.setup).toBe(setup);
    const call = fixture({ level: 1 });
    expect(call.module).toBe(fixture);
    expect(call.options).toEqual({ level: 1 });
  });
});
