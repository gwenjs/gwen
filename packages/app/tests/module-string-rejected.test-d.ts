import { expectTypeOf, it } from "vitest";
import { defineConfig, type GwenModuleEntry, type ResolvedGwenConfig } from "../src/types.js";

it("string or tuple is a type error", () => {
  expectTypeOf<"@a/b">().not.toExtend<GwenModuleEntry>();
  expectTypeOf<[string, Record<string, unknown>]>().not.toExtend<GwenModuleEntry>();
  expectTypeOf<{ modules: string[] }>().not.toExtend<Parameters<typeof defineConfig>[0]>();
  expectTypeOf<{ modules: [string, Record<string, unknown>][] }>().not.toExtend<
    Parameters<typeof defineConfig>[0]
  >();
  expectTypeOf<string>().not.toExtend<ResolvedGwenConfig["modules"][number]>();
});
