import { describe, expectTypeOf, it } from "vitest";
import type { GwenSourceTransform } from "../src/module";

describe("GwenSourceTransform.terminalSources", () => {
  it("a transform may declare terminalSources", () => {
    expectTypeOf<GwenSourceTransform["terminalSources"]>().toEqualTypeOf<
      Readonly<Record<string, readonly string[]>> | undefined
    >();
  });

  it("a transform without terminalSources stays valid", () => {
    const plain = { name: "a:b", run: () => [] };
    const declared = {
      name: "a:b",
      terminalSources: { "@acme/x": ["defineThing"] },
      run: () => [],
    };
    expectTypeOf(plain).toExtend<GwenSourceTransform>();
    expectTypeOf(declared).toExtend<GwenSourceTransform>();
  });

  it("terminalSources rejects a row that is not a list of names", () => {
    const bad = { name: "a:b", terminalSources: { "@acme/x": "defineThing" }, run: () => [] };
    expectTypeOf(bad).not.toExtend<GwenSourceTransform>();
  });
});
